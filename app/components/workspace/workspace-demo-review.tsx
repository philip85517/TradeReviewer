"use client";

import type { ComponentProps } from "react";
import { StockEpisodeNavigation } from "../review/stock-episode-navigation";
import type { ReviewChartLocateRequest, ReviewChartLocateResult } from "../../lib/replay/chart-location";
import type { Timeframe } from "../../lib/market/types";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import type { Instrument, TradeEpisode } from "../../lib/trades/types";
import { WorkspaceDemoHost } from "./workspace-demo-host";
import type { ReviewLayout } from "./use-review-layout";
import type { ReviewReturnView } from "./workspace-review-routing";
import type { useWorkspaceReplay } from "./use-workspace-replay";
import type { createWorkspaceReviewExtras } from "./workspace-review-extras";

type Host = ComponentProps<typeof WorkspaceDemoHost>;
type DemoReview = Pick<Host, "fallback" | "initialFrame" | "chartTools" | "playback" | "actions"> & {
  layout: ReviewLayout;
  chart: Omit<Host["chart"], "model" | "onLocateResult" | "onTimeframeChange" | "onSaveReview" | "reviewExtras">;
  demoModel: Host["chart"]["model"] | null;
  importedInstrument?: Instrument;
  episodes: TradeEpisode[];
  selectedEpisode?: TradeEpisode;
  importedReplay: Pick<ReturnType<typeof useWorkspaceReplay>["importedReplay"], "nextExecution">;
  invalidatePendingImportedReplayRestore: () => void;
  setImportedCursor: (cursor: string) => void;
  setTimeframe: (timeframe: Timeframe) => void;
  setLocateRequest: (request: ReviewChartLocateRequest | undefined) => void;
  setNavigationNotice: (message: string | null) => void;
  returnFromReview: () => void;
  reviewReturnView: ReviewReturnView;
  ensureFull: () => Promise<unknown>;
  saveEpisodeReview: (record: EpisodeReviewRecord) => Promise<unknown>;
  reviewExtras: ReturnType<typeof createWorkspaceReviewExtras>;
};

// The demo route keeps its stock navigation when the selected chart belongs to an imported episode.
export function createWorkspaceDemoReview({
  fallback, initialFrame, chartTools, layout, playback, actions, chart, demoModel, importedInstrument,
  episodes, selectedEpisode, importedReplay, invalidatePendingImportedReplayRestore, setImportedCursor,
  setTimeframe, setLocateRequest, setNavigationNotice, returnFromReview, reviewReturnView,
  ensureFull, saveEpisodeReview, reviewExtras,
}: DemoReview) {
  const { mobileTradesOpen, setMobileTradesOpen, setStockDrawerOpen } = layout;
  const { activeCursor } = actions;
  const { setPlaying } = playback;
  const { setSelectedDrawingId } = chartTools;
  const { locateRequest, onEpisodeChange } = chart;
  const instrument = demoModel?.instrument ?? importedInstrument;
  const episodeId = demoModel?.episodeId ?? selectedEpisode?.id;

  function requestExecutionLocation(request: ReviewChartLocateRequest) {
    if (
      request.instrumentId !== instrument?.id ||
      request.episodeId !== episodeId ||
      (demoModel && !demoModel.executions.some(execution => execution.id === request.executionId))
    ) {
      return;
    }
    if (demoModel) setPlaying(false);
    setNavigationNotice(null);
    setLocateRequest(demoModel ? { ...request, allowTimeAnchor: true } : request);
  }

  function handleLocateResult(result: ReviewChartLocateResult) {
    if (result.requestId !== locateRequest?.requestId) return;
    if (result.status === "missing") {
      setNavigationNotice("目标交易日缺少日线行情，未跳转到邻近日；可先更新该股票行情。");
    } else if (result.status === "unavailable") {
      setNavigationNotice(result.reason ?? "该成交当前不可定位，请先补齐行情。");
    }
  }

  function setReviewTimeframe(next: Timeframe) {
    if (demoModel) setLocateRequest(undefined);
    invalidatePendingImportedReplayRestore();
    setTimeframe(next);
    setSelectedDrawingId(null);
  }

  function nextImportedExecution() {
    const fromReplay = importedReplay.nextExecution();
    const next =
      fromReplay > activeCursor
        ? fromReplay
        : selectedEpisode?.executions.find(
            (execution) => execution.executedAt > activeCursor,
          )?.executedAt;
    if (next) {
      invalidatePendingImportedReplayRestore();
      setImportedCursor(next);
    }
  }

  const navigation = (
    <div className={`stock-context-shell ${mobileTradesOpen ? "mobile-trades-open" : ""}`}>
      <StockEpisodeNavigation
        mobileOpen={mobileTradesOpen} onCloseMobile={() => setMobileTradesOpen(false)}
        instrument={instrument} episodes={episodes} selectedEpisodeId={episodeId}
        demoExecutions={demoModel?.executions} locateDisabled={Boolean(demoModel && !chart.settings.showExecutions)}
        cursor={activeCursor}
        onSelectEpisode={id => { onEpisodeChange(id); setMobileTradesOpen(false); }}
        onLocate={cursor => {
          setPlaying(false);
          invalidatePendingImportedReplayRestore();
          setImportedCursor(cursor);
          setMobileTradesOpen(false);
        }}
        onLocateRequest={requestExecutionLocation}
        onNext={nextImportedExecution}
        onSwitchStock={() => { setMobileTradesOpen(false); setStockDrawerOpen(true); }}
        onLibrary={() => { setMobileTradesOpen(false); returnFromReview(); }}
        returnLabel={reviewReturnView === "dashboard" ? "返回我的交易室"
          : reviewReturnView === "insights" ? "返回模式洞察" : undefined}
      />
    </div>
  );
  return {
    navigation,
    chart: demoModel ? (
      <WorkspaceDemoHost
        {...{ fallback, initialFrame, chartTools, layout, playback, actions }}
        onClearLocation={() => setLocateRequest(undefined)}
        chart={{
          ...chart, model: demoModel, onLocateResult: handleLocateResult, onTimeframeChange: setReviewTimeframe,
          onSaveReview: async record => { await ensureFull(); await saveEpisodeReview(record); },
          reviewExtras: selectedEpisode ? reviewExtras(selectedEpisode) : undefined,
        }}
      />
    ) : null,
  };
}
