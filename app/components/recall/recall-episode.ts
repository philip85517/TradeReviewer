import type { TimeframeAvailability } from "../../lib/market/availability";
import type { Candle, Timeframe } from "../../lib/market/types";
import {
  createRecallDocument,
  reconcileRecallDocument,
} from "../../lib/recall/document";
import type {
  RecallDocument,
  RecallPhase,
  RecallWorkingContext,
} from "../../lib/recall/types";
import {
  executionBoundaryForCursor,
  NO_REVEALED_EXECUTIONS,
  revealRecallDecision,
  revealRecallHistory,
  revealableCandlesThroughCursor,
  visibleRecallExecutions,
  type RecallReplayCursor,
} from "../../lib/replay/recall-replay";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import { cloneDrawings } from "./recall-snapshot";
import {
  mapCursorToTimeframe,
  restorePersistedWorkingGraph,
  timeframeCandles,
  type WorkingGraph,
} from "./recall-working-graph";

export type RestoreEpisodeGraphsInput = {
  document: RecallDocument;
  preferredTimeframe?: Timeframe;
  timeframeAvailability: TimeframeAvailability;
  fallbackTimeframe: Timeframe;
  importedTimelineCandles: Candle[];
  candlesByTimeframe?: Partial<Record<Timeframe, Candle[]>>;
  currentExecutions: TradeExecution[];
};

export type RestoreEpisodeGraphsResult = {
  globalGraph: WorkingGraph;
  stageGraphs: Map<string, WorkingGraph>;
  activeGraph: WorkingGraph;
  activeDecisionId: string | "global" | null;
  activeContextMode: RecallWorkingContext["mode"];
  restoredPhase: RecallPhase;
};

