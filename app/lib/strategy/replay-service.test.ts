import { DatabaseSync } from "node:sqlite";
import { it, expect } from "vitest";
import { initializeSqlite, withSqliteTransaction } from "../../../db/sqlite";
import { allocation, newDraft } from "../contracts/strategy-experiments";
import type { ReplayRequest } from "../contracts/strategy-replay";
import { experimentSample } from "./experiment-sample";
import { builtInMethods } from "./catalog-packages";
import { listExperiments, writeExperiment } from "./experiment-service";
import { buildStrategyResults } from "./strategy-results";
import { compareGroups } from "./strategy-compare";
import { resultSnapshot, replay, replaySummary, replaySeen, inheritReplaySeen } from "./replay-service";

function database() {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  return db;
}
function fixture(db = database(), cash = "100000", charge = "0") {
  const draft = {
    ...newDraft(),
    name: "回放测试",
    step: 2,
    term: "1w",
    groups: builtInMethods
      .slice(0, 2)
      .map((m, i) => ({ ...allocation(m), cash: i ? cash : "100000", fee: charge, tax: "0", slippage: charge })),
  };
  const p = writeExperiment(db, { action: "preview", draft });
  if (!("fingerprint" in p)) throw Error();
  writeExperiment(db, { action: "confirm", draft: { ...draft, step: 4 }, fingerprint: p.fingerprint });
  const run = (request: Omit<ReplayRequest, "id"> = { action: "open" }) =>
    replay(db, { ...request, id: draft.id });
  return { db, run };
}
const first = { action: "step", source: "step", version: 0, group: 0, expected: 0, key: "first" } as const;

