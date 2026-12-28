import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { openSqliteDatabase } from "../../../db/sqlite";
import { advanceRun, createRun, createStrategy, deleteStrategy, getRunProjection, listRuns, listStrategies, setRunView } from "./strategy-service";
import { DEMO_RULES } from "./strategy-sample";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function database() {
  const directory = mkdtempSync(join(tmpdir(), "trade-review-strategy-"));
  directories.push(directory);
  return openSqliteDatabase(join(directory, "strategy.sqlite"));
}

function makeStrategy(db: ReturnType<typeof database>) {
  return createStrategy(db, { name: "日涨幅轮动", market: "CN", currency: "CNY", kind: "daily-relative-strength-demo", rules: DEMO_RULES });
}

function countReadStatements(db: ReturnType<typeof database>) {
  let count = 0;
  const counted = new Proxy(db, {
    get(target, property, receiver) {
      if (property !== "prepare") return Reflect.get(target, property, receiver);
      return (sql: string) => {
        const statement = target.prepare(sql);
        return new Proxy(statement, {
          get(statementTarget, statementProperty, statementReceiver) {
            const value = Reflect.get(statementTarget, statementProperty, statementReceiver);
            if (!["all", "get", "run"].includes(String(statementProperty)) || typeof value !== "function") return value;
            return (...args: unknown[]) => {
              count += 1;
              return value.apply(statementTarget, args);
            };
          },
        });
      };
    },
  }) as ReturnType<typeof database>;
  return { db: counted, count: () => count };
}

