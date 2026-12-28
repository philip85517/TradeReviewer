import type { ResearchSource } from "../market/research-history";

export function fixture(): ResearchSource {
  const sessions = ["12", "13", "14", "17", "18"].map((day) => ({
    date: "2024-06-" + day,
    openAt: `2024-06-${day}T09:30:00+08:00`,
    closeAt: `2024-06-${day}T15:00:00+08:00`,
    weekEnd: day === "14",
  }));
  const fetchedAt = "2024-06-20T08:00:00Z";
  const proof = { revision: "1", evidence: "sample", fetchedAt };
  return {
    kind: "fixture",
    source: "manual",
    version: "1",
    authorization: "test-only",
    market: "CN-SH",
    currency: "CNY",
    universe: "historical",
    calendarVersion: "sample-v1",
    calendar: { timeZone: "Asia/Shanghai", sessions, coveredThrough: "2024-06-18" },
    executionVersion: "sample-v1",
    instruments: ["A", "B"].map((id, i) => ({
      id,
      membership: [
        {
          ...proof,
          publicAt: "2024-01-01T00:00:00Z",
          effective: "2024-01-02",
          symbol: id,
          listed: true,
          member: true,
        },
      ],
      reports: [
        { ...proof, period: "2024-03-31", field: "eps", value: "8", publicAt: "2024-06-12T08:00:00+08:00" },
        {
          ...proof,
          period: "2024-03-31",
          field: "eps",
          value: "3",
          revision: "2",
          publicAt: "2024-06-18T08:00:00+08:00",
        },
      ],
      bars: sessions.map(({ date, closeAt }, j) => {
        const close = String((i ? [20, 20.4, 20.8, 20.5, 21] : [9, 10, 11, 11, 10.5])[j]);
        return {
          ...proof,
          tradingDate: date,
          publicAt: closeAt,
          close,
          low: close,
          currency: "CNY",
          adjustmentMode: "raw",
        };
      }),
      openings: sessions.map(({ date, openAt }, j) => ({
        ...proof,
        date,
        publicAt: openAt,
        open: i ? "20" : j === 4 ? "11" : "10",
        status: "trading",
        lot: 100,
        maxVolume: 10000,
        actions: [],
      })),
    })),
  };
}

export const request = { t0: "2024-06-14T15:00:00+08:00", term: "1w", allowPartial: true, warmup: 2 } as const;
