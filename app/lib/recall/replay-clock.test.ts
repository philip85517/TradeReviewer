import { describe, expect, it } from "vitest";
import { formatLastVisibleCandle, formatTimestampInZone } from "./replay-clock";

describe("recall replay clock labels", () => {
  it("keeps the market close and replay instant distinct across zones", () => {
    const replay = "2015-04-15T15:54:08.000Z";
    expect(formatTimestampInZone(replay, "Asia/Shanghai")).toContain("2015-04-15 23:54:08");
    expect(formatTimestampInZone(replay, "America/New_York")).toContain("2015-04-15 11:54:08");
  });

  it("formats the last visible candle from its knowledge cutoff", () => {
    const snapshot = {
      candles: [{
        time: "2015-04-14T00:00:00.000Z",
        knowledgeAt: "2015-04-14T20:00:00.000Z",
        open: 1, high: 1, low: 1, close: 1, volume: 1,
      }],
    };
    expect(formatLastVisibleCandle(snapshot, "US")).toContain("2015-04-14 16:00:00");
    expect(formatLastVisibleCandle(snapshot, "US")).toContain("America/New_York");
  });
});
