import { DatabaseSync } from "node:sqlite";
import { describe, it, expect } from "vitest";
import { initializeSqlite } from "../../../db/sqlite";
import { fixture, request } from "./research-fixture.test-support";
import { lockSnapshot, readAsOf, inspectHistory } from "./research-snapshot";

function database() {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  return db;
}
describe("historical snapshot", () => {
  it("enforces event and publication cutoffs independently of subsequent collection", () => {
    const db = database(),
      source = fixture();
    const { id } = lockSnapshot(db, source, { ...request, t0: "2024-06-18T15:00:00+08:00", warmup: 1 });
    for (const [day, before, after] of [
      ["12", undefined, "8"],
      ["18", "8", "3"],
    ] as const) {
      for (const ms of [-1, 0, 1]) {
        const t = new Date(Date.parse(`2024-06-${day}T00:00:00Z`) + ms).toISOString();
        expect(readAsOf(db, id, t).A.reports[0]?.value).toBe(ms < 0 ? before : after);
      }
    }
    expect(readAsOf(db, id, "2024-06-14T14:59:59+08:00").A.series.at(-1)?.date).toBe("2024-06-13");
    expect(readAsOf(db, id, "2024-06-14T15:00:00+08:00").A.series.at(-1)?.weekEnd).toBe(true);
    expect(() => readAsOf(db, id, "2024-06-18T15:00:00.001+08:00")).toThrow();
    db.close();
  });
  it("locks canonical revisions, masks future prices, revisions, and entrants even across source changes", () => {
    const db = database(),
      source = fixture();
    const entrant = structuredClone(source.instruments[0]);
    entrant.id = "C";
    entrant.membership[0].effective = "2024-06-17";
    source.instruments.push(entrant);
    const a = lockSnapshot(db, source, request);
    const view = readAsOf(db, a.id, request.t0);
    expect(Object.keys(view)).toEqual(["A", "B"]);
    expect(view.A.reports[0].value).toEqual("8");
    expect(JSON.stringify(view)).not.toMatch(/2024-06-(17|18|20)|fetchedAt/);
    expect(lockSnapshot(db, structuredClone(source), request)).toEqual(a);
    source.instruments[0].bars[4].close = "100000";
    source.instruments[0].reports[1].value = "99";
    entrant.membership[0].effective = "2024-06-18";
    const b = lockSnapshot(db, source, request);
    expect(a.id).not.toBe(b.id);
    expect(readAsOf(db, b.id, request.t0)).toEqual(view);
    source.instruments[0].bars[2].close = "300";
    expect(readAsOf(db, a.id, request.t0)).toEqual(view);
    for (const sql of [
      "delete from strategy_research_snapshots",
      "update strategy_research_snapshots set payload_json='{}'",
    ])
      expect(() => db.exec(sql)).toThrow();
    db.close();
  });
  it("blocks unknown publication, raw basis and missing warmup, records explicit bias and four quality dimensions", () => {
    const db = database(),
      s = fixture();
    s.universe = "imported";
    s.instruments[0].reports[0].publicAt = "";
    expect(() => lockSnapshot(db, s, request)).toThrow();
    s.instruments[0].reports = [];
    s.instruments[0].bars.splice(1, 1);
    const check = inspectHistory(s, request);
    expect(check.gaps).toEqual(expect.arrayContaining([expect.objectContaining({ id: "A" })]));
    expect(() => lockSnapshot(db, s, request)).toThrow();
    const result = lockSnapshot(db, s, { ...request, exclude: ["A"] });
    expect(result.quality).toMatchObject({
      reproducible: true,
      knowledge: "fixture",
      universe: "imported",
      execution: "fixture",
      excluded: ["A"],
    });
    expect(Object.keys(readAsOf(db, result.id, request.t0))).toEqual(["B"]);
    expect(() => lockSnapshot(db, s, { ...request, exclude: ["A", "B"] })).toThrow();
    expect(() => lockSnapshot(db, s, { ...request, exclude: ["A"], requireFundamentals: true })).toThrow();
    Object.assign(s.instruments[1].bars[1], { adjustmentMode: "adjusted" });
    expect(() => lockSnapshot(db, s, { ...request, exclude: ["A"] })).toThrow();
    db.close();
  });
  it("uses dated identities, late close corrections, and effective splits without adjusting the raw ledger", () => {
    const db = database(),
      s = fixture(),
      a = s.instruments[0];
    a.membership.push({
      ...a.membership[0],
      effective: "2024-06-17",
      publicAt: "2024-06-17T08:00:00+08:00",
      symbol: "NEW",
    });
    a.bars.push({ ...a.bars[2], publicAt: "2024-06-15T12:00:00+08:00", revision: "2", close: "12" });
    a.openings[3].actions.push({ type: "split", factor: 2 });
    const { id } = lockSnapshot(db, s, { ...request, t0: "2024-06-17T15:00:00+08:00" });
    expect(readAsOf(db, id, request.t0).A.series.at(-1)?.close).toBe("11");
    expect(readAsOf(db, id, "2024-06-16T12:00:00+08:00").A).toMatchObject({ symbol: "A" });
    expect(readAsOf(db, id, "2024-06-16T12:00:00+08:00").A.series.at(-1)?.close).toBe("12");
    const later = readAsOf(db, id, "2024-06-17T15:00:00+08:00").A;
    expect(later.symbol).toBe("NEW");
    expect(later.series.at(-2)?.close).toBe("12");
    expect(later.series.at(-2)?.signalClose).toBe("6");
    db.close();
  });
  it("keeps absolute weekend T0 and refuses unknown actions and fabricated cache permissions", () => {
    const db = database(),
      s = fixture(),
      t0 = "2024-06-16T12:00:00+08:00";
    const { id, window } = lockSnapshot(db, s, { ...request, t0 });
    expect(window).toEqual({
      start: "2024-06-14",
      nominalEnd: "2024-06-23",
      actualEnd: "2024-06-18",
      dates: ["2024-06-17", "2024-06-18"],
      partial: true,
    });
    expect(() => readAsOf(db, id, "2024-06-16T12:00:00.001+08:00")).toThrow();
    s.instruments[0].openings.splice(2, 1);
    expect(() => lockSnapshot(db, s, request)).toThrow();
    expect(() => lockSnapshot(db, { ...fixture(), kind: "live" as never }, request)).toThrow();
    db.close();
  });
});

