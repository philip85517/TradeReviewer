import { describe, expect, it } from "vitest";

import type { TradeEpisode } from "../trades/types";
import {
  buildIntradaySyncRanges,
  mergeIntradayTimeRanges,
} from "./intraday-sync-ranges";

function episode(
  id: string,
  startedAt: string,
  endedAt: string,
): TradeEpisode {
  return {
    id,
    accountId: "account-1",
    accountLabel: "账户",
    instrument: {
      id: "HK:1810",
      symbol: "1810",
      name: "小米集团-W",
      market: "HK",
      currency: "HKD",
    },
    direction: "long",
    status: "closed",
    startedAt,
    endedAt,
    openingQuantity: "100",
    remainingQuantity: "0",
    executions: [],
  };
}

describe("intraday sync ranges", () => {
  it("creates a range for every trade episode", () => {
    const ranges = buildIntradaySyncRanges([
      episode(
        "episode-1",
        "2019-03-12T01:40:44.000Z",
        "2019-03-20T01:40:44.000Z",
      ),
      episode(
        "episode-2",
        "2025-12-22T01:53:39.000Z",
        "2025-12-29T01:53:39.000Z",
      ),
    ], "HK");

    expect(ranges).toHaveLength(2);
    expect(ranges[0]?.startTime).toContain("2019-");
    expect(ranges[1]?.startTime).toContain("2025-");
    expect(ranges[0]?.endTime).toContain("2019-");
    expect(ranges[1]?.endTime).toContain("2025-");
  });

  it("merges overlapping ranges without extending unrelated gaps", () => {
    expect(
      mergeIntradayTimeRanges([
        {
          startTime: "2025-01-01T00:00:00.000Z",
          endTime: "2025-01-03T23:59:59.999Z",
        },
        {
          startTime: "2025-01-03T12:00:00.000Z",
          endTime: "2025-01-05T23:59:59.999Z",
        },
        {
          startTime: "2025-02-01T00:00:00.000Z",
          endTime: "2025-02-02T23:59:59.999Z",
        },
      ]),
    ).toEqual([
      {
        startTime: "2025-01-01T00:00:00.000Z",
        endTime: "2025-01-05T23:59:59.999Z",
      },
      {
        startTime: "2025-02-01T00:00:00.000Z",
        endTime: "2025-02-02T23:59:59.999Z",
      },
    ]);
  });

  it("clips verified Hong Kong listing context at regular-market open", () => {
    const item = episode("episode-2677", "2026-02-06T00:10:00.000Z", "2026-02-09T02:00:00.000Z");
    item.instrument = { id: "HK:2677", symbol: "2677", name: "卓正医疗", market: "HK", currency: "HKD" };
    expect(buildIntradaySyncRanges([item], "HK")[0]).toEqual({
      startTime: "2026-02-06T01:30:00.000Z",
      endTime: "2026-02-09T02:59:59.999Z",
    });
  });

  it("drops a verified MF episode wholly before its regular listing", () => {
    const item = episode("episode-mf-prelisting", "2021-06-20T14:00:00.000Z", "2021-06-24T14:00:00.000Z");
    item.instrument = {
      id: "US:MF",
      symbol: "MF",
      name: "MindForge Inc. - Class A Ordinary Shares",
      market: "US",
      currency: "USD",
    };
    expect(buildIntradaySyncRanges([item], "US")).toEqual([]);
  });

  it("clips a mixed MF episode without widening its historical window", () => {
    const item = episode("episode-mf-mixed", "2021-06-20T14:00:00.000Z", "2021-06-30T14:00:00.000Z");
    item.instrument = {
      id: "US:MF",
      symbol: "MF",
      name: "MindForge Inc. - Class A Ordinary Shares",
      market: "US",
      currency: "USD",
    };
    expect(buildIntradaySyncRanges([item], "US")).toEqual([{
      startTime: "2021-06-25T13:30:00.000Z",
      endTime: "2021-06-30T14:59:59.999Z",
    }]);
  });
});
