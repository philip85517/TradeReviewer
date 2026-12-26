"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { TradeExecution } from "../../lib/trades/types";
import type { GlobalMarketRefreshState } from "../global-market-refresh";
import type { GlobalMarketRefreshInventoryItem } from "../../lib/market/refresh-summary";
import type { ActiveMarketRefreshRun, MarketDataUpdateOptions } from "./use-market-refresh-controller";
import { withGlobalMarketRefreshLock } from "../../lib/market/refresh-lock";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import { summarizePersistedMarketDataJobs } from "../../lib/market/refresh-summary";

type RecoverUnfinishedMarketDataArgs = {
  storageClient: SqliteHttpClient;
  currentExecutionSnapshot: () => TradeExecution[];
  activeMarketRefreshRuns: MutableRefObject<Map<string, ActiveMarketRefreshRun>>;
  pendingRefreshRequest: MutableRefObject<boolean>;
  marketDataJobsRef: MutableRefObject<Record<string, MarketDataJob>>;
  setMarketDataJobs: (jobs: Record<string, MarketDataJob>) => void;
  setFailedMarketDataIds: Dispatch<SetStateAction<string[]>>;
  setMarketDataRefresh: Dispatch<SetStateAction<GlobalMarketRefreshState>>;
  notify: (message: string) => void;
  setNavigationNotice: Dispatch<SetStateAction<string | null>>;
  emptyMarketDataRefresh: GlobalMarketRefreshState;
  runMarketDataUpdate: (instrumentIds?: readonly string[], options?: MarketDataUpdateOptions) => Promise<unknown>;
};

export const duplicateRefreshNotice = "本页已请求更新行情，本次操作未重复提交。";
const recoveryError = "上次恢复未完成行情时无法读取已保存的行情状态，请稍后重试恢复。";

export async function recoverUnfinishedMarketData({
  storageClient,
  currentExecutionSnapshot,
  activeMarketRefreshRuns,
  marketDataJobsRef,
  setMarketDataJobs,
  setFailedMarketDataIds,
  setMarketDataRefresh,
  notify,
  setNavigationNotice,
  emptyMarketDataRefresh,
  runMarketDataUpdate,
  pendingRefreshRequest,
}: RecoverUnfinishedMarketDataArgs) {
  if (
    activeMarketRefreshRuns.current.size > 0 ||
    pendingRefreshRequest.current
  ) {
    notify(duplicateRefreshNotice);
    return;
  }
  pendingRefreshRequest.current = true;
  // Show the pre-read phase immediately. The durable bootstrap can wait on
  // storage or the cross-page lock, and the recovery action must not look
  // available during that interval.
  setMarketDataRefresh((current) =>
    current.running ? current : { ...current, preparing: true },
  );

  try {
    await withGlobalMarketRefreshLock(
      async () => {
        if (activeMarketRefreshRuns.current.size > 0) {
          notify(duplicateRefreshNotice);
          return;
        }
        let bootstrap;
        try {
          bootstrap = await storageClient.getBootstrap();
        } catch {
          setNavigationNotice(recoveryError);
          return;
        }
        setNavigationNotice(current => current === recoveryError ? null : current);
        const inventory: GlobalMarketRefreshInventoryItem[] =
          buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(
            ({ instrument }) => ({
              instrumentId: instrument.id,
              symbol: instrument.symbol,
              market: instrument.market,
            }),
          );
        const jobs = Object.fromEntries(
          bootstrap.marketDataJobs.map((job) => [job.instrumentId, job]),
        );
        const summary = summarizePersistedMarketDataJobs(
          bootstrap.marketDataJobs,
          inventory,
        );
        marketDataJobsRef.current = jobs;
        setMarketDataJobs(jobs);
        setFailedMarketDataIds(summary.retryableInstrumentIds);
        if (summary.unfinishedInstrumentIds.length === 0) {
          setMarketDataRefresh((current) =>
            current.running
              ? current
              : {
                  ...emptyMarketDataRefresh,
                  preparing: false,
                  total: summary.total,
                  processed: summary.processed,
                  completed: summary.completed,
                  partial: summary.partial,
                  failed: summary.failed,
                  retryable: summary.retryable,
                  partialInstrumentIds: summary.partialInstrumentIds,
                  retryableInstrumentIds: summary.retryableInstrumentIds,
                  failureDetails: summary.failureDetails,
                  unfinishedInstrumentIds: summary.unfinishedInstrumentIds,
                  unfinishedDetails: summary.unfinishedDetails,
                  restored: true,
                },
          );
          notify("没有仍未完成的行情任务，已刷新已保存状态。");
          return;
        }
        await runMarketDataUpdate(summary.unfinishedInstrumentIds, {
          refreshMetadata: true,
          batch: true,
        });
      },
      () => notify(
        activeMarketRefreshRuns.current.size > 0
          ? duplicateRefreshNotice
          : "其他页面正在更新行情，请稍后再试。",
      ),
    );
  } finally {
    pendingRefreshRequest.current = false;
    setMarketDataRefresh((current) =>
      current.running ? current : { ...current, preparing: false },
    );
  }
}
