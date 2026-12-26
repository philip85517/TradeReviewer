import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initializeSqlite } from "../../../../db/sqlite";
import { SqliteStore } from "../../../lib/storage/sqlite-store";
import { describe, expect, it, vi } from "vitest";

import { CASH_SETTINGS_KEY, type CashBaselineState, type CashSummary } from "../../../lib/cash/cash-model";
import { readCashExecutions } from "../../../lib/cash/cash-read-store";
import type { StoredInstrument } from "../../../lib/storage/sqlite-contracts";
import type { TradeExecution } from "../../../lib/trades/types";
import { createCashHandlers, type CashReadStore } from "./route";

const baseline: CashBaselineState = {
  version: 1,
  records: [{
    id: "cash:live:account-a:CNY",
    scope: { nature: "live", simulationRunId: null },
    accountId: "account-a",
    currency: "CNY",
    balance: "100000",
    asOf: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-26T00:00:00.000Z",
  }],
};

const instruments: StoredInstrument[] = [{
  id: "CN:STOCK",
  symbol: "STOCK",
  name: "股票",
  market: "CN-SH",
  currency: "CNY",
  metadata: {
    market: "CN-SH",
    symbol: "STOCK",
    name: "股票",
    assetType: "stock",
    source: "statement",
    confidence: "statement",
    resolvedAt: "2026-09-01T00:00:00.000Z",
  },
}];

function execution(id: string, side: "buy" | "sell", amount: string, date = "2026-09-26"): TradeExecution {
  return {
    id,
    accountId: "account-a",
    accountLabel: "账户 A",
    instrument: { id: "CN:STOCK", symbol: "STOCK", name: "股票", market: "CN-SH", currency: "CNY" },
    side,
    executedAt: `${date}T03:00:00.000Z`,
    quantity: "1",
    price: amount,
    fee: "0",
    source: {
      platform: "test",
      row: 1,
      tradeNature: "live",
      tradingDate: date,
      feeStatus: "reported",
      settlement: { currency: "CNY", quantity: "1", grossAmount: amount, netAmount: side === "buy" ? "-" + amount : amount, fees: {} },
    },
  };
}

const fx = {
  id: "boc:test",
  baseCurrency: "CNY" as const,
  source: "BOC" as const,
  publishedAt: "2026-09-26T00:00:00.000Z",
  publishedAtByCurrency: { USD: "2026-09-26T00:00:00.000Z", HKD: "2026-09-26T00:00:00.000Z" },
  fetchedAt: "2026-09-26T00:00:00.000Z",
  rates: { USD: "7", HKD: "0.9" },
  lastAttemptDay: "2026-09-26",
  status: "complete" as const,
  error: null,
};

function memoryStore(overrides: Partial<CashReadStore> = {}): CashReadStore & { settings: Record<string, unknown> } {
  let settings: Record<string, unknown> = { [CASH_SETTINGS_KEY]: baseline, "trading-room.fx": fx };
  const store: CashReadStore = {
    getSettings: vi.fn(() => settings),
    putSettings: vi.fn((next) => { settings = { ...settings, ...next }; }),
    getExecutions: vi.fn(() => [execution("buy", "buy", "30000", "2026-09-02"), execution("sell", "sell", "32000")]),
    getInstruments: vi.fn(() => instruments),
    ...overrides,
  };
  return { ...store, get settings() { return settings; } };
}

