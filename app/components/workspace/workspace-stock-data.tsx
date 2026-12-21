"use client";

import type { ComponentProps } from "react";

import { StockDataDialog } from "../review/stock-data-dialog";
import type { DataCheckTarget } from "./workspace-data-checks";
import type { InstrumentMarketState } from "./market-read";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import type { TradeExecution } from "../../lib/trades/types";
import type { SupplementScope } from "../../lib/import/scoped-supplement";
import { marketDataStatusLabel } from "../../lib/market/sync-status";
import type { useMarketRefreshController } from "./use-market-refresh-controller";

type DialogProps = ComponentProps<typeof StockDataDialog>;

export type WorkspaceStockDataProps = {
  target: DataCheckTarget;
  accountLabels?: ReadonlyMap<string, string>;
  importedExecutions: readonly TradeExecution[];
  marketDataStatuses: Readonly<Record<string, Parameters<typeof marketDataStatusLabel>[0]>>;
  marketDataLabels: Readonly<Record<string, string>>;
  marketStates: Readonly<Record<string, InstrumentMarketState>>;
  quotedEntry: boolean;
  hydratedMarketIds: ReadonlySet<string>;
  startMarketDataUpdate: ReturnType<typeof useMarketRefreshController>["startMarketDataUpdate"];
  storageClient: SqliteHttpClient;
  onClose: () => void;
  onRevise: DialogProps["onRevise"];
  onSupplement: (scope: SupplementScope) => void;
  loadHistory: DialogProps["loadHistory"];
  episodeReviews: Readonly<Record<string, EpisodeReviewRecord>>;
  reviewStates: Readonly<Record<string, EpisodeReviewState>>;
  currentEpisodeIds: ReadonlySet<string>;
};

export function WorkspaceStockData({
  target,
  accountLabels,
  importedExecutions,
  marketDataStatuses,
  marketDataLabels,
  marketStates,
  quotedEntry,
  hydratedMarketIds,
  startMarketDataUpdate,
  storageClient,
  onClose,
  onRevise,
  onSupplement,
  loadHistory,
  episodeReviews,
  reviewStates,
  currentEpisodeIds,
}: WorkspaceStockDataProps) {
  const executions = importedExecutions.filter(execution => execution.instrument.id === target.instrument.id);
  const marketState = marketStates[target.instrument.id];
  const status = marketDataStatuses[target.instrument.id] ?? "not-requested";
  const marketDetails = quotedEntry && !hydratedMarketIds.has(target.instrument.id)
    ? ["正在读取本地行情…"]
    : [
        `当前行情状态：${marketDataLabels[target.instrument.id] ?? "行情源待连接"}`,
        marketState?.dailyMessage ?? "",
        marketState?.intradayMessage ?? "",
        `本地日线：${marketState?.daily.length ?? 0} 根；小时线：${marketState?.intraday.length ?? 0} 根`,
        ...(marketState?.dailyCoverage ?? []).map(segment => `日线覆盖：${segment.startDate} 至 ${segment.endDate}，${marketDataStatusLabel(segment.status)}`),
        ...(marketState?.intradayCoverage ?? []).map(segment => `小时线覆盖：${segment.actualStart ?? segment.requestedStart} 至 ${segment.actualEnd ?? segment.requestedEnd}，${marketDataStatusLabel(segment.status)}`),
      ];

  const retainedReviews: DialogProps["retainedReviews"] = [
    ...new Set([
      ...Object.values(episodeReviews)
        .filter(review => review.instrumentId === target.instrument.id)
        .map(review => review.episodeId),
      ...Object.keys(reviewStates)
        .filter(id => id.includes(encodeURIComponent(target.instrument.id))),
    ]),
  ]
    .filter(id => !currentEpisodeIds.has(id))
    .map(episodeId => ({
      episodeId,
      review: episodeReviews[episodeId],
      drawingCount: reviewStates[episodeId]?.drawings.length ?? 0,
      drawings: reviewStates[episodeId]?.drawings,
    }));

  return <StockDataDialog
    accountLabels={accountLabels}
    onFullDataReveal={target.reveal}
    instrument={target.instrument}
    initialAccountId={target.accountId}
    cursor={target.cursor}
    revealedExecutionIds={target.revealedExecutionIds}
    executions={executions}
    marketSummary={marketDataStatusLabel(status)}
    marketDetails={marketDetails}
    refreshing={Boolean(quotedEntry && !hydratedMarketIds.has(target.instrument.id)) || status === "syncing"}
    onRefresh={() => void startMarketDataUpdate([target.instrument.id], { refreshMetadata: true, priority: "interactive" })}
    onClose={onClose}
    onRevise={onRevise}
    loadRawExecution={async (record, signal) => {
      if (!storageClient.getLibraryScope) throw new Error("原始成交读取不可用。");
      const scope = await storageClient.getLibraryScope({ instrumentId: record.instrument.id, accountId: record.accountId }, signal);
      const matches = scope.bootstrap.executions.filter(row =>
        row.id === record.id &&
        row.accountId === record.accountId &&
        row.instrument.id === record.instrument.id &&
        row.instrument.market === record.instrument.market,
      );
      if (matches.length !== 1) throw new Error("无法确认原始成交，请重新载入后重试。");
      return matches[0];
    }}
    loadHistory={loadHistory}
    onSupplement={(accountId, kind) => onSupplement({
      instrumentId: target.instrument.id,
      accountId,
      accountLabel: importedExecutions.find(execution => execution.accountId === accountId)?.accountLabel ?? accountId,
      kind,
    })}
    retainedReviews={retainedReviews}
  />;
}
