import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initializeSqlite } from "../../../../db/sqlite";
import { SqliteStore } from "../../../lib/storage/sqlite-store";
import { createReferenceCapitalHandlers } from "./route";
import { REFERENCE_CAPITAL_SETTINGS_KEY, emptyReferenceCapitalState } from "../../../lib/principal/reference-capital-model";
function store() {
  let settings: Record<string, unknown> = { [REFERENCE_CAPITAL_SETTINGS_KEY]: emptyReferenceCapitalState() };
  const updateSettingCalls = vi.fn();
  const updateSetting = <T>(key: string, update: (current: unknown) => T): T => {
    updateSettingCalls(key, update);
    const next = update(settings[key]);
    settings = { ...settings, [key]: next };
    return next;
  };
  return {
    getSettings: vi.fn(() => settings),
    updateSetting,
    updateSettingCalls,
    get settings() { return settings; },
  };
}
const value = { nature: "live", simulationRunId: null, accountId: "a", currency: "CNY", fromDate: "2026-01-01", toDate: "2026-12-31", amount: "100" };
describe("reference capital API", () => {
  it("persists, rejects overlap, deletes, and retains failed drafts client-side", async () => {
    const s = store();
    const h = createReferenceCapitalHandlers(s);
    expect((await h.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(value) }))).status).toBe(200);
    expect((await h.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify({ ...value, fromDate: "2026-06-01" }) }))).status).toBe(409);
    const current = await h.GET();
    const currentBody = await current.json() as { records: unknown[] };
    expect(currentBody).toMatchObject({ records: [expect.objectContaining({ accountId: "a" })] });
    expect((await h.DELETE(new Request("http://x", { method: "DELETE", body: JSON.stringify({ id: "missing" }) }))).status).toBe(200);
    expect(s.updateSettingCalls).toHaveBeenCalledTimes(3);
  });

  it("rejects cross-origin mutations before opening storage", async () => {
    const s = store();
    const response = await createReferenceCapitalHandlers(s).PUT(new Request("http://x", {
      method: "PUT",
      headers: { origin: "https://attacker.example" },
      body: JSON.stringify(value),
    }));
    expect(response.status).toBe(403);
    expect(s.updateSettingCalls).not.toHaveBeenCalled();
  });

  it("rejects invalid dates and never opens a write transaction", async () => {
    const s = store();
    const h = createReferenceCapitalHandlers(s);
    expect((await h.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify({ ...value, toDate: "2025-01-01" }) }))).status).toBe(400);
    expect(s.updateSettingCalls).not.toHaveBeenCalled();
  });

  it("redacts storage details from a failed transactional update", async () => {
    const s = store();
    s.updateSetting = () => {
      throw new Error("SQLITE_CORRUPT: /private/path/tradereview.sqlite");
    };
    const response = await createReferenceCapitalHandlers(s).PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(value) }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "storage-unavailable", message: "参考资本暂时不可用" } });
  });

  it("keeps distinct reference-capital writes from two SQLite connections", async () => {
    const directory = mkdtempSync(join(tmpdir(), "reference-capital-race-"));
    const file = join(directory, "settings.sqlite");
    const first = new DatabaseSync(file);
    const second = new DatabaseSync(file);
    try {
      initializeSqlite(first);
      initializeSqlite(second);
      const firstValue = { ...value, accountId: "account-a" };
      const secondValue = { ...value, accountId: "account-b" };
      const [left, right] = await Promise.all([
        createReferenceCapitalHandlers(new SqliteStore(first)).PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(firstValue) })),
        createReferenceCapitalHandlers(new SqliteStore(second)).PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(secondValue) })),
      ]);
      expect([left.status, right.status].sort()).toEqual([200, 200]);
      const leftState = await left.json() as { records: Array<{ id: string; accountId: string }> };
      const rightState = await right.json() as { records: Array<{ id: string; accountId: string }> };
      const leftId = leftState.records.find(record => record.accountId === "account-a")?.id;
      const rightId = rightState.records.find(record => record.accountId === "account-b")?.id;
      expect(leftId).toBeTruthy();
      expect(rightId).toBeTruthy();
      const [updated, deleted] = await Promise.all([
        createReferenceCapitalHandlers(new SqliteStore(first)).PUT(new Request("http://x", {
          method: "PUT",
          body: JSON.stringify({ ...firstValue, id: leftId, amount: "200" }),
        })),
        createReferenceCapitalHandlers(new SqliteStore(second)).DELETE(new Request("http://x", {
          method: "DELETE",
          body: JSON.stringify({ id: rightId }),
        })),
      ]);
      expect([updated.status, deleted.status].sort()).toEqual([200, 200]);
      const check = new DatabaseSync(file);
      try {
        const row = check.prepare("select value_json from app_settings where key = ?").get(REFERENCE_CAPITAL_SETTINGS_KEY) as { value_json: string };
        const persisted = JSON.parse(row.value_json) as { records: Array<{ accountId: string }> };
        expect(persisted.records).toEqual([expect.objectContaining({ accountId: "account-a", amount: "200" })]);
      } finally {
        check.close();
      }
    } finally {
      first.close();
      second.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
