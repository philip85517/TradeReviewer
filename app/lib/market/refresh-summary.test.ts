import { describe, expect, it } from "vitest";

import type { MarketDataJob } from "../storage/market-data-jobs";
import {
  summarizeGlobalMarketRefresh,
  summarizePersistedMarketDataJobs,
} from "./refresh-summary";
import { archiveMessage, type ArchivedGap } from "./archived-gap";

const archivedGap: ArchivedGap = {
  category: "delisted-symbol",
  reason: "原证券代码已退市，未找到可信历史行情源",
  reviewedAt: "2027-01-02T00:00:00.000Z",
  keys: ["2016-08-08", "2016-08-09"],
};

describe("global market refresh summary", () => {
  it("keeps retryable items separate from mutually exclusive result categories", () => {
    expect(
      summarizeGlobalMarketRefresh({
        running: false,
        total: 236,
        completed: 81,
        processed: 236,
        partial: 151,
        failed: 155,
      }),
    ).toMatchObject({
      total: 236,
      processed: 236,
      completed: 81,
      partial: 151,
      failed: 4,
      retryable: 155,
    });
  });

  it("respects explicit category counts when the queue state is fully typed", () => {
    expect(
      summarizeGlobalMarketRefresh({
        total: 236,
        completed: 81,
        processed: 236,
        partial: 151,
        failed: 4,
        retryable: 155,
      }),
    ).toMatchObject({
      completed: 81,
      partial: 151,
      failed: 4,
      retryable: 155,
    });
  });

  it("summarizes saved per-instrument jobs without inventing a batch", () => {
    const jobs: MarketDataJob[] = [
      {
        instrumentId: "US:OK",
        symbol: "OK",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "complete",
        intervals: [{ interval: "1D", status: "complete" }],
      },
      {
        instrumentId: "US:PARTIAL",
        symbol: "PARTIAL",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "partial",
        intervals: [
          { interval: "1D", status: "complete" },
          {
            interval: "1h",
            status: "source-unavailable",
            message: "小时线暂不可用",
            coverageStart: "2026-09-14T01:00:00.000Z",
            coverageEnd: "2026-09-15T01:00:00.000Z",
            error: {
              code: "source-unavailable",
              message: "小时线暂不可用",
            },
          },
        ],
      },
      {
        instrumentId: "US:FAILED",
        symbol: "FAILED",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "source-forbidden",
        intervals: [
          {
            interval: "1D",
            status: "source-forbidden",
            message: "日线被拒绝",
          },
        ],
      },
    ];

    expect(
      summarizePersistedMarketDataJobs(jobs, [
        "US:OK",
        "US:PARTIAL",
        "US:FAILED",
        "US:MISSING",
      ]),
    ).toMatchObject({
      total: 4,
      processed: 3,
      completed: 1,
      partial: 1,
      failed: 1,
      retryable: 2,
      unfinished: 1,
      unfinishedInstrumentIds: ["US:MISSING"],
      retryableInstrumentIds: ["US:PARTIAL", "US:FAILED"],
      unfinishedDetails: [
        {
          instrumentId: "US:MISSING",
          symbol: "MISSING",
          market: "US",
          requestedAt: "",
          status: "not-requested",
          reason: "尚未记录行情更新任务",
        },
      ],
      failureDetails: [
        {
          instrumentId: "US:PARTIAL",
          intervals: [
            expect.objectContaining({
              interval: "1h",
              status: "source-unavailable",
              reason: "小时线暂不可用",
              coverageStart: "2026-09-14T01:00:00.000Z",
              coverageEnd: "2026-09-15T01:00:00.000Z",
            }),
          ],
          requestedAt: "2026-09-15T00:00:00.000Z",
        },
        {
          instrumentId: "US:FAILED",
          intervals: [
            expect.objectContaining({
              interval: "1D",
              status: "source-forbidden",
              reason: "日线被拒绝",
            }),
          ],
        },
      ],
    });
  });

  it("keeps latest-available partial, hard failures, and unfinished jobs distinct", () => {
    const jobs: MarketDataJob[] = [
      {
        instrumentId: "US:LATEST",
        symbol: "LATEST",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "latest-available",
        intervals: [{ interval: "1D", status: "latest-available" }],
      },
      {
        instrumentId: "US:INCOMPLETE",
        symbol: "INCOMPLETE",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "syncing",
        intervals: [{ interval: "1D", status: "syncing" }],
      },
      {
        instrumentId: "US:MIXED",
        symbol: "MIXED",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "complete",
        intervals: [
          { interval: "1D", status: "complete" },
          { interval: "1h", status: "source-unavailable" },
        ],
      },
      {
        instrumentId: "US:UNKNOWN",
        symbol: "UNKNOWN",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "error",
        intervals: [],
      },
      {
        instrumentId: "US:EMPTY",
        symbol: "EMPTY",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "not-requested",
        intervals: [{ interval: "1D", status: "not-requested" }],
      },
    ];

    const summary = summarizePersistedMarketDataJobs(jobs);
    expect(summary).toMatchObject({
      total: 5,
      processed: 3,
      completed: 0,
      partial: 2,
      failed: 1,
      retryable: 2,
      unfinished: 2,
      unfinishedInstrumentIds: ["US:INCOMPLETE", "US:EMPTY"],
      retryableInstrumentIds: ["US:MIXED", "US:UNKNOWN"],
    });
    expect(summary.unfinishedDetails).toEqual([
      expect.objectContaining({
        instrumentId: "US:INCOMPLETE",
        status: "syncing",
        reason: "上次未结束，可重新尝试",
      }),
      expect.objectContaining({
        instrumentId: "US:EMPTY",
        status: "not-requested",
        reason: "尚未开始行情更新",
      }),
    ]);
    expect(summary.failureDetails.at(-1)).toMatchObject({
      instrumentId: "US:UNKNOWN",
      intervals: [
        {
          interval: "overall",
          status: "error",
          reason: "该标的行情更新未完成",
        },
      ],
    });
  });

  it("does not use saved jobs when the caller explicitly supplies an empty inventory", () => {
    const summary = summarizePersistedMarketDataJobs(
      [{
        instrumentId: "US:OLD",
        symbol: "OLD",
        market: "US",
        requestedAt: "2026-09-15T00:00:00.000Z",
        status: "complete",
        intervals: [{ interval: "1D", status: "complete" }],
      }],
      [],
    );
    expect(summary).toMatchObject({
      total: 0,
      processed: 0,
      completed: 0,
      partial: 0,
      failed: 0,
      retryable: 0,
      unfinished: 0,
    });
  });

  it("keeps unsaved cancellations and terminal writes separate from provider retries", () => {
    const jobs = (["not-requested", "syncing", "source-unavailable"] as const).map((status, index) => ({
      instrumentId: "US:" + index, symbol: String(index), market: "US",
      requestedAt: "2026-12-24T00:00:00Z", status,
      error: { code: index === 2 ? "source-unavailable" : "storage-error", message: "未保存" },
      intervals: [{ interval: "1D" as const, status }],
    }));
    const result = summarizePersistedMarketDataJobs(jobs, jobs.map(job => job.instrumentId));
    expect(result.retryableInstrumentIds).toEqual(["US:2"]);
    expect(result.unfinishedDetails).toMatchObject([
      { instrumentId: "US:0", cancellationNotSaved: true },
      { instrumentId: "US:1", attemptedWithoutSave: true },
    ]);
  });

  it("returns identity sets without inferring overlap from equal counts", () => {
    const job = (instrumentId: string, status: "partial" | "source-unavailable"): MarketDataJob => ({
      instrumentId,
      symbol: instrumentId.split(":")[1],
      market: "US",
      requestedAt: "2026-12-24T00:00:00.000Z",
      status,
      intervals: [{
        interval: "1D",
        status: status === "partial" ? "source-unavailable" : status,
      }],
    });
    const first = summarizePersistedMarketDataJobs([
      job("US:PARTIAL-A", "partial"),
      job("US:FAILED-A", "source-unavailable"),
    ]);
    const second = summarizePersistedMarketDataJobs([
      job("US:PARTIAL-B", "partial"),
      job("US:FAILED-B", "source-unavailable"),
    ]);

    expect(first).toMatchObject({
      total: 2,
      processed: 2,
      partial: 1,
      failed: 1,
      retryable: 2,
      partialInstrumentIds: ["US:PARTIAL-A"],
      retryableInstrumentIds: ["US:PARTIAL-A", "US:FAILED-A"],
    });
    expect(second).toMatchObject({
      total: 2,
      processed: 2,
      partial: 1,
      failed: 1,
      retryable: 2,
      partialInstrumentIds: ["US:PARTIAL-B"],
      retryableInstrumentIds: ["US:PARTIAL-B", "US:FAILED-B"],
    });
    expect(first.partialInstrumentIds).not.toEqual(second.partialInstrumentIds);
    expect(
      first.retryableInstrumentIds.filter((id) => first.partialInstrumentIds.includes(id)),
    ).toEqual(["US:PARTIAL-A"]);
  });

  it("does not derive identity lists from count-only live summaries", () => {
    const summary = summarizeGlobalMarketRefresh({
      total: 2,
      completed: 0,
      partial: 1,
      failed: 1,
      retryable: 2,
      processed: 2,
    });
    expect(summary.partialInstrumentIds).toEqual([]);
    expect(summary.retryableInstrumentIds).toEqual([]);
  });

  it("keeps an archived-only partial visible without retry or failure error", () => {
    const summary = summarizePersistedMarketDataJobs([{
      instrumentId: "US:ARCHIVED",
      symbol: "ARCHIVED",
      market: "US",
      requestedAt: "2027-01-02T00:00:00.000Z",
      status: "partial",
      intervals: [{
        interval: "1D",
        status: "partial",
        archive: archivedGap,
      }],
    }]);

    expect(summary).toMatchObject({
      partial: 1,
      failed: 0,
      retryable: 0,
      partialInstrumentIds: ["US:ARCHIVED"],
      retryableInstrumentIds: [],
      failureDetails: [],
      partialDetails: [{
        instrumentId: "US:ARCHIVED",
        intervals: [{
          interval: "1D",
          archive: archivedGap,
          reason: archiveMessage(archivedGap),
        }],
      }],
    });
  });

  it("retains an archive hint while retrying another failing interval", () => {
    const summary = summarizePersistedMarketDataJobs([{
      instrumentId: "US:MIXED-ARCHIVE",
      symbol: "MIXED-ARCHIVE",
      market: "US",
      requestedAt: "2027-01-02T00:00:00.000Z",
      status: "partial",
      intervals: [
        { interval: "1D", status: "partial", archive: archivedGap },
        {
          interval: "1h",
          status: "source-unavailable",
          message: "小时线暂不可用",
        },
      ],
    }]);

    expect(summary.retryableInstrumentIds).toEqual(["US:MIXED-ARCHIVE"]);
    expect(summary.partialDetails[0]?.intervals[0]).toMatchObject({
      interval: "1D",
      archive: archivedGap,
      reason: archiveMessage(archivedGap),
    });
    expect(summary.failureDetails[0]?.intervals).toEqual([
      expect.objectContaining({ interval: "1h", reason: "小时线暂不可用" }),
    ]);
  });
});
