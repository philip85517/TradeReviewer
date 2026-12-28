import "server-only";
import type { ResearchSource } from "../market/research-history";
import { sampleCalendar as calendar } from "../contracts/strategy-window";

const proof = { revision: "1", evidence: "synthetic-weekdays-v1", fetchedAt: "2025-07-01T00:00:00Z" };
// This source can only exercise the two-day sample methods, never real EMA20.
export const experimentSample: ResearchSource = {
  kind: "fixture",
  source: "synthetic-weekdays",
  version: "2",
  authorization: "test-only",
  market: "CN-SH",
  currency: "CNY",
  universe: "historical",
  calendarVersion: "weekdays-v1",
  calendar,
  executionVersion: "sample-v1",
  instruments: ["A", "B"].map((id, i) => ({
    id,
    membership: [
      {
        ...proof,
        publicAt: "2023-11-01T00:00:00Z",
        effective: "2023-11-02",
        symbol: id,
        listed: true,
        member: true,
      },
    ],
    reports: [],
    bars: calendar.sessions.map(({ date, closeAt }, index) => {
      const close = (i ? [20, 21, 20, 19, 18] : [11, 10, 10, 10, 10])[index % 5];
      return {
        ...proof,
        tradingDate: date,
        publicAt: closeAt,
        close: String(close),
        high: String(Math.max(i ? 20 : 10, close) + 1),
        low: String(close - 1),
        currency: "CNY",
        adjustmentMode: "raw",
      };
    }),
    openings: calendar.sessions.map(({ date, openAt }) => ({
      ...proof,
      date,
      publicAt: openAt,
      open: i ? "20" : "10",
      status: "trading",
      lot: 100,
      maxVolume: 10000,
      actions: [],
    })),
  })),
};

// C is a known member but has no daily quotes. Never invent a price for it.
export const experimentGapSample: ResearchSource = {
  ...experimentSample,
  source: "synthetic-weekdays-gaps",
  instruments: [
    ...experimentSample.instruments,
    {
      id: "C",
      membership: experimentSample.instruments[0].membership.map((entry) => ({ ...entry, symbol: "C" })),
      reports: [],
      bars: [],
      openings: [],
    },
  ],
};
