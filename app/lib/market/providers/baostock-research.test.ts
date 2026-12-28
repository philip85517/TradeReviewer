import { describe, expect, it, vi } from "vitest";

import type {
  BaoStockHistoryClient,
  BaoStockHistoryResponse,
} from "../baostock-client";
import {
  BaoStockResearchProvider,
  parseBaoStockResearchDaily,
} from "./baostock-research";
import { MarketDataProviderError } from "./errors";

const fields = [
  "date",
  "code",
  "open",
  "high",
  "low",
  "close",
  "preclose",
  "volume",
  "amount",
  "adjustflag",
  "turn",
  "tradestatus",
  "pctChg",
  "isST",
];

function row(
  date: string,
  code = "sh.600000",
  status = "1",
  amount = "123456789.0000",
) {
  return [
    date,
    code,
    "8.1200",
    "8.3000",
    "8.0000",
    "8.2400",
    "8.1000",
    "15000000",
    amount,
    "3",
    "0.120000",
    status,
    "1.728395",
    "0",
  ];
}

function response(
  records: string[][],
  overrides: Partial<BaoStockHistoryResponse> = {},
): BaoStockHistoryResponse {
  return {
    code: "sh.600000",
    fields,
    records,
    pages: 1,
    truncated: false,
    ...overrides,
  };
}

function clientReturning(value: BaoStockHistoryResponse): BaoStockHistoryClient {
  return { queryHistoryKDataPlus: vi.fn(async () => value) };
}

const request = {
  instrumentId: "CN-SH:600000",
  symbol: "600000",
  market: "CN-SH" as const,
  startDate: "2024-06-13",
  endDate: "2024-06-14",
};

describe("BaoStock research daily adapter", () => {
  it("requests unadjusted daily rows and preserves raw amount in yuan and status", async () => {
    const client = clientReturning(response([
      row("2024-06-13"),
      row("2024-06-14", "sh.600000", "0", "0.0000"),
    ]));
    const result = await new BaoStockResearchProvider({ client }).fetchDaily(request);

    expect(client.queryHistoryKDataPlus).toHaveBeenCalledWith({
      code: "sh.600000",
      startDate: "2024-06-13",
      endDate: "2024-06-14",
      frequency: "d",
      adjustflag: "3",
    });
    expect(result.rows).toEqual([
      expect.objectContaining({
        tradingDate: "2024-06-13",
        open: "8.1200",
        amount: "123456789.0000",
        amountUnit: "CNY",
        tradingStatus: "normal",
        source: "baostock",
      }),
      expect.objectContaining({
        tradingDate: "2024-06-14",
        amount: "0.0000",
        tradingStatus: "suspended",
      }),
    ]);
    expect(result.missingDates).toEqual([]);
    expect(result.publicAt).toBeUndefined();
  });

  it("rejects identity, date boundaries, missing required fields and invalid status/amount", () => {
    expect(() => parseBaoStockResearchDaily(
      response([row("2024-06-13", "sz.600000")]),
      "sh.600000",
      "2024-06-13",
      "2024-06-14",
    )).toThrow(/标的不匹配/);
    expect(() => parseBaoStockResearchDaily(
      response([row("2024-06-15")]),
      "sh.600000",
      "2024-06-13",
      "2024-06-14",
    )).toThrow(/请求区间/);
    expect(() => parseBaoStockResearchDaily(
      response([row("2024-06-13", "sh.600000", "2")]),
      "sh.600000",
      "2024-06-13",
      "2024-06-14",
    )).toThrow(/交易状态/);
    expect(() => parseBaoStockResearchDaily(
      response([row("2024-06-13", "sh.600000", "1", "-1")]),
      "sh.600000",
      "2024-06-13",
      "2024-06-14",
    )).toThrow(/成交金额/);
    expect(() => parseBaoStockResearchDaily(
      response([row("2024-06-13")], { fields: fields.filter((field) => field !== "amount") }),
      "sh.600000",
      "2024-06-13",
      "2024-06-14",
    )).toThrow(/缺少必要字段/);
  });

  it("does not turn empty or truncated history into a complete result", async () => {
    await expect(
      new BaoStockResearchProvider({ client: clientReturning(response([])) }).fetchDaily(request),
    ).rejects.toEqual(expect.objectContaining<Partial<MarketDataProviderError>>({ code: "no-data" }));
    await expect(
      new BaoStockResearchProvider({ client: clientReturning(response([row("2024-06-13")], { truncated: true })) }).fetchDaily(request),
    ).rejects.toEqual(expect.objectContaining<Partial<MarketDataProviderError>>({ code: "provider-history-limit" }));
  });
});
