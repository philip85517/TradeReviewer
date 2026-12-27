import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { Candle } from "../../lib/market/types";
import {
  completeRecallDocument,
  retainRecallSnapshot,
  updateRecallSnapshot,
} from "../../lib/recall/document";
import type { RecallDocument } from "../../lib/recall/types";
import { freezeRecallSnapshotBundle } from "../../lib/recall/retained-bundles";
import { revealRecallHistory } from "../../lib/replay/recall-replay";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";

import { nowIso } from "./recall-draft";
import { createSnapshot, type ChartViewport } from "./recall-snapshot";
import { persistedEditingContext, type WorkingGraph } from "./recall-working-graph";

export function completionGraph(
  graph: WorkingGraph,
  globalCandles: Candle[],
  currentExecutions: TradeExecution[],
  currentViewport: ChartViewport | undefined,
): WorkingGraph {
  const globalLastCandleIndex = globalCandles.length - 1;
  const logicalRange = currentViewport?.logicalRange;
  const keepsLatestCandleVisible = Boolean(
    logicalRange == null
      || (logicalRange.from <= globalLastCandleIndex && logicalRange.to >= globalLastCandleIndex),
  );
  return {
    ...graph,
    replay: revealRecallHistory(globalCandles, currentExecutions),
    viewport: keepsLatestCandleVisible ? currentViewport : undefined,
  };
}

export function postReviewDocument(
  source: RecallDocument,
  graph: WorkingGraph,
  drawings: NormalizedDrawing[],
): RecallDocument {
  return {
    ...source,
    working: {
      ...source.working,
      phase: "post-review",
      phaseContexts: {
        ...source.working.phaseContexts,
        "post-review": persistedEditingContext("global", "global", graph),
      },
      drawings,
      timeframe: graph.timeframe,
      cursor: graph.replay.cursor,
      executionCursor: graph.replay.executionCursor,
      selectedDecisionId: "global",
      editingContext: undefined,
      hasSeenFuture: true,
    },
  };
}

export function completeCapturedDocument(
  completionDocument: RecallDocument,
  capturedGraph: WorkingGraph,
  captureResult: { imageDataUrl: string; viewport: ChartViewport },
  episode: TradeEpisode,
): RecallDocument {
  const capturedWorkingDocument = postReviewDocument(completionDocument, capturedGraph, capturedGraph.drawings);
  const existing = capturedWorkingDocument.snapshots.find((snapshot) => snapshot.decisionId === "global");
  const globalSnapshot = createSnapshot(
    existing,
    "global",
    capturedGraph.timeframe,
    capturedGraph.replay,
    capturedGraph.drawings,
    capturedGraph.replay.revealedCandles,
    captureResult,
  );
  const notes = capturedWorkingDocument.working.notes?.filter(note => note.decisionId === "global" && note.phase === "post-review");
  if (notes?.length) globalSnapshot.notes = notes;
  globalSnapshot.phase = "post-review";
  globalSnapshot.priceBasis = "raw";
  globalSnapshot.hasSeenFuture = true;
  const withGlobal = existing
    ? updateRecallSnapshot(capturedWorkingDocument, globalSnapshot)
    : retainRecallSnapshot(capturedWorkingDocument, globalSnapshot);
  return completeRecallDocument(
    freezeRecallSnapshotBundle(withGlobal, globalSnapshot.id, {
      bundleId: `bundle-${crypto.randomUUID()}`,
      retainedAt: nowIso(),
      episode,
    }),
    episode,
  );
}

export function initialPlanChanged(
  current: RecallDocument | null | undefined,
  baseDocument: RecallDocument,
  completed: RecallDocument,
): boolean | undefined {
  return current?.plans?.drafts.some((draft) => {
    if (
      draft.kind !== "initial"
      || baseDocument.plans?.versions.some((version) => version.planId === draft.planId && version.kind === "initial")
    ) return false;
    const frozen = completed.plans?.versions.find((version) => version.planId === draft.planId && version.kind === "initial");
    return frozen && JSON.stringify(frozen.input) !== JSON.stringify(draft.input);
  });
}

export function freezesInitialPlan(
  baseDocument: RecallDocument,
  completed: RecallDocument,
): boolean | undefined {
  return completed.plans?.versions.some((version) => version.kind === "initial"
    && !baseDocument.plans?.versions.some((previous) => previous.planId === version.planId && previous.kind === "initial"));
}
