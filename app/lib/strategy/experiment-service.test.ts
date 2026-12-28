import * as engine from "./research-service";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { initializeSqlite } from "../../../db/sqlite";
import { allocation, newDraft, type Draft } from "../contracts/strategy-experiments";
import { sampleWindow } from "../contracts/strategy-window";
import { builtInMethods } from "./catalog-packages";
import { mutateCatalog } from "./catalog-store";
import { experimentGapSample } from "./experiment-sample";
import { listExperiments, writeExperiment } from "./experiment-service";
function setup() {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  const draft: Draft = {
    ...newDraft(),
    name: "核对",
    step: 2,
    groups: builtInMethods.slice(0, 2).map((m, i) => ({
      ...allocation(m),
      cash: i ? "20000" : "11000.00123",
      fee: "0.03",
      tax: "0.1",
      slippage: "0",
    })),
  };
  return { db, draft };
}
it("checks date boundaries and a partial horizon against complete sessions", () => {
  const d = { ...newDraft(), date: "2024-01-31" };
  expect(
    (["1w", "1m", "3m", "6m", "12m"] as const).map((term) => {
      const w = sampleWindow({ ...d, term });
      return [w.nominalEnd, w.actualEnd];
    }),
  ).toEqual([
    ["2024-02-07", "2024-02-07"],
    ["2024-02-29", "2024-02-29"],
    ["2024-04-30", "2024-04-30"],
    ["2024-07-31", "2024-07-31"],
    ["2025-01-31", "2025-01-31"],
  ]);
  expect(sampleWindow({ ...d, date: "2024-06-16" }).start).toBe("2024-06-14");
  expect(sampleWindow({ ...d, date: "2024-06-17", time: "10:00" }).start).toBe("2024-06-14");
  expect(sampleWindow({ ...d, date: "2025-06-01" }).partial).toBe(true);
});
it("preserves drafts, rejects stale inputs, and commits one immutable all-cash experiment", () => {
  const { db, draft } = setup();
  const run = (action: string, d: Draft, fingerprint?: string) =>
    writeExperiment(db, { action, draft: d, fingerprint });
  run("save", draft);
  expect(listExperiments(db)[0].draft.groups[0].cash).toBe("11000.00123");
  expect(() => run("save", draft)).toThrow(/冲突/);
  draft.revision++;
  const p = run("preview", draft);
  if (!("fingerprint" in p)) throw Error();
  expect(p.groups[0].rows.some((row) => row.quantity === 100)).toBe(true);
  const count = (table: string) => db.prepare("select count(*) n from " + table).get()?.n;
  expect(count("strategy_research_snapshots")).toBe(0);
  draft.step = 4;
  const confirm = () => run("confirm", draft, p.fingerprint);
  draft.groups[1].fee = "0.5";
  expect(confirm).toThrow(/预览/);
  draft.groups[1].fee = "0.03";
  db.exec(
    "create trigger fail_second before insert on strategy_research_runs when (select count(*) from strategy_research_runs)=1 begin select raise(abort,'second');end",
  );
  expect(confirm).toThrow(/second/);
  expect(count("strategy_research_runs")).toBe(0);
  expect(count("strategy_research_snapshots")).toBe(0);
  expect(listExperiments(db)[0].status).toBe("草稿");
  db.exec("drop trigger fail_second");
  expect(confirm()).toEqual(confirm());
  const items = listExperiments(db);
  expect(items).toHaveLength(1);
  expect(items[0].status).toBe("未开始");
  expect(items[0].runs.map((r) => [r.revision, r.cash, r.holdings])).toEqual([
    [0, "11000.00123", 0],
    [0, "20000", 0],
  ]);
  draft.name = "changed";
  expect(confirm).toThrow(/冲突/);
  expect(count("strategy_research_days")).toBe(2);
  db.close();
});
it("blocks archived packages, unknown fees, missing data, and real universes", () => {
  const { db, draft } = setup();
  const preview = () => writeExperiment(db, { action: "preview", draft });
  draft.universe = "real";
  expect(preview).toThrow(/授权/);
  draft.universe = "sample";
  draft.groups[0].fee = "";
  expect(preview).toThrow(/费/);
  draft.groups[0].fee = "0";
  draft.date = "2025-06-01";
  expect(preview).toThrow(/覆盖/);
  draft.allowPartial = true;
  const p = preview();
  if (!("fingerprint" in p)) throw Error();
  mutateCatalog(db, 0, {
    type: "manage",
    id: builtInMethods[0].slots.screen.id,
    changes: { archived: true },
  });
  expect(() =>
    writeExperiment(db, { action: "confirm", draft: { ...draft, step: 4 }, fingerprint: p.fingerprint }),
  ).toThrow(/归档/);
  expect(listExperiments(db)).toEqual([]);
  db.close();
});