it("projects only the selected day and retains committed progress and exposure after reopening", () => {
  const { run, db } = fixture();
  const start = run();
  expect(start.days.map((d) => [d.date, d.book.cash, d.executionThrough])).toEqual([
    ["2024-06-14", "100000", null],
  ]);
  const next = run(first);
  const report = resultSnapshot(db, next.id);
  expect(report.groups[0]).toEqual(next.days);
  expect(report.bars).toEqual(next.bars);
  expect(run()).toEqual(next);
  expect(next.days[1].date).toBe("2024-06-17");
  expect(next.days[1].book).toMatchObject({
    cash: "98000",
    netAsset: "100100",
    fills: [{ instrumentId: "B", quantity: 100, price: "20", amount: "2000" }],
  });
  expect(start.bars.B.at(-1)).toEqual({
    date: "2024-06-14",
    open: "20",
    high: "21",
    low: "19",
    close: "20",
    weekEnd: true,
  });
  expect(next.bars.B.at(-1)).toEqual({
    date: "2024-06-17",
    open: "20",
    high: "22",
    low: "20",
    close: "21",
    weekEnd: false,
  });
  expect(next.seen).toMatchObject({ date: "2024-06-17", source: "step" });
  expect(run(first)).toEqual(next);
  expect(() => run({ ...first, source: "play" })).toThrow(/冲突/);
  const back = run({ action: "view", group: 0, version: 1, key: "back", revision: 0 });
  expect(back.days).toEqual(start.days);
  expect(back.bars).toEqual(start.bars);
  expect(back.common).toBe(1);
  expect(back.seen).toEqual(next.seen);
  expect(listExperiments(db)[0]).toMatchObject({
    lastView: { group: 0, date: "2024-06-14" },
    seen: { date: "2024-06-17" },
  });
  expect(run()).toEqual(back);
  expect(() => run({ ...first, key: "old" })).toThrow(/冲突/);
  expect(() => run({ ...first, key: "step", version: 2, expected: 1 })).toThrow();
  const latest = run({ action: "view", group: 0, version: 2, key: "latest", revision: 1, event: 0 });
  expect(run()).toEqual(latest);
  expect(latest.event).toBe(0);
  expect(listExperiments(db)[0].lastView).toEqual({ group: 0, date: "2024-06-17" });
  const copied = crypto.randomUUID();
  withSqliteTransaction(db, () => {
    db.prepare("insert into strategy_experiments(id,revision,draft,updated_at) values(?,1,'{}','now')").run(
      copied,
    );
    inheritReplaySeen(db, latest.id, copied);
  });
  expect(replaySeen(db, copied)).toMatchObject({ date: "2024-06-17", source: "copy" });
  expect(() => db.exec("delete from strategy_replay_seen")).toThrow(/Immutable/);
  expect(() => db.exec("update strategy_replay_seen set date='2024-01-01'")).toThrow(/Immutable/);
  db.close();
});
it("rolls back one group after its day insert, keeps the common view, and retries only the failed group", () => {
  const { run, db } = fixture();
  db.exec(
    `create trigger fail before update on strategy_research_runs when json_extract(new.id,'$[1]')=1 begin select raise(abort,'fault'); end`,
  );
  const partial = replay(db, { ...first, id: run().id, source: "target" }, "append-v1");
  expect(partial).not.toHaveProperty("appendFrom");
  expect(partial.progress.map((p) => p.revision)).toEqual([1, 0]);
  expect(replaySummary(db, partial.id)?.failure).toContain("2024-06-17");
  expect(partial.days).toHaveLength(1);
  const locked = resultSnapshot(db, partial.id);
  expect(locked.groups.map((days) => days.length)).toEqual([1, 1]);
  expect(locked.bars.B.at(-1)?.date).toBe("2024-06-14");
  expect(partial.seen).toBeNull();
  expect(run()).toEqual(partial);
  expect(db.prepare("select count(*) n from strategy_research_days").get()?.n).toBe(3);
  const ahead = run({ action: "group", group: 0, version: 1, key: "ahead" });
  expect(ahead.seen).toMatchObject({ source: "group", date: "2024-06-17" });
  expect(ahead.days).toHaveLength(2);
  db.exec("drop trigger fail");
  const retry = replay(db, { ...first, id: partial.id, source: "retry", version: 2, key: "retry" }, "append-v1");
  expect(retry.progress.map((p) => p.revision)).toEqual([1, 1]);
  expect(replaySummary(db, partial.id)?.failure).toBeUndefined();
  expect(db.prepare("select count(*) n from strategy_research_days").get()?.n).toBe(4);
  expect(run()).toEqual(retry);
  db.close();
});
it("keeps play, step, and a target on one ledger and never steps past the last day", () => {
  const db = database();
  const results = (["play", "step", "target"] as const).map((source) => {
    const { run } = fixture(db);
    let current = run();
    for (let i = 0; i < 5; i++) {
      current = run({ ...first, source, key: String(i), version: i, expected: i });
      expect(current.common).toBe(i + 1);
      expect(current.seen?.source).toBe(source);
      expect(current.seen?.date).toBe(current.days.at(-1)?.date);
    }
    expect(() => run({ ...first, source, key: "end", version: 5, expected: 5 })).toThrow(/最后/);
    expect(run()).toEqual(current);
    const rows = db
      .prepare(
        "select revision,state_json from strategy_research_days where json_extract(run_id,'$[0]')=? order by json_extract(run_id,'$[1]'),revision",
      )
      .all(current.id);
    expect(rows).toHaveLength(12);
    return rows;
  });
  db.close();
  expect(results[0]).toEqual(results[1]);
  expect(results[1]).toEqual(results[2]);
});

it("recovers the complete day if the view write fails after the ledger commits", () => {
  const { run, db } = fixture();
  const runId = run().id;
  db.exec(`create trigger interrupt before update on strategy_replay_views
    when new.pending is null begin select raise(abort,'interrupted'); end`);
  expect(() => run(first)).toThrow(/interrupted/);
  expect(() => resultSnapshot(db, runId)).toThrow(/待确认/);
  db.exec("drop trigger interrupt");
  const saved = run();
  expect(saved.days.map((d) => d.date)).toEqual(["2024-06-14", "2024-06-17"]);
  expect(saved.seen?.source).toBe("step");
  expect(run(first)).toEqual(saved);
  expect(db.prepare("select count(*) n from strategy_replay_seen").get()?.n).toBe(1);
  db.close();
});

