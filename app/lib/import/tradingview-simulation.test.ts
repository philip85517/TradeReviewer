import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  detectTradingViewSimulationCsv,
  parseTradingViewSimulationCsv,
} from "./tradingview-simulation";
import { initializeSqlite } from "../../../db/sqlite";
import { SqliteStore } from "../storage/sqlite-store";
import { createBusinessProjectionStore } from "../library-read-model/business-projection-store";
import { createBusinessProjectionReadPort } from "../library-read-model/business-projection-read-port";
import {
  TRADINGVIEW_CANONICAL_ACCOUNT_ID,
  TRADINGVIEW_CANONICAL_ACCOUNT_LABEL,
} from "../trades/tradingview-account-identity";

const HEADERS = [
  "交易编号",
  "类型",
  "日期和时间",
  "信号",
  "价格 CNY",
  "大小（数量）",
  "大小（价值）",
  "净损益 CNY",
  "回报 %",
  "手续费 CNY",
  "有利波动 CNY",
  "有利波动 %",
  "不利波动 CNY",
  "不利波动 %",
  "累计损益 CNY",
  "累计损益 %",
  "持续时间（K线）",
];

function csv(rows: string[][], options: { bom?: boolean; crlf?: boolean } = {}) {
  const body = [HEADERS, ...rows]
    .map((row) =>
      row
        .map((value) =>
          value.includes(",") || value.includes('"')
            ? `"${value.replaceAll('"', '""')}"`
            : value,
        )
        .join(","),
    )
    .join(options.crlf ? "\r\n" : "\n");
  return `${options.bom ? "\uFEFF" : ""}${body}`;
}

const sampleRows = [
  [
    "1", "多头出场", "2021-03-31", "Bracket Stop Loss", "8.75", "10000", "95500",
    "-8000", "-8.38", "0", "6300", "6.60", "-8000", "-8.38", "-8000", "-0.80", "28",
  ],
  [
    "1", "多头进场", "2021-02-19", "Buy market order", "9.55", "10000", "95500",
    "-8000", "-8.38", "0", "6300", "6.60", "-8000", "-8.38", "-8000", "-0.80", "28",
  ],
  [
    "2", "空头出场", "2021-04-28", "Close position (partial)", "8.22", "7000", "59920",
    "2380", "3.97", "0", "3500", "5.84", "-1400", "-2.34", "-5620", "-0.56", "14",
  ],
  [
    "2", "空头进场", "2021-04-08", "Sell market order", "8.56", "7000", "59920",
    "2380", "3.97", "0", "3500", "5.84", "-1400", "-2.34", "-5620", "-0.56", "14",
  ],
];