describe("/api/trading-room/cash", () => {
  it("matches the legacy execution projection with one instrument snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "cash-reader-"));
    const file = join(dir, "cash.sqlite");
    const db = new DatabaseSync(file);
    try {
      initializeSqlite(db);
      const store = new SqliteStore(db);
      store.mergeTradeData({
        instruments,
        executions: [
          execution("reader-sell", "sell", "32000", "2026-09-03"),
          execution("reader-buy", "buy", "30000", "2026-09-02"),
        ],
      });
      expect(readCashExecutions(db, store.getInstruments())).toEqual(store.getExecutions());
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reuses one committed snapshot until a trade, external baseline or request changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cash-snapshot-"));
    const file = join(dir, "cash.sqlite");
    const db = new DatabaseSync(file);
    const other = new DatabaseSync(file);
    try {
      initializeSqlite(db);
      const store = new SqliteStore(db);
      const reads = vi.spyOn(store, "getInstruments");
      store.putSettings({ [CASH_SETTINGS_KEY]: baseline });
      const { GET } = createCashHandlers(store, db);
      const read = async (date = "2026-09-26") => {
        const response = await GET(new Request("http://localhost/api/trading-room/cash?nature=live&today=" + date));
        expect(response.status).toBe(200);
        return (await response.json() as CashSummary).cashTotal.originalByCurrency.CNY;
      };
      store.mergeTradeData({ instruments, executions: [execution("buy", "buy", "30000", "2026-09-02")] });
      expect(await read()).toBe("70000");
      expect(await read()).toBe("70000");
      expect(reads).toHaveBeenCalledTimes(1);
      store.mergeTradeData({ executions: [execution("sell", "sell", "32000")] });
      expect(await read()).toBe("102000");
      const prepared = vi.spyOn(db, "prepare");
      new SqliteStore(other).putSettings({
        [CASH_SETTINGS_KEY]: { version: 1, records: [{ ...baseline.records[0], balance: "80000" }] },
      });
      expect(await read()).toBe("82000");
      await read("2026-09-27");
      // The date switch reuses the same committed input snapshot; only the
      // selection-dependent summary is rebuilt.
      expect(reads).toHaveBeenCalledTimes(3);
      expect(prepared.mock.calls.some(([sql]) => /from executions\b/i.test(sql))).toBe(false);
      prepared.mockRestore();
      db.exec("BEGIN");
      db.exec("DELETE FROM executions");
      expect(await read()).toBe("80000");
      db.exec("ROLLBACK");
      expect(await read()).toBe("82000");
      // Reclassifying a logged operation cannot make its ledger change disappear.
      other.exec("DELETE FROM executions WHERE id='sell'; UPDATE home_source_change SET entity_kind='reviews' WHERE seq=(SELECT max(seq) FROM home_source_change)");
      expect(await read()).toBe("50000");
      // Publication can compact a change before the next cash request.
      other.exec("DELETE FROM executions WHERE id='buy'; DELETE FROM home_source_change");
      expect(await read()).toBe("80000");
      store.mergeTradeData({ executions: [execution("buy", "buy", "30000", "2026-09-02")] });
      expect(await read()).toBe("50000");
      other.exec("DROP TRIGGER home_executions_delete");
      expect(await read()).toBe("50000");
      other.exec("DELETE FROM executions");
      expect(await read()).toBe("80000");
    } finally {
      other.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("re-decodes one same-length execution update by ID without decoding the full ledger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cash-single-delta-"));
    const file = join(dir, "cash.sqlite");
    const db = new DatabaseSync(file);
    const other = new DatabaseSync(file);
    try {
      initializeSqlite(db);
      const store = new SqliteStore(db);
      store.putSettings({ [CASH_SETTINGS_KEY]: baseline });
      store.mergeTradeData({ instruments, executions: [execution("delta-buy", "buy", "30000", "2026-09-02")] });
      const { GET } = createCashHandlers(store, db);
      const request = new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-26");
      expect((await GET(request).then((response) => response.json()) as CashSummary).cashTotal.originalByCurrency.CNY).toBe("70000");

      const prepared = vi.spyOn(db, "prepare");
      const row = other.prepare("SELECT evidence_json FROM executions WHERE id = ?").get("delta-buy") as { evidence_json: string };
      const nextEvidence = row.evidence_json.replace('"netAmount":"-30000"', '"netAmount":"-30100"');
      expect(nextEvidence).toHaveLength(row.evidence_json.length);
      other.prepare("UPDATE executions SET evidence_json = ? WHERE id = ?").run(nextEvidence, "delta-buy");

      expect((await GET(request).then((response) => response.json()) as CashSummary).cashTotal.originalByCurrency.CNY).toBe("69900");
      expect(prepared.mock.calls.filter(([sql]) => /FROM\s+(?:main\.)?executions\s+WHERE\s+id\s*=\s*\?/i.test(sql))).toHaveLength(1);
      expect(prepared.mock.calls.some(([sql]) => /^\s*SELECT\s+rowid,/i.test(sql) && /FROM\s+(?:main\.)?executions/i.test(sql) && !/WHERE\s+id\s*=\s*\?/i.test(sql))).toBe(false);
      prepared.mockRestore();
    } finally {
      other.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("re-decodes up to sixteen distinct same-length updates and falls back on duplicate IDs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cash-batch-delta-"));
    const file = join(dir, "cash.sqlite");
    const db = new DatabaseSync(file);
    const other = new DatabaseSync(file);
    try {
      initializeSqlite(db);
      const store = new SqliteStore(db);
      store.putSettings({ [CASH_SETTINGS_KEY]: baseline });
      store.mergeTradeData({ instruments, executions: [
        execution("batch-buy-a", "buy", "30000", "2026-09-02"),
        execution("batch-buy-b", "buy", "10000", "2026-09-03"),
      ] });
      const { GET } = createCashHandlers(store, db);
      const request = new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-26");
      expect((await GET(request).then((response) => response.json()) as CashSummary).cashTotal.originalByCurrency.CNY).toBe("60000");

      const prepared = vi.spyOn(db, "prepare");
      for (const [id, before, after] of [
        ["batch-buy-a", "-30000", "-30100"],
        ["batch-buy-b", "-10000", "-10100"],
      ] as const) {
        const row = other.prepare("SELECT evidence_json FROM executions WHERE id = ?").get(id) as { evidence_json: string };
        const nextEvidence = row.evidence_json.replace(`"netAmount":"${before}"`, `"netAmount":"${after}"`);
        expect(nextEvidence).toHaveLength(row.evidence_json.length);
        other.prepare("UPDATE executions SET evidence_json = ? WHERE id = ?").run(nextEvidence, id);
      }

      expect((await GET(request).then((response) => response.json()) as CashSummary).cashTotal.originalByCurrency.CNY).toBe("59800");
      expect(prepared.mock.calls.filter(([sql]) => /FROM\s+(?:main\.)?executions\s+WHERE\s+id\s*=\s*\?/i.test(sql))).toHaveLength(1);
      expect(prepared.mock.calls.some(([sql]) => /^\s*SELECT\s+rowid,/i.test(sql) && /FROM\s+(?:main\.)?executions/i.test(sql) && !/WHERE\s+id\s*=\s*\?/i.test(sql))).toBe(false);

      prepared.mockClear();
      const row = other.prepare("SELECT evidence_json FROM executions WHERE id = ?").get("batch-buy-a") as { evidence_json: string };
      other.prepare("UPDATE executions SET evidence_json = ? WHERE id = ?").run(
        row.evidence_json.replace('"netAmount":"-30100"', '"netAmount":"-30200"'),
        "batch-buy-a",
      );
      const twice = other.prepare("SELECT evidence_json FROM executions WHERE id = ?").get("batch-buy-a") as { evidence_json: string };
      other.prepare("UPDATE executions SET evidence_json = ? WHERE id = ?").run(
        twice.evidence_json.replace('"netAmount":"-30200"', '"netAmount":"-30300"'),
        "batch-buy-a",
      );
      expect((await GET(request).then((response) => response.json()) as CashSummary).cashTotal.originalByCurrency.CNY).toBe("59600");
      expect(prepared.mock.calls.some(([sql]) => /^\s*SELECT\s+rowid,/i.test(sql) && /FROM\s+(?:main\.)?executions/i.test(sql) && !/WHERE\s+id\s*=\s*\?/i.test(sql))).toBe(true);
      prepared.mockRestore();
    } finally {
      other.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to a full execution read when the event table is not AUTOINCREMENT", async () => {
    for (const fakeSequence of [false, true]) {
      const dir = mkdtempSync(join(tmpdir(), "cash-watermark-guard-"));
      const file = join(dir, "cash.sqlite");
      const db = new DatabaseSync(file);
      const other = new DatabaseSync(file);
      try {
        initializeSqlite(db);
        const store = new SqliteStore(db);
        store.putSettings({ [CASH_SETTINGS_KEY]: baseline });
        store.mergeTradeData({ instruments, executions: [execution("guard-buy", "buy", "18000", "2026-09-02")] });
        const { GET } = createCashHandlers(store, db);
        const read = async () => {
          const response = await GET(new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-26"));
          expect(response.status).toBe(200);
          return (await response.json() as CashSummary).cashTotal.originalByCurrency.CNY;
        };

        const ddl = (other.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='home_source_change'").get() as { sql: string }).sql;
        other.exec(`DROP TABLE home_source_change;${ddl.replace(/AUTOINCREMENT/i, "/* AUTOINCREMENT */")}`);
        if (fakeSequence) other.exec("INSERT INTO sqlite_sequence(name,seq) VALUES('home_source_change',18)");
        expect(await read()).toBe("82000");
        const row = other.prepare("SELECT evidence_json FROM executions WHERE id='guard-buy'").get() as { evidence_json: string };
        other.prepare("UPDATE executions SET evidence_json=? WHERE id=?").run(
          row.evidence_json.replace('"netAmount":"-18000"', '"netAmount":"-17000"'),
          "guard-buy",
        );
        expect(await read()).toBe("83000");
      } finally {
        other.close();
        db.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("reads real executions, baselines, metadata, and FX in one persisted calculation path", async () => {
    const store = memoryStore();
    const { GET } = createCashHandlers(store);

    const response = await GET(new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-26&targetCurrency=CNY"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json() as {
      cashTotal: { originalByCurrency: Record<string, string>; converted: string | null };
      todayProceeds: { originalByCurrency: Record<string, string> };
      todayProceedsStatus: string;
    };
    expect(body.cashTotal.originalByCurrency).toEqual({ CNY: "102000" });
    expect(body.cashTotal.converted).toBe("102000");
    expect(body.todayProceeds.originalByCurrency).toEqual({ CNY: "32000" });
    expect(body.todayProceedsStatus).toBe("available");
    expect(store.getExecutions).toHaveBeenCalledOnce();
    expect(store.getInstruments).toHaveBeenCalledOnce();
  });

  it("keeps injected stores isolated even when they share a database connection", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      initializeSqlite(db);
      const first = memoryStore();
      const second = memoryStore();
      second.getSettings = vi.fn(() => ({
        [CASH_SETTINGS_KEY]: { ...baseline, records: [{ ...baseline.records[0], balance: "200000" }] },
      }));
      const request = new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-26");
      const firstResponse = await createCashHandlers(first, db).GET(request);
      const secondResponse = await createCashHandlers(second, db).GET(request);
      expect((await firstResponse.json() as CashSummary).cashTotal.originalByCurrency.CNY).toBe("100000");
      expect((await secondResponse.json() as CashSummary).cashTotal.originalByCurrency.CNY).toBe("200000");
    } finally {
      db.close();
    }
  });

  it("does not read another simulation run and accepts the canonical whole-account scope", async () => {
    const store = memoryStore({
      getExecutions: vi.fn(() => [execution("live", "sell", "10")]),
    });
    const { GET } = createCashHandlers(store);
    expect((await GET(new Request("http://localhost/api/trading-room/cash"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/trading-room/cash?nature=simulation"))).status).toBe(200);
    expect((await GET(new Request("http://localhost/api/trading-room/cash?nature=simulation&accountId=legacy-account"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/trading-room/cash?nature=live&simulationRunId=run-a"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/trading-room/cash?nature=live&targetCurrency=USD"))).status).toBe(400);
  });

  it("maps malformed dates and storage failures to stable errors", async () => {
    const store = memoryStore();
    const { GET } = createCashHandlers(store);
    expect((await GET(new Request("http://localhost/api/trading-room/cash?nature=live&today=2026-09-99"))).status).toBe(400);

    const failing = memoryStore();
    vi.mocked(failing.getSettings).mockImplementation(() => { throw new Error("db unavailable"); });
    expect((await createCashHandlers(failing).GET(new Request("http://localhost/api/trading-room/cash?nature=live"))).status).toBe(503);
  });
});
