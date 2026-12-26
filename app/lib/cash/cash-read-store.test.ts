import { DatabaseSync } from "node:sqlite";

import { expect, it } from "vitest";

import { readCashExecutions } from "./cash-read-store";

it("reconciles across cash pages without rounding or skipping signed SQLite rowids", () => {
  const db = new DatabaseSync(":memory:");
  const instruments = [{ id: "i", name: "Sample", market: "US", symbol: "X", currency: "USD" }];
  try {
    // Two full pages. Adjacent rowids at the first boundary cannot be
    // distinguished as JS numbers. Source order runs against storage order.
    db.exec(`
      CREATE TABLE executions (
        id TEXT, account TEXT, instrument_id TEXT, side TEXT, executed_at TEXT,
        quantity TEXT, price TEXT, fee TEXT, evidence_json TEXT, trade_nature TEXT, simulation_run_id TEXT
      );
      WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n + 1 FROM seq WHERE n < 511)
      INSERT INTO executions (
        rowid, id, account, instrument_id, side, executed_at, quantity, price, fee,
        evidence_json, trade_nature, simulation_run_id
      )
      SELECT CASE WHEN n = 0 THEN -9223372036854775808 ELSE 9223372036854775296 + n END,
             'e' || n, 'a', 'i', 'buy', '2026-06-17', '100', '10.27', '1.08',
             json_object('source', json_object('platform', 'sample', 'row', n, 'sourceOrder', 511 - n)),
             'live', NULL
      FROM seq;
    `);
    const single = readCashExecutions(db, instruments);
    db.exec("BEGIN");
    const paged = readCashExecutions(db, instruments);
    expect(paged.map((row) => row.id)).toEqual(Array.from({ length: 512 }, (_, n) => `e${511 - n}`));
    expect(paged).toEqual(single);
    expect(db.isTransaction).toBe(true);
  } finally {
    db.close();
  }
});