describe("TradingView simulation CSV", () => {
  it("detects the supported Chinese export headers", () => {
    const input = new TextEncoder().encode(csv(sampleRows));

    expect(detectTradingViewSimulationCsv(input)).toEqual({
      matched: true,
      confidence: 1,
    });
  });

  it("accepts exports without a fee column and defaults fees to zero", () => {
    const input = new TextEncoder().encode(csv(sampleRows).replace("手续费 CNY", "手续费"));
    expect(detectTradingViewSimulationCsv(input)).toMatchObject({
      matched: true,
      confidence: 1,
    });
    expect(parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "missing-fee-header",
    })).toMatchObject({ blocked: false, records: expect.arrayContaining([expect.objectContaining({ fee: "0" })]) });
  });

  it("normalizes paired long and short rows without using the filename date", () => {
    const input = new TextEncoder().encode(csv(sampleRows, { bom: true, crlf: true }));
    const result = parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "fingerprint",
    });

    expect(result).toMatchObject({
      broker: "tradingview",
      blocked: false,
      tradeNature: "simulation",
      simulationRunId: expect.stringContaining("tradingview:"),
    });
    expect(result.records).toHaveLength(4);
    expect(result.records.map(({ side }) => side)).toEqual([
      "buy",
      "sell",
      "sell",
      "buy",
    ]);
    expect(result.records[0]).toMatchObject({
      executedAt: "2021-02-18T16:00:00.000Z",
      quantity: "10000",
      price: "9.55",
      fee: "0",
      instrument: {
        id: "CN-SH:600330",
        symbol: "600330",
        market: "CN-SH",
        currency: "CNY",
      },
      source: {
        inputKind: "tradingview",
        timePrecision: "date-only",
        sourceTimezone: "Asia/Shanghai",
        sourceTradeId: "1",
        simulationRole: "entry",
        row: 3,
      },
    });
    expect(result.records[1].source.sourceReport).toMatchObject({
      netPnl: "-8000",
      returnPercent: "-8.38",
      durationBars: 28,
    });
    expect(result.records[1].executedAt).toBe("2021-03-30T16:00:00.000Z");
    expect(result.records[2].side).toBe("sell");
    expect(result.records[3].side).toBe("buy");
  });

  it("uses one canonical account while retaining the source run and stable IDs", () => {
    const input = new TextEncoder().encode(csv(sampleRows));
    const result = parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "fingerprint",
    });
    const repeated = parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "fingerprint",
    });

    expect(new Set(result.records.map(record => record.accountId))).toEqual(
      new Set([TRADINGVIEW_CANONICAL_ACCOUNT_ID]),
    );
    expect(new Set(result.records.map(record => record.accountLabel))).toEqual(
      new Set([TRADINGVIEW_CANONICAL_ACCOUNT_LABEL]),
    );
    expect(new Set(result.records.map(record => record.source.simulationRunId))).toEqual(
      new Set(["tradingview:fingerprint:CN-SH:600330"]),
    );
    expect(result.records).toEqual(repeated.records);
    expect(result.records.map(record => record.id)).toEqual([
      "tradingview:fingerprint:CN-SH:600330:1:3",
      "tradingview:fingerprint:CN-SH:600330:1:2",
      "tradingview:fingerprint:CN-SH:600330:2:5",
      "tradingview:fingerprint:CN-SH:600330:2:4",
    ]);
  });

  it("reports incomplete source trade groups with their row locations", () => {
    const input = new TextEncoder().encode(csv([
      [
        "9", "多头进场", "2023-02-07", "Buy market order", "13.81", "5000", "69050",
        "-7250", "-10.50", "0", "1600", "2.32", "-7350", "-10.64", "16530", "1.65", "8",
      ],
    ]));

    const result = parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "fingerprint",
    });

    expect(result).toMatchObject({ blocked: false, records: [expect.objectContaining({ side: 'buy', quantity: '5000' })] });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "incomplete-tradingview-trade",
        message: expect.stringContaining("交易编号 9"),
        row: 2,
      }),
    ]);
  });

  it("blocks a mixed instrument file with row diagnostics and zero records", () => {
    const source = csv(sampleRows)
      .replace("交易编号,", "交易编号,交易品种,")
      .split("\n")
      .map((line, index) => index === 0 ? line : line.replace(/^([^,]*),/, "$1,600330,"))
      .join("\n")
      .replace("2,600330,空头出场", "2,600001,空头出场");
    const result = parseTradingViewSimulationCsv(new TextEncoder().encode(source), {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "mixed-symbol",
    });
    expect(result).toMatchObject({ blocked: true, records: [] });
    expect(result.diagnostics).toEqual([expect.objectContaining({
      code: "mixed-tradingview-instrument",
      row: 4,
    })]);
  });

  it("blocks malformed rows instead of partially writing the batch", () => {
    const result = parseTradingViewSimulationCsv(new TextEncoder().encode(csv([
      ...sampleRows,
      ["bad", "多头进场", "not-a-date", "Buy market order", "8", "1", "8", "0", "0", "0", "0", "0", "0", "0", "0", "0", "1"],
    ])), {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "malformed-row",
    });
    expect(result).toMatchObject({ blocked: true, records: [] });
    expect(result.diagnostics).toEqual([expect.objectContaining({
      code: "invalid-tradingview-row",
      row: 6,
    })]);
  });

  it("carries two closed pairs and an open tail through SqliteStore and the projection detail", async () => {
    const input = new TextEncoder().encode(csv([
      [
        "1", "多头进场", "2021-02-19", "Buy market order", "10", "2", "20",
        "10", "50", "1", "0", "0", "0", "0", "10", "50", "2",
      ],
      [
        "1", "多头出场", "2021-03-01", "Close position", "15", "2", "30",
        "10", "50", "1", "0", "0", "0", "0", "10", "50", "2",
      ],
      [
        "2", "空头进场", "2021-04-08", "Sell market order", "20", "3", "60",
        "6", "10", "2", "0", "0", "0", "0", "6", "10", "3",
      ],
      [
        "2", "空头出场", "2021-04-28", "Close position", "18", "3", "54",
        "6", "10", "2", "0", "0", "0", "0", "6", "10", "3",
      ],
      [
        "3", "多头进场", "2021-05-06", "Buy market order", "12", "4", "48",
        "0", "0", "3", "0", "0", "0", "0", "0", "0", "1",
      ],
    ]));
    const parsed = parseTradingViewSimulationCsv(input, {
      fileName: "回放交易_SSE_600330_2026-09-03.csv",
      sourceFileId: "two-pairs-tail",
    });
    expect(parsed).toMatchObject({ blocked: false, tradeNature: "simulation" });
    expect(parsed.diagnostics).toEqual([
      expect.objectContaining({ code: "incomplete-tradingview-trade", instrumentSymbol: "3" }),
    ]);
    expect(parsed.exclusions).toEqual([]);
    expect(parsed.records).toHaveLength(5);
    // TradingView reports one pair fee on each side. The importer stores it
    // once on the closing fill, while an unmatched entry keeps its own fee.
    expect(parsed.records.map((record) => record.fee)).toEqual(["0", "1", "0", "2", "3"]);

    const directory = mkdtempSync(join(process.cwd(), ".data/tradingview-csv-"));
    const db = new DatabaseSync(join(directory, "test.sqlite"));
    try {
      initializeSqlite(db);
      const store = new SqliteStore(db);
      expect(store.mergeExecutions(parsed.records)).toMatchObject({ inserted: 5, duplicate: 0, conflict: 0 });
      expect(store.getExecutions()).toHaveLength(5);

      const projection = createBusinessProjectionStore(db);
      expect(projection.publish(projection.capturePending())).toBe("published");
      const port = createBusinessProjectionReadPort(db);
      const context = { signal: new AbortController().signal };
      const page = await port.readPracticePage({
        from: "", to: "", accountId: "all", market: "all", search: "",
        sort: "date-asc", pageIndex: 1, pageSize: 6,
      }, context);
      expect(page.totalCount).toBe(1);
      const detail = await port.readPracticeDetail(page.rows[0]!.key, context);
      expect(detail.pairs).toMatchObject({
        totalCount: 2,
        completeness: { state: "known", value: "partial" },
      });
      expect(detail.pairs.rows.map((pair) => pair.net)).toEqual([
        { state: "known", value: { amount: "9", currency: "CNY" } },
        { state: "known", value: { amount: "4", currency: "CNY" } },
      ]);
      expect(detail.practice.openQuantity).toEqual({ state: "known", value: "4" });
      expect(detail.financial.realizedGross).toEqual({ state: "known", value: { amount: "16", currency: "CNY" } });
      expect(detail.financial.closedNet).toEqual({ state: "known", value: { amount: "13", currency: "CNY" } });
      expect(detail.financial.closedFees).toEqual({ state: "known", value: { amount: "3", currency: "CNY" } });
      expect(detail.financial.retainedOpenFees).toEqual({ state: "known", value: { amount: "3", currency: "CNY" } });
      expect(detail.financial.totalFees).toEqual({ state: "known", value: { amount: "6", currency: "CNY" } });
      // 07 closed the position-state ambiguity: without an end price the
      // financial result is unknown for the missing-end-price reason.
      expect(detail.financial.practiceNet).toMatchObject({ state: "unknown", reasonCode: "missing-end-price" });
      expect(detail.financial.unrealizedGross).toMatchObject({ state: "unknown", reasonCode: "missing-end-price" });
      expect(detail.capital.value).toEqual({ state: "known", value: { amount: "100000", currency: "CNY" } });
      expect(detail.actions.find((action) => action.id === "save-capital")).toMatchObject({ available: true, reason: "", reasonCode: "" });
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
