import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { initializeSqlite } from "../../../db/sqlite";
import { fixture, request } from "./research-fixture.test-support";
import { lockSnapshot, readAsOf } from "./research-snapshot";
import { startResearch, stepResearch, readResearch } from "./research-service";

const model = {
  version: "sample-v1",
  market: "CN-SH",
  currency: "CNY",
  feeRate: "0",
  slippage: "0",
  sellTaxRate: "0",
} as const;
const settings = { cash: "100000", model, strategies: ["leader@1.0.0", "threshold@1.0.0", "hold@1.0.0"] };

it("replays exact differentiated ledgers, keeps durable receipts and rolls the whole day back", () => {
  const dir = mkdtempSync(join(tmpdir(), "strategy-ledger-"));
  const path = join(dir, "isolated.sqlite");
  let db = new DatabaseSync(path);
  try {
    initializeSqlite(db);
    const { id } = lockSnapshot(db, fixture(), request);
    expect(() =>
      startResearch(db, "failed", id, { ...settings, strategies: ["leader@1.0.0", "missing"] }),
    ).toThrow();
    expect(db.prepare("select count(*) n from strategy_research_runs").get()?.n).toBe(0);
    const ids = startResearch(db, "experiment", id, settings);
    expect(startResearch(db, "experiment", id, settings)).toEqual(ids);
    expect(() => startResearch(db, "experiment", id, { ...settings, cash: "2000" })).toThrow(/conflict/i);
    const [a, b, c] = ids;
    const t0 = readResearch(db, a);
    expect(t0.book.fills).toHaveLength(0);
    expect(t0.plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    expect(readResearch(db, b).plan.targets).toEqual([]);
    const control = stepResearch(db, b, 0, "next");
    expect(Number(control.book.netAsset)).toBe(100000);
    expect(control.book.orders).toHaveLength(0);
    db.exec(
      "create trigger fail_day before update on strategy_research_runs begin select raise(abort,'injected'); end",
    );
    expect(() => stepResearch(db, a, 0, "next")).toThrow(/injected/);
    expect(db.prepare("select count(*) n from strategy_research_days where run_id=?").get(a)?.n).toBe(1);
    expect(readResearch(db, a)).toEqual(t0);
    expect(readResearch(db, b)).toEqual(control);
    db.exec("drop trigger fail_day");
    expect(() => stepResearch(db, a, 0, "next", AbortSignal.abort())).toThrow();
    expect(() => readAsOf(db, id, control.at, a)).toThrow();
    const first = stepResearch(db, a, 0, "next");
    expect(first.date).toBe("2024-06-17");
    expect(first.book.holdings.A.quantity).toBe(100);
    expect(first.plan.targets).toEqual([]);
    expect(readAsOf(db, id, first.at, a).A.series.at(-1)?.date).toBe(first.date);
    expect(() => stepResearch(db, a, 0, "racing")).toThrow(/conflict/i);
    expect(() => stepResearch(db, a, 1, "next")).toThrow(/conflict/i);
    expect(stepResearch(db, c, 0, "next").plan.targets).toBeNull();
    db.close();
    db = new DatabaseSync(path);
    initializeSqlite(db);
    const final = stepResearch(db, a, 1, "finish");
    expect(Number(final.book.netAsset)).toBe(100100);
    expect(final.book.holdings.A).toBeUndefined();
    expect(final.pendingReason).toBe("end-of-window");
    expect(() => stepResearch(db, a, 2, "past")).toThrow();
    const hold = stepResearch(db, c, 1, "finish");
    expect(Number(hold.book.netAsset)).toBe(100050);
    expect(hold.book.holdings.A.quantity).toBe(100);
    expect(stepResearch(db, a, 0, "next")).toEqual(first);
    expect(readResearch(db, a, 0)).toEqual(t0);
    expect(readResearch(db, a)).toEqual(final);
    const [again] = startResearch(db, "again", id, settings);
    expect(stepResearch(db, again, 0, "one")).toEqual(first);
    expect(stepResearch(db, again, 1, "two")).toEqual(final);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects a late opening revision as a fill source and stops on missing status", () => {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  const source = fixture(),
    a = source.instruments[0];
  a.openings.push({ ...a.openings[3], open: "180", revision: "v2", publicAt: "2024-06-17T10:00:00+08:00" });
  a.openings[4].status = "delisted";
  const { id } = lockSnapshot(db, source, request);
  const [run] = startResearch(db, "cost", id, {
    ...settings,
    model: { ...model, feeRate: "0.001", slippage: "0.01" },
  });
  const next = stepResearch(db, run, 0, "buy");
  expect(Number(next.book.netAsset)).toBe(100088.99);
  expect(() => stepResearch(db, run, 1, "exit")).toThrow();
  expect(readResearch(db, run)).toEqual(next);
  db.close();
});

it("commits stale valuation on a proven suspension but rejects an unexplained gap", () => {
  for (const known of [true, false]) {
    const db = new DatabaseSync(":memory:");
    initializeSqlite(db);
    const s = fixture(),
      a = s.instruments[0];
    a.bars.pop();
    if (known) Object.assign(a.openings[4], { status: "suspended", open: undefined });
    const { id } = lockSnapshot(db, s, request);
    const [run] = startResearch(db, "suspended", id, settings);
    stepResearch(db, run, 0, "buy");
    if (known) {
      const day = stepResearch(db, run, 1, "halt");
      expect(day.book.holdings.A.staleDays).toBe(1);
      expect(day.book.fills).toEqual([]);
      expect(Number(day.book.netAsset)).toBe(100100);
    } else expect(() => stepResearch(db, run, 1, "halt")).toThrow();
    db.close();
  }
});

it("locks the EMA20 draft to complete weeks and separates rebalancing from the initial hold", () => {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  const s = fixture(),
    sample = s.instruments[0];
  const sessions = Array.from({ length: 306 }, (_, i) => {
    const date = new Date(Date.UTC(2023, 0, 2 + i + 2 * Math.floor(i / 5))).toISOString().slice(0, 10);
    return { date, openAt: date + "T09:30:00+08:00", closeAt: date + "T15:00:00+08:00", weekEnd: i % 5 === 4 };
  });
  s.calendar = { ...s.calendar, sessions, coveredThrough: sessions.at(-1)!.date };
  s.instruments = ["A", "B", "C"].map((id) => ({
    id,
    reports: [],
    membership: [
      { ...sample.membership[0], symbol: id, publicAt: "2022-01-01T00:00:00Z", effective: "2022-01-03" },
    ],
    bars: sessions.map(({ date, closeAt }, i) => {
      const high = i >= (id === "C" ? 300 : 295);
      return {
        ...sample.bars[0],
        tradingDate: date,
        publicAt: closeAt,
        close: high ? "110.5" : "100",
        low: !high ? "100" : i >= 300 && id === "A" ? "105" : "101",
        totalCap: "21000000000",
        historicalShareBasis: "dated shares",
        turnover: "21000000",
      };
    }),
    openings: sessions.map(({ date, openAt }, i) => ({
      ...sample.openings[0],
      date,
      publicAt: openAt,
      lot: 1,
      open: i >= 305 ? "110" : "100",
    })),
  }));
  const { id } = lockSnapshot(db, s, {
    ...request,
    t0: sessions[299].closeAt,
    term: "1m",
    requireFundamentals: true,
    warmup: 300,
  });
  const [weekly, hold] = startResearch(db, "ema", id, {
    ...settings,
    strategies: ["ema20@1.0.0", "ema20-hold@1.0.0"],
  });
  for (const run of [weekly, hold]) {
    expect(readResearch(db, run).plan.targets?.map((t) => t.instrumentId)).toEqual(["A", "B"]);
    for (let n = 0; n < 6; n++) {
      const day = stepResearch(db, run, n, "day" + n);
      if (n === 0) expect(day.book.holdings.A.quantity).toBe(450);
      if (n === 4 && run === weekly)
        expect(day.plan.targets?.map((t) => t.instrumentId).sort()).toEqual(["B", "C"]);
      else expect(day.plan.targets).toBeNull();
    }
  }
  expect(Object.keys(readResearch(db, weekly).book.holdings).sort()).toEqual(["B", "C"]);
  expect(
    readResearch(db, weekly)
      .book.fills.map((f) => f.instrumentId)
      .sort(),
  ).toEqual(["A", "B", "C"]);
  expect(Object.keys(readResearch(db, hold).book.holdings).sort()).toEqual(["A", "B"]);
  expect(readResearch(db, hold).book.fills).toEqual([]);
  db.close();
});

it("isolates early plans and committed ledgers from future prices, revisions and membership", () => {
  const db = new DatabaseSync(":memory:");
  try {
    initializeSqlite(db);
    const timelines = [false, true].map((changed) => {
      const source = fixture();
      const a = source.instruments[0];
      const c = structuredClone(a);
      c.id = "C";
      c.membership[0].member = false;
      c.membership.push({
        ...c.membership[0],
        member: true,
        publicAt: "2024-06-18T08:00:00+08:00",
        effective: changed ? "2024-06-19" : "2024-06-18",
      });
      source.instruments.push(c);
      if (changed) {
        a.bars[4].close = "9000";
        a.reports[1].value = "-100";
      }
      const { id } = lockSnapshot(db, source, request);
      const [run] = startResearch(db, String(changed), id, settings);
      const initial = readResearch(db, run);
      const first = stepResearch(db, run, 0, "first");
      const final = stepResearch(db, run, 1, "last");
      return {
        id,
        early: { initial, first, view: readAsOf(db, id, first.at, run), replay: readResearch(db, run, 0) },
        final,
        view: readAsOf(db, id, final.at, run),
      };
    });
    const [before, after] = timelines;
    expect(before.id).not.toBe(after.id);
    expect(before.early).toEqual(after.early);
    expect(before.early.view.C).toBeUndefined();
    expect(before.view.C).toBeDefined();
    expect(after.view.C).toBeUndefined();
    expect(before.final.plan.targets).not.toEqual(after.final.plan.targets);
  } finally {
    db.close();
  }
});