describe("strategy run persistence", () => {
  it("uses the server fixture, computes 6/14->6/17, and orders sells before buys", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    expect(initial.viewDate).toBe("2024-06-14");
    expect(initial.latestDate).toBe("2024-06-14");
    expect(initial.bars.every(bar => bar.date <= initial.viewDate)).toBe(true);
    expect(initial.checkpoints.map(item => item.date)).toEqual(["2024-06-14"]);
    expect(() => createRun(db, strategy.id, { bars: initial.bars })).toThrow("fixed");
    expect(() => createRun(db, strategy.id, { startDate: "2024-06-15" })).toThrow("fixed");
    expect(() => createRun(db, strategy.id, { execution: { initialCapital: "90000" } })).toThrow("fixed");

    const first = advanceRun(db, initial.id, { expectedRevision: 0, idempotencyKey: "advance-1" });
    expect(first.viewDate).toBe("2024-06-17");
    expect(first.checkpoint).toMatchObject({ date: "2024-06-17", cash: "99000.00", marketValue: "1100.00", netAsset: "100100.00", cumulativeReturn: "0.00100000", maxDrawdown: "0.00000000" });
    expect(first.decisions.at(-1)?.selectedInstrumentId).toBe("CN:DEMO-A");
    expect(advanceRun(db, initial.id, { expectedRevision: 0, idempotencyKey: "advance-1" }).revision).toBe(first.revision);

    const second = advanceRun(db, initial.id, { expectedRevision: first.revision, idempotencyKey: "advance-2" });
    expect(second.decisions.at(-1)?.date).toBe("2024-06-18");
    expect(second.decisions.at(-1)?.selectedInstrumentId).toBeUndefined();
    expect(second.decisions.at(-1)?.reason).toContain("转为空仓");
    expect(db.prepare("SELECT side FROM strategy_orders WHERE run_id=? AND date=? ORDER BY rowid").all(initial.id, "2024-06-18")).toEqual([{ side: "sell" }]);
    const third = advanceRun(db, initial.id, { expectedRevision: second.revision, idempotencyKey: "advance-3" });
    const fourth = advanceRun(db, initial.id, { expectedRevision: third.revision, idempotencyKey: "advance-4" });
    expect(fourth.decisions.at(-1)?.date).toBe("2024-06-20");
    expect(fourth.decisions.at(-1)?.reason).toContain("转为空仓");
  });

  it("rejects a replay with the same idempotency key and a different expected revision", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});

    const first = advanceRun(db, initial.id, { expectedRevision: 0, idempotencyKey: "same-key" });
    expect(first.revision).toBe(1);
    expect(() => advanceRun(db, initial.id, { expectedRevision: 1, idempotencyKey: "same-key" }))
      .toThrow("different expected revision");
    expect(advanceRun(db, initial.id, { idempotencyKey: "same-key" }).revision).toBe(first.revision);
  });

  it("rolls back fills and the whole daily step when a checkpoint trigger fails, then retries cleanly", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    db.exec(`
      CREATE TEMP TRIGGER test_fail_after_strategy_fill
      BEFORE INSERT ON strategy_checkpoints
      WHEN EXISTS (SELECT 1 FROM strategy_fills WHERE run_id = NEW.run_id AND date = NEW.date)
      BEGIN
        SELECT RAISE(ABORT, 'injected fill failure');
      END;
    `);

    expect(() => advanceRun(db, initial.id, { expectedRevision: 0, idempotencyKey: "retry-after-fill-failure" }))
      .toThrow("injected fill failure");
    expect(db.prepare("SELECT status,view_date,last_complete_date,revision,last_idempotency_key FROM strategy_runs WHERE id=?").get(initial.id))
      .toEqual({ status: "running", view_date: "2024-06-14", last_complete_date: "2024-06-14", revision: 0, last_idempotency_key: null });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_decisions WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_orders WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_fills WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_holdings WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_checkpoints WHERE run_id=?").get(initial.id)).toEqual({ count: 1 });

    db.exec("DROP TRIGGER test_fail_after_strategy_fill");
    const retried = advanceRun(db, initial.id, { expectedRevision: 0, idempotencyKey: "retry-after-fill-failure" });
    expect(retried.viewDate).toBe("2024-06-17");
    expect(db.prepare("SELECT count(*) AS count FROM strategy_fills WHERE run_id=?").get(initial.id)).toEqual({ count: 1 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_checkpoints WHERE run_id=?").get(initial.id)).toEqual({ count: 2 });
  });

  it("persists a historical view and blocks advancing until latest is restored", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    const latest = advanceRun(db, initial.id, { idempotencyKey: "advance-1" });
    const historical = setRunView(db, initial.id, { viewDate: "2024-06-14" });
    expect(historical.viewDate).toBe("2024-06-14");
    expect(historical.latestDate).toBe("2024-06-17");
    expect(historical.bars.every(bar => bar.date <= "2024-06-14")).toBe(true);
    expect(historical.checkpoints.map(item => item.date)).toEqual(["2024-06-14"]);
    expect(() => setRunView(db, initial.id, { viewDate: "2024-06-15" })).toThrow("trading day");
    expect(() => advanceRun(db, initial.id)).toThrow("latest completed day");
    setRunView(db, initial.id, { viewDate: latest.viewDate });
    expect(getRunProjection(db, initial.id).viewDate).toBe("2024-06-17");
  });

  it("does not let future bars enter an earlier signal or projection", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    db.prepare("INSERT INTO strategy_market_bars(run_id,date,instrument_id,currency,open,high,low,close,source_json) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(initial.id, "2024-06-18", "CN:FUTURE-ONLY", "CNY", "1", "1", "1", "999", JSON.stringify(initial.source));

    const first = advanceRun(db, initial.id, { idempotencyKey: "future-isolation-1" });
    expect(first.decisions.at(-1)?.selectedInstrumentId).toBe("CN:DEMO-A");
    expect(first.bars.every(bar => bar.date <= "2024-06-17")).toBe(true);
    expect(first.bars.some(bar => bar.instrumentId === "CN:FUTURE-ONLY")).toBe(false);
  });

  it("keeps an earlier checkpoint stable when later prices change", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    const first = advanceRun(db, initial.id, { idempotencyKey: "price-isolation-1" });
    const before = getRunProjection(db, initial.id, "2024-06-17");
    db.prepare("UPDATE strategy_market_bars SET open=?,close=? WHERE run_id=? AND date=? AND instrument_id=?")
      .run("999", "999", initial.id, "2024-06-18", "CN:DEMO-B");
    const after = getRunProjection(db, initial.id, "2024-06-17");
    expect(after.checkpoint).toEqual(before.checkpoint);
    expect(after.decisions).toEqual(before.decisions);
    expect(first.decisions.at(-1)?.orders.at(0)?.price).toBe("10.00");
  });

  it("rejects incomplete signal history without writing a partial advance", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const initial = createRun(db, strategy.id, {});
    db.prepare("DELETE FROM strategy_market_bars WHERE run_id=? AND instrument_id=? AND date IN (?,?)")
      .run(initial.id, "CN:DEMO-B", "2024-06-13", "2024-06-14");

    expect(() => advanceRun(db, initial.id, { idempotencyKey: "incomplete-signal-1" })).toThrow("Incomplete signal history");
    expect(db.prepare("SELECT status,view_date,last_complete_date,revision,last_idempotency_key FROM strategy_runs WHERE id=?").get(initial.id))
      .toEqual({ status: "running", view_date: "2024-06-14", last_complete_date: "2024-06-14", revision: 0, last_idempotency_key: null });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_decisions WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
    expect(db.prepare("SELECT count(*) AS count FROM strategy_orders WHERE run_id=?").get(initial.id)).toEqual({ count: 0 });
  });

  it("soft deletes definitions while retaining historical runs", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const run = createRun(db, strategy.id, {});
    deleteStrategy(db, strategy.id);
    expect(listStrategies(db)).toEqual([]);
    expect(() => createRun(db, strategy.id, {})).toThrow("Strategy not found");
    expect(listRuns(db, strategy.id)).toHaveLength(1);
    expect(getRunProjection(db, run.id).id).toBe(run.id);
  });

  it("loads a projection with a fixed number of read statements as days grow", () => {
    const db = database();
    const strategy = makeStrategy(db);
    const run = createRun(db, strategy.id, {});
    let expected = run;
    for (let index = 1; index <= 4; index += 1) {
      expected = advanceRun(db, run.id, { idempotencyKey: `projection-read-${index}` });
    }

    const counted = countReadStatements(db);
    const actual = getRunProjection(counted.db, run.id);
    expect(actual).toEqual(expected);
    // run row, completed-date guard, bars, checkpoints+holdings, decisions+orders
    expect(counted.count()).toBe(7);
  });
});
