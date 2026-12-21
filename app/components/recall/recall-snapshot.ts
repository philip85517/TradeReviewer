import { withSnapshotTextOrder } from "../../lib/recall/snapshot-text-order";
import type { DrawingCommand } from "../../lib/chart/drawing-commands";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import { candleKnowledgeAt, type Candle, type Timeframe } from "../../lib/market/types";
import type {
  RecallDocument,
  RecallPhase,
  RecallSnapshot,
} from "../../lib/recall/types";
import {
  executionBoundaryForCursor,
  revealableCandlesThroughCursor,
  visibleRecallExecutions,
  type RecallReplayCursor,
} from "../../lib/replay/recall-replay";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import { retainRecallSnapshot, updateRecallSnapshot } from "../../lib/recall/document";
import { freezeRecallSnapshotBundle } from "../../lib/recall/retained-bundles";
import { nowIso, touchRecallDraft } from "./recall-draft";

export type ChartViewport = {
  version: 1;
  logicalRange: { from: number; to: number } | null;
  barSpacing: number;
  rightOffset: number;
  width: number;
  height: number;
};

export function cloneDrawings(drawings: NormalizedDrawing[]) {
  return drawings.map((drawing) => ({
    ...drawing,
    anchors: drawing.anchors.map((anchor) => ({ ...anchor })),
    style: { ...drawing.style },
    visibleOn: drawing.visibleOn === "all"
      ? ("all" as const)
      : ([...drawing.visibleOn] as Timeframe[]),
  })) satisfies NormalizedDrawing[];
}

export function drawingsAtDecisionBoundary(document: RecallDocument, decisionId: string | "global"): NormalizedDrawing[] {
  const retained = document.snapshots.filter((snapshot) => snapshot.decisionId === decisionId);
  const latest = retained.at(-1);
  if (latest) return cloneDrawings(latest.drawings);
  const targetIndex = document.decisions.findIndex((decision) => decision.id === decisionId);
  for (let index = targetIndex - 1; index >= 0; index -= 1) {
    const priorId = document.decisions[index]?.id;
    const prior = priorId
      ? document.snapshots.filter((snapshot) => snapshot.decisionId === priorId).at(-1)
      : undefined;
    if (prior) return cloneDrawings(prior.drawings);
  }
  return cloneDrawings(document.working.drawings.filter((drawing) => drawing.recallOwnerId === decisionId));
}

function textContentChanged(previous: NormalizedDrawing, next: NormalizedDrawing) {
  return previous.text !== next.text;
}

export function stampRecallDrawingCommand(
  command: DrawingCommand,
  drawings: NormalizedDrawing[],
  ownerId: string | "global" | null,
  phase: RecallPhase,
  hasSeenFuture: boolean,
): DrawingCommand {
  const owner = ownerId ?? "global";
  if (command.type === "add" && command.drawing.tool === "text") {
    return {
      ...command,
      drawing: {
        ...command.drawing,
        recallOwnerId: owner,
        textRevision: command.drawing.textRevision ?? 1,
        stage: phase === "pre-entry" ? "pre-trade" : phase === "holding" ? "during-replay" : "post-review",
        recallHasSeenFuture: hasSeenFuture,
      },
    };
  }
  if (command.type !== "replace" || command.drawing.tool !== "text") return command;
  const previous = drawings.find((drawing) => drawing.id === command.drawing.id);
  if (!previous || !textContentChanged(previous, command.drawing)) {
    return command;
  }
  return {
    ...command,
    drawing: {
      ...command.drawing,
      recallOwnerId: owner,
      textRevision: (previous.textRevision ?? 0) + 1,
      stage: phase === "pre-entry" ? "pre-trade" : phase === "holding" ? "during-replay" : "post-review",
      recallHasSeenFuture: hasSeenFuture,
    },
  };
}