export function restoreEpisodeGraphs({
  document: nextDocument,
  preferredTimeframe,
  timeframeAvailability,
  fallbackTimeframe,
  importedTimelineCandles,
  candlesByTimeframe,
  currentExecutions,
}: RestoreEpisodeGraphsInput): RestoreEpisodeGraphsResult {
  const nextTimeframe = preferredTimeframe && timeframeAvailability[preferredTimeframe].enabled
    ? preferredTimeframe
    : nextDocument.working.timeframe && timeframeAvailability[nextDocument.working.timeframe].enabled
      ? nextDocument.working.timeframe
      : fallbackTimeframe;
  const globalCandles = timeframeCandles(nextTimeframe, { importedTimelineCandles, candlesByTimeframe });
  const globalReplayBase = revealRecallDecision({
    candles: globalCandles,
    executions: currentExecutions,
    decisions: nextDocument.decisions,
    decisionId: nextDocument.decisions.find(decision => decision.executionIds.some(id => currentExecutions.some(execution => execution.id === id)))?.id ?? "",
  });
  const storedExecutionCursor = nextDocument.working.executionCursor;
  const storedBoundary = executionBoundaryForCursor(currentExecutions, storedExecutionCursor);
  const storedBeforeFirst = storedExecutionCursor === NO_REVEALED_EXECUTIONS;
  // Legacy global drafts store market progress in working.cursor. Keep this
  // market cutoff independent from the stable execution-prefix cursor.
  const storedMarketCursor = nextDocument.working.cursor || globalReplayBase.cursor;
  const globalReplay: RecallReplayCursor = {
    ...globalReplayBase,
    cursor: nextDocument.working.cursor || globalReplayBase.cursor,
    executionCursor: storedBoundary >= 0 || storedBeforeFirst ? storedExecutionCursor : globalReplayBase.executionCursor,
    revealedExecutions: storedBoundary >= 0
      ? visibleRecallExecutions(currentExecutions, storedExecutionCursor, nextDocument.working.cursor)
      : storedBeforeFirst
        ? []
        : globalReplayBase.revealedExecutions,
    revealedCandleCursor: storedMarketCursor ?? null,
    revealedCandles: storedMarketCursor ? revealableCandlesThroughCursor(globalCandles, storedMarketCursor) : [],
  };
  const globalGraph: WorkingGraph = {
    drawings: cloneDrawings(nextDocument.working.drawings),
    replay: mapCursorToTimeframe(globalReplay, currentExecutions, globalCandles),
    timeframe: nextTimeframe,
  };
  const stageGraphs = new Map<string, WorkingGraph>();
  for (const persistedDraft of nextDocument.working.decisionDrafts ?? []) {
    if (!nextDocument.decisions.some((decision) => decision.id === persistedDraft.decisionId)) continue;
    const draftTimeframe = timeframeAvailability[persistedDraft.timeframe].enabled
      ? persistedDraft.timeframe
      : nextTimeframe;
    const draftCandles = timeframeCandles(draftTimeframe, { importedTimelineCandles, candlesByTimeframe });
    stageGraphs.set(
      persistedDraft.decisionId,
      restorePersistedWorkingGraph(
        { ...persistedDraft, timeframe: draftTimeframe },
        nextDocument.decisions,
        currentExecutions,
        draftCandles,
      ),
    );
  }

  let activeGraph = globalGraph;
  let activeDecisionId = nextDocument.working.selectedDecisionId;
  let activeContextMode: RecallWorkingContext["mode"] = "global";
  const persistedContext = nextDocument.working.editingContext;
  if (persistedContext?.mode === "decision" && nextDocument.decisions.some((decision) => decision.id === persistedContext.decisionId)) {
    const stageTimeframe = timeframeAvailability[persistedContext.timeframe].enabled
      ? persistedContext.timeframe
      : nextTimeframe;
    const stageCandles = timeframeCandles(stageTimeframe, { importedTimelineCandles, candlesByTimeframe });
    activeGraph = restorePersistedWorkingGraph(
      { ...persistedContext, timeframe: stageTimeframe },
      nextDocument.decisions,
      currentExecutions,
      stageCandles,
    );
    stageGraphs.set(persistedContext.decisionId, activeGraph);
    activeContextMode = "decision";
    activeDecisionId = persistedContext.decisionId;
  } else {
    activeContextMode = "global";
    if (persistedContext?.mode === "global") activeDecisionId = "global";
  }

  const restoredPhase = nextDocument.working.phase ?? "holding";
  // Early drafts did not persist the active phase at the top level, while
  // timeframe edits still recorded its graph under phaseContexts. Treat the
  // default holding phase as the persisted owner so its market boundary is
  // restored on reopen instead of rebuilding from the execution cursor.
  const phaseContext = nextDocument.working.phaseContexts?.[restoredPhase];
  if (phaseContext) {
    activeGraph = restorePersistedWorkingGraph(
      phaseContext,
      nextDocument.decisions,
      currentExecutions,
      timeframeCandles(phaseContext.timeframe, { importedTimelineCandles, candlesByTimeframe }),
    );
    activeContextMode = phaseContext.mode;
    // A first visit uses the global chart until a decision graph is opened.
    // A period switch saves that chart, but the record target is still the
    // selected decision. Only join matching drafts, never a different phase.
    const { working } = nextDocument;
    const sharedPreEntry = restoredPhase === "pre-entry" && phaseContext.mode === "global"
      && !persistedContext && working.timeframe === phaseContext.timeframe
      && working.cursor === phaseContext.cursor && working.executionCursor === phaseContext.executionCursor
      && nextDocument.decisions.some(decision => decision.id === working.selectedDecisionId);
    activeDecisionId = sharedPreEntry ? working.selectedDecisionId : phaseContext.decisionId;
    if (restoredPhase === "post-review") {
      activeGraph.replay = revealRecallHistory(
        timeframeCandles(activeGraph.timeframe, { importedTimelineCandles, candlesByTimeframe }),
        currentExecutions,
      );
    }
  }

  return { globalGraph, stageGraphs, activeGraph, activeDecisionId, activeContextMode, restoredPhase };
}

export type ResolveEpisodeDraftResult = {
  document: RecallDocument;
  migratedDraft: boolean;
};

export function resolveEpisodeDraft(
  loaded: RecallDocument | null | undefined,
  episode: TradeEpisode,
  initialDrawings: NormalizedDrawing[],
): ResolveEpisodeDraftResult {
  let document = loaded ?? createRecallDocument(episode);
  if (!loaded) {
    const cursor = new Date(Date.parse(episode.executions[0]?.executedAt ?? episode.startedAt) - 1).toISOString();
    document = {
      ...document,
      working: {
        ...document.working,
        phase: "pre-entry",
        hasSeenFuture: false,
        cursor,
        executionCursor: NO_REVEALED_EXECUTIONS,
      },
    };
  }

  let migratedDraft = false;
  if (loaded) {
    const reconciliation = reconcileRecallDocument(document, episode);
    document = reconciliation.document;
    migratedDraft = reconciliation.addedExecutionIds.length > 0 || reconciliation.removedExecutionIds.length > 0;
  } else if (initialDrawings.length > 0) {
    document = {
      ...document,
      working: {
        ...document.working,
        drawings: cloneDrawings(initialDrawings),
      },
    };
  }

  return { document, migratedDraft };
}
