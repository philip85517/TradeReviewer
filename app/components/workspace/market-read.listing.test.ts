import { describe, expect, it, vi } from "vitest";
import { emptyMarketState, marketRanges } from "./market-read";
import { resolveEpisodeTimeframeAvailability } from "./episode-timeline";
import type { TradeEpisode } from "../../lib/trades/types";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";

describe("marketRanges verified listing bounds", () => {
  it("starts HK:2698 at its regular-market listing session", () => {
    const summary = {
      instrument: {
        id: "HK:2698",
        symbol: "2698",
        name: "乐舒适",
        market: "HK",
        currency: "HKD",
      },
      executions: [],
      tradeCount: 1,
      firstTradeAt: "2025-11-01T02:00:00.000Z",
      lastTradeAt: "2025-11-12T02:00:00.000Z",
    } satisfies InstrumentTradeSummary;
    const ranges = marketRanges(summary);
    expect(ranges.daily.startDate).toBe("2025-11-10");
    expect(ranges.intraday.startTime).toBe("2025-11-10T01:30:00.000Z");
  });
});

it("explains the verified prelisting period without reclassifying an unknown issuer", () => {
  const episode = {
    id: "prelisting", accountId: "a", accountLabel: "a",
    instrument: { id: "HK:1021", symbol: "1021", name: "华沿机器人", market: "HK", currency: "HKD" },
    direction: "long", status: "closed", startedAt: "2026-03-26T08:21:37.000Z",
    endedAt: "2026-03-27T10:50:00.000Z", openingQuantity: "10", remainingQuantity: "0", executions: [],
  } satisfies TradeEpisode;
  const state = emptyMarketState();
  const availability = resolveEpisodeTimeframeAvailability(state, episode);
  expect(availability["1h"]).toEqual({ enabled: false, reason: "该回合早于上市，无正盘分时行情" });
  expect(availability["15m"]).toEqual(availability["4h"]);
  const other = { ...episode, instrument: { ...episode.instrument, name: "未核实" } };
  expect(resolveEpisodeTimeframeAvailability(state, other)["1h"].reason).toBe("尚未获取该周期行情");
});

it("does not let an unverified CN-SZ session close crash episode availability", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2025-11-04T04:00:00.000Z"));
  try {
    const episode = {
      id: "unverified-close", accountId: "a", accountLabel: "a",
      instrument: { id: "CN-SZ:000001", symbol: "000001", name: "平安银行", market: "CN-SZ", currency: "CNY" },
      direction: "long", status: "open", startedAt: "2025-11-04T04:00:00.000Z",
      openingQuantity: "10", remainingQuantity: "10", executions: [],
    } satisfies TradeEpisode;

    const availability = resolveEpisodeTimeframeAvailability(emptyMarketState(), episode);
    const reason = availability["1h"].reason;
    expect(reason).toContain("交易日历无法确认该回合的可用周期");
    expect(reason).toContain("无法确认 2025-11-04 是否已收盘");
    for (const timeframe of ["15m", "1h", "4h", "1D", "1W"] as const) {
      expect(availability[timeframe]).toEqual({ enabled: false, reason });
    }
  } finally {
    vi.useRealTimers();
  }
});