export function createSnapshot(
  existing: RecallSnapshot | undefined,
  ownerId: string | "global" | null,
  timeframe: Timeframe,
  replay: RecallReplayCursor,
  drawings: NormalizedDrawing[],
  candles: Candle[],
  capture: { imageDataUrl: string; viewport: ChartViewport },
): RecallSnapshot {
  const id = existing?.id ?? `recall-snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const timestamp = nowIso();
  return withSnapshotTextOrder({
    id,
    // The current market pipeline accepts raw prices only. Historical images
    // keep their original (possibly unknown) basis when edited.
    ...(existing ? (existing.priceBasis ? { priceBasis: existing.priceBasis } : {}) : { priceBasis: "raw" as const }),
    ...(existing?.phase ? { phase: existing.phase } : {}),
    ...(existing?.hasSeenFuture !== undefined ? { hasSeenFuture: existing.hasSeenFuture } : {}),
    decisionId: ownerId ?? "global",
    timeframe,
    cursor: replay.cursor,
    executionCursor: replay.executionCursor,
    candles: candles.map((candle) => ({ ...candle, tradingDates: candle.tradingDates ? [...candle.tradingDates] : undefined })),
    drawings: cloneDrawings(drawings),
    viewport: { ...capture.viewport, logicalRange: capture.viewport.logicalRange ? { ...capture.viewport.logicalRange } : null },
    imageDataUrl: capture.imageDataUrl,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  }, existing?.exportTextOrder);
}

export function snapshotEditBoundary(
  snapshot: RecallSnapshot,
  replay: RecallReplayCursor,
  currentExecutions: readonly TradeExecution[],
  liveMarketCursor: string | undefined,
): { replay: RecallReplayCursor; exposesFuture: boolean } {
  // Phase snapshots and full-history replay use the saved boundary. Legacy
  // snapshots in step replay are limited to the current market cutoff.
  const snapshotUsesOwnBoundary = Boolean(snapshot.phase || replay.mode === "history");
  const snapshotKnowledgeCursor = snapshotUsesOwnBoundary ? snapshot.cursor : replay.cursor;
  const snapshotCandles = snapshotUsesOwnBoundary
    ? snapshot.candles
    : liveMarketCursor ? revealableCandlesThroughCursor(snapshot.candles, liveMarketCursor) : [];
  const snapshotExecutionCursor = snapshotUsesOwnBoundary
    ? snapshot.executionCursor
    : replay.executionCursor;
  const currentKnowledge = replay.revealedCandles.at(-1);
  const exposesLaterCandles = snapshotCandles.some((candle) =>
    !currentKnowledge || Date.parse(candleKnowledgeAt(candle)) > Date.parse(candleKnowledgeAt(currentKnowledge)));
  const exposesLaterExecutions = executionBoundaryForCursor(currentExecutions, snapshotExecutionCursor)
    > executionBoundaryForCursor(currentExecutions, replay.executionCursor);
  const snapshotReplay: RecallReplayCursor = {
    cursor: snapshotKnowledgeCursor,
    executionCursor: snapshotExecutionCursor,
    mode: "replay",
    revealedCandleCursor: snapshotCandles.at(-1) ? candleKnowledgeAt(snapshotCandles.at(-1)!) : null,
    revealedCandles: snapshotCandles,
    revealedExecutions: visibleRecallExecutions(currentExecutions, snapshotExecutionCursor, snapshotKnowledgeCursor),
    currentCandle: snapshotCandles.at(-1),
  };
  return {
    replay: snapshotReplay,
    exposesFuture: Boolean(snapshot.hasSeenFuture || snapshot.phase === "post-review" || exposesLaterCandles || exposesLaterExecutions),
  };
}

export function saveDecisionSnapshot(
  document: RecallDocument,
  snapshot: RecallSnapshot,
  episode: TradeEpisode,
  previous?: RecallSnapshot,
): RecallDocument {
  const next = previous
    ? updateRecallSnapshot(document, snapshot)
    : retainRecallSnapshot(document, snapshot);
  return touchRecallDraft(freezeRecallSnapshotBundle(next, snapshot.id, {
    bundleId: `bundle-${crypto.randomUUID()}`,
    retainedAt: nowIso(),
    episode,
    ...(previous ? { sourceBundleId: previous.retainedBundleId ?? null } : {}),
  }));
}
