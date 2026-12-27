import { summarizePersistedMarketDataJobs } from "./refresh-summary";
import { describe, expect, it } from "vitest";

import type { MarketDataJob } from "../storage/market-data-jobs";
import { checkMarketDataRetryJob, retryMarketData } from "./retry-market-data";

function job(overrides: Partial<MarketDataJob> = {}): MarketDataJob {
  return {
    instrumentId: "US:TEST",
    symbol: "TEST",
    market: "US",
    requestedAt: "2026-09-21T00:00:00.000Z",
    status: "partial",
    intervals: [
      { interval: "1D", status: "complete" },
      { interval: "1h", status: "complete" },
    ],
    ...overrides,
  };
}

describe("retry-market-data", () => {
  it("does not accept a missing job as a completed retry", () => {
    expect(checkMarketDataRetryJob(undefined, "holdings")).toMatchObject({ status: "unfinished" });
  });

  it("uses the daily terminal result for holdings and ignores an unrelated 1h failure", async () => {
    const mixed = job({
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "source-unavailable", message: "小时线源暂不可用" },
      ],
    });

    await expect(retryMarketData({
      dimension: "holdings",
      instrumentIds: ["US:TEST"],
      start: () => true,
      jobFor: () => mixed,
    })).resolves.toBeUndefined();
    await expect(retryMarketData({
      dimension: "historical",
      instrumentIds: ["US:TEST"],
      start: () => true,
      jobFor: () => mixed,
    })).rejects.toThrow("小时线源暂不可用");
  });

  it("rejects a daily partial interval when it carries an explicit refresh error", async () => {
    const dailyPartialFailure = job({
      intervals: [
        {
          interval: "1D",
          status: "partial",
          error: { code: "source-unavailable", message: "日线源暂不可用" },
        },
        { interval: "1h", status: "not-requested" },
      ],
    });

    expect(checkMarketDataRetryJob(dailyPartialFailure, "holdings")).toEqual({
      status: "failed",
      message: "日线源暂不可用",
    });
    await expect(retryMarketData({
      dimension: "holdings",
      instrumentIds: ["US:TEST"],
      start: () => true,
      jobFor: () => dailyPartialFailure,
    })).rejects.toThrow("日线源暂不可用");
  });

  it("does not ignore a job-level storage failure when daily data is complete", async () => {
    const persistedFailure = job({
      status: "storage-error",
      message: "行情状态写入失败",
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "source-unavailable" },
      ],
    });

    await expect(retryMarketData({
      dimension: "holdings",
      instrumentIds: ["US:TEST"],
      start: () => true,
      jobFor: () => persistedFailure,
    })).rejects.toThrow("行情状态写入失败");
  });

  it("rejects before consulting an old terminal job when the refresh did not start", async () => {
    const old = job({ status: "complete" });
    let jobRead = false;
    await expect(retryMarketData({
      dimension: "holdings",
      instrumentIds: ["US:TEST"],
      start: () => false,
      jobFor: () => {
        jobRead = true;
        return old;
      },
    })).rejects.toThrow("行情更新未开始");
    expect(jobRead).toBe(false);
  });
});

it("only treats deliberately inapplicable hourly intervals as terminal", () => {
  const saved = job({ status: "complete", intervals: [
    { interval: "1D", status: "complete" },
    { interval: "1h", status: "not-requested", reason: "no-eligible-hours" },
  ] });
  expect(checkMarketDataRetryJob(saved, "historical").status).toBe("ready");
  expect(summarizePersistedMarketDataJobs([saved]).unfinished).toBe(0);
  for (const interval of [
    { interval: "1h", status: "not-requested" },
    { ...saved.intervals[1], coverageStart: "2021-06-25T13:30:00.000Z" },
  ] as const) {
    const interrupted = { ...saved, intervals: [saved.intervals[0]!, interval] };
    expect(checkMarketDataRetryJob(interrupted, "historical").status).toBe("unfinished");
    expect(summarizePersistedMarketDataJobs([interrupted]).unfinished).toBe(1);
  }
});