it("guards the cached cutoff, replacement, listing and independent data coverage", async () => {
  const db = database(),
    s = fixture();
  const { ledgerSnapshot } = await import("./research-snapshot");
  const { id } = lockSnapshot(db, s, request);
  expect(() => {
    ledgerSnapshot(db, id).request.t0 = "2024-06-19T15:00:00Z";
  }).toThrow();
  expect(() =>
    db.prepare("insert or replace into strategy_research_snapshots values (?, '{}')").run(id),
  ).toThrow();
  s.instruments[0].membership[0].effective = "2024-06-14";
  expect(() => lockSnapshot(db, s, request)).toThrow();
  s.instruments[0].membership[0].effective = "2024-01-02";
  s.instruments[0].openings.splice(2, 1);
  expect(lockSnapshot(db, s, { ...request, exclude: ["A"] }).quality.excluded).toEqual(["A"]);
  const short = fixture();
  short.calendar.coveredThrough = "2024-06-21";
  for (const h of short.instruments) {
    h.bars.splice(4);
    h.openings.splice(4);
  }
  expect(() => lockSnapshot(db, short, { ...request, allowPartial: false })).toThrow();
  expect(lockSnapshot(db, short, request).window).toMatchObject({ actualEnd: "2024-06-17", partial: true });
  db.close();
});

it("rejects a mismatched exchange clock and a quoted open published before the auction", () => {
  const source = fixture();
  source.calendar.timeZone = "Asia/Tokyo";
  expect(() => inspectHistory(source, request)).toThrow(/zone/i);
  source.calendar.timeZone = "Asia/Shanghai";
  source.instruments[0].openings[3].publicAt = "2024-06-17T09:29:59.999+08:00";
  expect(() => inspectHistory(source, request)).toThrow(/opening/i);
});

it("projects only known raw open and high, without synthesizing old missing highs", () => {
  const db = database();
  const data = fixture();
  const bar = data.instruments[0].bars[2];
  bar.low = "9";
  bar.high = "12";
  const snapshot = lockSnapshot(db, data, request);
  const view = readAsOf(db, snapshot.id, request.t0);
  expect(view.A.series.at(-1)).toMatchObject({ date: "2024-06-14", open: "10", high: "12", low: "9", close: "11" });
  expect(view.B.series.at(-1)?.high).toBeUndefined();
  bar.high = "10";
  expect(() => lockSnapshot(db, data, request)).toThrow(/high/);
  db.close();
});