it("reconciles the smallest configured costs at the largest principal after two committed sessions", () => {
  const { db, run } = fixture(database(), "99999999999999.99999999", "0.00000001");
  run(first);
  const next = run({ ...first, key: "second", expected: 1, version: 1 });
  const { groups } = resultSnapshot(db, next.id);
  expect(groups[1][2]).toMatchObject({
    date: "2024-06-18",
    amountPrecision: 40,
    book: { cash: "99999999997999.99999958999999998", netAsset: "99999999999999.99999958999999998" },
  });
  const results = groups.map((days) => buildStrategyResults(days));
  const { rows } = compareGroups(results.map(({ days }) => ({ days, selected: true, partial: false })));
  expect(rows.map(({ rank }) => rank)).toEqual([2, 1]);
  for (const [i, result] of results.entries()) {
    expect(result).toMatchObject({
      pnl: "-0.00000040000000002",
      unrealized: "-0.00000040000000002",
      fees: "0.00000020000000002",
      slippage: "0.0000002",
      returnPct: rows[i].returnPct,
    });
  }
  db.close();
});

it("reconstructs each target day exactly and returns full history on duplicate requests", () => {
  const { db, run } = fixture();
  let previous = run();
  for (let expected = 0; expected < 5; expected++) {
    const request = { ...first, id: previous.id, source: "target", expected, version: expected, key: String(expected) };
    const delta = replay(db, request, "append-v1");
    const full = run();
    expect(delta).toEqual({
      ...full,
      appendFrom: expected,
      days: full.days.slice(previous.days.length),
      bars: Object.fromEntries(Object.entries(full.bars).map(([id, bars]) => [id, bars.slice(previous.bars[id].length)])),
    });
    expect(delta.days).toHaveLength(1);
    expect(delta.days[0].amountPrecision).toBe(40);
    expect(delta.bars.B.map((bar) => bar.date)).toEqual([delta.days[0].date]);
    expect(replay(db, request, "append-v1")).toEqual(full);
    expect(replay(db, request)).toEqual(full);
    previous = full;
  }
  db.close();
});

it("sends the whole revised price history when a past candle changes at the next close", () => {
  const { bars } = experimentSample.instruments[1];
  const original = bars.find((bar) => bar.tradingDate === "2024-06-14")!;
  const db = database();
  bars.push({ ...original, high: "23", publicAt: "2024-06-17T15:00:00+08:00", revision: "2" });
  try {
    const { run } = fixture(db);
    const start = run();
    expect(start.bars.B.at(-1)?.high).toBe("21");
    const next = replay(db, { ...first, id: start.id, source: "target" }, "append-v1");
    expect(next).toEqual(run());
    expect(next.bars.B.at(-2)?.high).toBe("23");
  } finally {
    bars.pop();
    db.close();
  }
});

it("keeps the active lookback date and clears stale fill selection across synchronized groups", () => {
  const { db, run } = fixture();
  run(first);
  const latest = run({ ...first, key: "second", expected: 1, version: 1 });
  run({ action: "view", group: 0, version: 2, key: "fill", revision: 1, event: 0 });
  const peer = run({ action: "group", group: 1, version: 3, key: "peer" });
  expect(peer.days.at(-1)?.date).toBe("2024-06-17");
  expect(peer.event).toBeUndefined();
  run({ action: "view", group: 1, version: 4, key: "back", revision: 0 });
  const back = run({ action: "group", group: 0, version: 5, key: "original" });
  expect(back.days).toEqual(latest.days.slice(0, 1));
  expect(back.event).toBeUndefined();
  expect(back.common).toBe(2);
  expect(back.seen).toEqual(latest.seen);
  expect(run()).toEqual(back);
  db.close();
});

it("returns a full projection when the close offset spells a different date from the trading day", () => {
  const date = "2024-06-17";
  const session = experimentSample.calendar.sessions.find((row) => row.date === date)!;
  const bars = experimentSample.instruments.map((row) => row.bars.find((bar) => bar.tradingDate === date)!);
  const original = session.closeAt;
  const db = database();
  try {
    session.closeAt = "2024-06-16T23:00:00-08:00";
    for (const bar of bars) bar.publicAt = session.closeAt;
    const { run } = fixture(db);
    const next = replay(db, { ...first, id: run().id, source: "target" }, "append-v1");
    expect(next).not.toHaveProperty("appendFrom");
    expect(next.days[1]).toMatchObject({ date, at: session.closeAt });
    expect(next).toEqual(run());
  } finally {
    session.closeAt = original;
    for (const bar of bars) bar.publicAt = original;
    db.close();
  }
});