it("shows distinct cash-only outcomes and separates plugin errors from missing inputs", () => {
  const { db, draft } = setup();
  expect(sampleWindow({ ...draft, date: "2024-06-17", time: "10:00", timeZone: "UTC" }).start).toBe(
    "2024-06-17",
  );
  draft.date = "2024-06-18";
  const preview = () => writeExperiment(db, { action: "preview", draft });
  const p = preview();
  if (!("fingerprint" in p)) throw Error();
  expect(p.groups.map((g) => g.message)).toEqual(["无候选，保留现金", "无买入信号，保留现金"]);
  expect(p.groups.every((g) => g.cashWeight === "100.0000")).toBe(true);
  const spy = vi.spyOn(engine, "previewMethod").mockImplementationOnce(() => {
    throw Error("plugin");
  });
  try {
    expect(preview).toThrow(/策略执行失败/);
  } finally {
    spy.mockRestore();
  }
  draft.date = "2023-12-01";
  expect(preview).toThrow(/数据不足/);
  draft.date = "2024-06-14";
  draft.groups[1].cash = "1";
  expect(preview).toThrow(/本金不足/);
  expect(listExperiments(db)).toEqual([]);
  db.close();
});

it("requires explicit consent to the inspected warmup gaps and locks only the remaining symbols", () => {
  const { db, draft } = setup();
  draft.universe = "sample-gaps";
  draft.term = "1w";
  const run = (action: string, d = draft, fingerprint?: string) =>
    writeExperiment(db, { action, draft: d, fingerprint });
  const coverage = run("coverage", { ...draft, name: "", step: 1, groups: [] });
  if (!("token" in coverage)) throw Error();
  expect(coverage).toMatchObject({
    start: "2024-06-13",
    end: "2024-06-14",
    eligible: ["A", "B"],
    gaps: [{ id: "C", reason: "缺少完整的两日预热日线" }],
  });
  expect(() => run("preview", { ...draft, allowPartial: true })).toThrow(/剩余集合/);
  expect(() => run("save", { ...draft, coverageToken: "0".repeat(64) })).toThrow(/覆盖/);
  draft.coverageToken = coverage.token;
  expect(() => run("preview", { ...draft, id: crypto.randomUUID() })).toThrow(/覆盖/);
  expect(() => run("preview", { ...draft, term: "1m" })).toThrow(/覆盖/);
  expect(() => run("preview", { ...draft, universe: "sample" })).toThrow(/覆盖/);
  expect(() => run("save", Object.assign({ ...draft }, { exclude: ["A"] }))).toThrow();
  expect(listExperiments(db)).toEqual([]);
  run("save");
  const reopened = listExperiments(db)[0].draft;
  expect(reopened.coverageToken).toBe(coverage.token);
  const preview = run("preview", reopened);
  if (!("fingerprint" in preview)) throw Error();
  expect(preview.coverage).toEqual(coverage);
  expect(preview.groups.map((g) => g.rows.map((r) => r.symbol).sort())).toEqual([
    ["A", "B"],
    ["A", "B"],
  ]);
  reopened.step = 4;
  expect(() => run("confirm", { ...reopened, time: "16:01" }, preview.fingerprint)).toThrow(/覆盖/);
  expect(db.prepare("select id from strategy_research_snapshots").all()).toEqual([]);
  run("confirm", reopened, preview.fingerprint);
  expect(listExperiments(db)[0].preview?.coverage).toEqual(coverage);
  const payload = db
    .prepare("select payload_json from strategy_research_snapshots where id=?")
    .get(preview.snapshot)!;
  expect(JSON.parse(String(payload.payload_json)).quality.excluded).toEqual(["C"]);
  db.close();
});

it("rechecks the actual available set and keeps partial-horizon consent separate", () => {
  const { db, draft } = setup();
  draft.universe = "sample-gaps";
  draft.date = "2025-06-01";
  const coverage = writeExperiment(db, { action: "coverage", draft });
  if (!("token" in coverage)) throw Error();
  draft.coverageToken = coverage.token;
  const preview = () => writeExperiment(db, { action: "preview", draft });
  expect(preview).toThrow(/部分区间/);
  draft.allowPartial = true;
  expect(preview()).toMatchObject({ coverage, window: { partial: true } });
  const original = experimentGapSample.instruments;
  try {
    experimentGapSample.instruments = original.slice(1);
    expect(preview).toThrow(/覆盖确认已失效/);
    experimentGapSample.instruments = original.slice(2);
    expect(preview).toThrow(/没有可评估/);
    expect(listExperiments(db)).toEqual([]);
  } finally {
    experimentGapSample.instruments = original;
    db.close();
  }
});
