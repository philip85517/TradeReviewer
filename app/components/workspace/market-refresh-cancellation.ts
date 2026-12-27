"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { InstrumentMarketState } from "./market-read";
import { isUnfinishedMarketDataJob } from "./market-read";
import type { MarketDataRefreshSnapshot } from "./use-market-refresh-controller";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";

type CancelledSnapshotArgs = {
  refreshSnapshots: Map<string, MarketDataRefreshSnapshot>;
  marketDataRequestSequences: MutableRefObject<Record<string, number>>;
  summariesById: ReadonlyMap<string, InstrumentTradeSummary>;
  storageClient: SqliteHttpClient;
  marketDataJobsRef: MutableRefObject<Record<string, MarketDataJob>>;
  setMarketStates: Dispatch<SetStateAction<Record<string, InstrumentMarketState>>>;
  setMarketDataJobs: Dispatch<SetStateAction<Record<string, MarketDataJob>>>;
  setImportError?: Dispatch<SetStateAction<string | null>>;
};

export function createCancelledSnapshotRestorer(args: CancelledSnapshotArgs) {
  const cancelledRestoreWrites: Promise<void>[] = [];
  const {
    refreshSnapshots,
    marketDataRequestSequences,
    summariesById,
    storageClient,
    marketDataJobsRef,
    setMarketStates,
    setMarketDataJobs,
    setImportError,
  } = args;
  const restoreCancelledSnapshot = (instrumentId: string) => {
    const snapshot = refreshSnapshots.get(instrumentId);
    if (
      !snapshot ||
      marketDataRequestSequences.current[instrumentId] !== snapshot.sequence
    ) {
      return;
    }
    const restoreStatus = (
      status: MarketDataSyncStatus,
      hasData: boolean,
    ): MarketDataSyncStatus =>
      status === "syncing"
        ? hasData
          ? "stale"
          : "not-requested"
        : status;
    const restored = {
      ...snapshot.state,
      dailyStatus: restoreStatus(
        snapshot.state.dailyStatus,
        Boolean(
          snapshot.state.daily.length || snapshot.state.dailyCoverage.length,
        ),
      ),
      intradayStatus: restoreStatus(
        snapshot.state.intradayStatus,
        Boolean(
          snapshot.state.intraday.length ||
            snapshot.state.intradayCoverage.length,
        ),
      ),
      dailyMessage:
        snapshot.state.dailyMessage ?? "行情更新已取消，保留原有日线缓存。",
      intradayMessage:
        snapshot.state.intradayMessage ?? "行情更新已取消，保留原有小时线缓存。",
    };
    setMarketStates((current) =>
      marketDataRequestSequences.current[instrumentId] === snapshot.sequence
        ? { ...current, [instrumentId]: restored }
        : current,
    );
    const summary = summariesById.get(instrumentId);
    if (!summary) return;
    const cancelledMessage = "本次行情更新已取消，原有本地缓存已保留；可再次恢复。";
    const previousJob = snapshot.job;
    // A cancelled recovery must remain recoverable. Preserve a terminal
    // saved job exactly; for a missing or unfinished job, record the new
    // attempt as not-requested so it remains outside failed/retry counts.
    const job: MarketDataJob = previousJob &&
      !isUnfinishedMarketDataJob(previousJob)
      ? previousJob
      : {
          instrumentId,
          symbol: summary.instrument.symbol,
          market: summary.instrument.market,
          requestedAt: new Date().toISOString(),
          status: "not-requested",
          message: cancelledMessage,
          intervals: (previousJob?.intervals.length
            ? previousJob.intervals
            : [
                { interval: "1D" as const, status: "not-requested" as const },
                { interval: "1h" as const, status: "not-requested" as const },
              ]
          ).map((interval) =>
            interval.status === "syncing" || interval.status === "not-requested"
              ? {
                  ...interval,
                  status: "not-requested" as const,
                  message: cancelledMessage,
                  error: undefined,
                }
              : interval,
          ),
        };
    if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
      return;
    }
    marketDataJobsRef.current[instrumentId] = job;
    setMarketDataJobs((current) => ({ ...current, [instrumentId]: job }));
    const persistRestore = async () => {
      if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
        return;
      }
      try {
        await storageClient.putMarketDataJob(job);
      } catch {
        if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
          return;
        }
        const message = "取消状态未保存，原有行情缓存已保留。请重新读取名单后核对恢复范围。";
        // The last acknowledged job is still in progress. Project the failed
        // cancellation locally without putting this item into provider retry.
        const failedJob: MarketDataJob = {
          ...job,
          status: "not-requested",
          error: { code: "storage-error", message },
          message,
          intervals: job.intervals.map(({ interval }) => ({ interval, status: "not-requested" })),
        };
        marketDataJobsRef.current[instrumentId] = failedJob;
        setMarketDataJobs((current) => ({
          ...current,
          [instrumentId]: failedJob,
        }));
        setMarketStates((current) => {
          const state = current[instrumentId];
          if (!state) return current;
          return {
            ...current,
            [instrumentId]: {
              ...state,
              dailyStatus: "storage-error",
              intradayStatus: "storage-error",
              dailyMessage: message,
              intradayMessage: message,
            },
          };
        });
        setImportError?.(message);
      }
    };
    cancelledRestoreWrites.push(persistRestore());
  };

  return { restoreCancelledSnapshot, cancelledRestoreWrites };
}
