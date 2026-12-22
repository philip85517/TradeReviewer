import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { initializeSqlite } from "../../../db/sqlite";
import { createBusinessProjectionStore } from "./business-projection-store";
import { createBusinessProjectionReadPort } from "./business-projection-read-port";

function projectOpenTail(sourceOverrides: Record<string, unknown> = {}, executedAt = "2021-02-19T00:30:00.000Z") {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('US:ABC','ABC','ABC','US','CNY')");
  const evidence = JSON.stringify({ source: {
    platform: "tradingview", simulationRunId: "run", sourceTradeId: "open",
    simulationRole: "entry", fileName: "source_2021-02-19.csv",
    timePrecision: "date-only", ...sourceOverrides,
  } });
  db.prepare(`INSERT INTO executions
    (id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      "open-entry", "US:ABC", "acct", "buy", executedAt, "1", "100", "0", "CNY", evidence, "simulation", "run",
    );
  db.exec(`INSERT INTO daily_candles
    (instrument_id,date,adjustment_mode,open,high,low,close,currency)
    VALUES ('US:ABC','2021-02-18','raw','130','130','130','130.00','CNY'),
           ('US:ABC','2021-02-19','raw','140','140','140','140.00','CNY')`);
  const store = createBusinessProjectionStore(db);
  expect(store.publish(store.capturePending())).toBe("published");
  const model = JSON.parse(
    (db.prepare("SELECT model_json FROM library_projection_practices").get() as { model_json: string }).model_json,
  );
  db.close();
  return model;
}

it("values an open tail at its source-timezone trading date and invalidates only that close", async () => {
  const db = new DatabaseSync(":memory:");
  initializeSqlite(db);
  db.exec("INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('US:ABC','ABC','ABC','US','CNY')");
  const source = (id: string, role: string) => JSON.stringify({ source: {
    platform: "tradingview", simulationRunId: "run", sourceTradeId: id,
    simulationRole: role, fileName: "source_2021-02-19.csv",
    timePrecision: "date-only", sourceTimezone: "Asia/Shanghai",
  } });
  const insert = db.prepare(`INSERT INTO executions
    (id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  insert.run("closed-entry", "US:ABC", "acct", "buy", "2021-02-17T16:00:00.000Z", "100", "100", "8", "CNY", source("closed", "entry"), "simulation", "run");
  insert.run("closed-exit", "US:ABC", "acct", "sell", "2021-02-18T16:00:00.000Z", "100", "119", "8", "CNY", source("closed", "exit"), "simulation", "run");
  insert.run("open-entry", "US:ABC", "acct", "buy", "2021-02-18T16:00:00.000Z", "40", "70", "7", "CNY", source("open", "entry"), "simulation", "run");
  db.exec(`INSERT INTO daily_candles
    (instrument_id,date,adjustment_mode,open,high,low,close,currency)
    VALUES ('US:ABC','2021-02-19','raw','140','140','140','140.00','CNY')`);

  const store = createBusinessProjectionStore(db);
  expect(store.publish(store.capturePending())).toBe("published");
  const row = db.prepare("SELECT model_json FROM library_projection_practices").get() as { model_json: string };
  const model = JSON.parse(row.model_json);
  expect(model.endTradingDate).toBe("2021-02-19");
  expect(model.endValuation).toEqual({ state: "known", value: { price: "140", currency: "CNY", barEnd: "2021-02-19" } });
  expect(model.unrealizedGross).toEqual({ state: "known", value: { amount: "2800", currency: "CNY" } });
  expect(model.row.net).toEqual({ state: "known", value: { amount: "4677", currency: "CNY" } });
  expect(model.row.returnRate).toEqual({ state: "known", value: "0.04677" });

  const port = createBusinessProjectionReadPort(db);
  const context = { signal: new AbortController().signal };
  const page = await port.readPracticePage({ from: "", to: "", accountId: "all", market: "all", search: "", sort: "date-asc", pageIndex: 1, pageSize: 6 }, context);
  const detail = await port.readPracticeDetail(page.rows[0]!.key, context);
  expect(detail.endValuation.state).toBe("known");
  expect(detail.financial.unrealizedGross).toEqual({ state: "known", value: { amount: "2800", currency: "CNY" } });

  const before = db.prepare("SELECT version FROM library_projection_versions").get() as { version: number };
  db.prepare("UPDATE daily_candles SET high='141' WHERE instrument_id='US:ABC' AND date='2021-02-19'").run();
  expect(store.status().pendingCount).toBe(0);
  db.prepare("UPDATE daily_candles SET close='141' WHERE instrument_id='US:ABC' AND date='2021-02-19'").run();
  const after = db.prepare("SELECT version,dirty FROM library_projection_versions").get() as { version: number; dirty: number };
  expect(after).toEqual({ version: before.version + 1, dirty: 1 });
  db.close();
});

it("does not value a date-only timestamp without a source calendar", () => {
  const missing = projectOpenTail();
  const explicit = projectOpenTail({ marketCalendarDate: "2021-02-18" });
  const invalid = projectOpenTail({ marketCalendarDate: "2021-02-30" });
  const conflictingFields = projectOpenTail({ tradingDate: "2021-02-18", marketCalendarDate: "2021-02-19" });
  const conflictingTimezone = projectOpenTail({ marketCalendarDate: "2021-02-19", sourceTimezone: "America/New_York" });
  const bareConflict = projectOpenTail({ marketCalendarDate: "2021-02-18" }, "2021-02-19");
  const sourceTextDate = projectOpenTail({ sourceTimestampText: "2021-02-18" });
  const bareDate = projectOpenTail({ timePrecision: "second" }, "2021-02-19");
  const missingEndPrice = {
    state: "unknown",
    reasonCode: "missing-end-price",
    reason: "存在未平仓持仓，缺少期末行情",
  };
  for (const model of [missing, invalid, conflictingFields, conflictingTimezone, bareConflict]) {
    expect(model.endTradingDate).toBe("");
    expect(model.endValuation).toEqual(missingEndPrice);
    expect(model.row.net).toEqual(missingEndPrice);
  }
  expect(explicit.endTradingDate).toBe("2021-02-18");
  expect(explicit.endValuation).toEqual({ state: "known", value: { price: "130", currency: "CNY", barEnd: "2021-02-18" } });
  expect(sourceTextDate.endTradingDate).toBe("2021-02-18");
  expect(sourceTextDate.endValuation).toEqual({ state: "known", value: { price: "130", currency: "CNY", barEnd: "2021-02-18" } });
  expect(bareDate.endTradingDate).toBe("2021-02-19");
  expect(bareDate.endValuation).toEqual({ state: "known", value: { price: "140", currency: "CNY", barEnd: "2021-02-19" } });
});
