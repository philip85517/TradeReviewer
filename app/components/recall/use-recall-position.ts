import { useEffect, useMemo } from "react";
import { candleKnowledgeAt, type Candle } from "../../lib/market/types";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import { calculateRecallActualMetrics, createRecallActualMetricsSlot } from "../../lib/recall/actual-metrics";
import { projectRecallSplitUnits } from "../../lib/recall/split-valuation";
import { nowIso } from "./recall-draft";
import type { RecallDocument, RecallPhase, RecallRetainedBundle, RecallSnapshot } from "../../lib/recall/types";
import { executionBoundaryForCursor, orderedRecallExecutions, visibleRecallExecutions, type RecallReplayCursor } from "../../lib/replay/recall-replay";
import { createOrdinaryPositionLedgerSlot } from "../../lib/replay/position-ledger";
import { createOrdinaryPositionWorker, ordinaryPredictionData } from "../../lib/replay/ordinary-position-worker";
import { tradeNatureOf, type TradeEpisode, type TradeExecution } from "../../lib/trades/types";
import type { useRecallReplaySource } from "./use-recall-replay-source";
import type { useEvidenceSummary } from "./use-evidence-summary";

type EvidenceSummary = ReturnType<typeof useEvidenceSummary>;

// Only read the two source formats from executions visible in this replay or capture.
function latestSourceReport(executions: TradeExecution[]) {
  for (let i = executions.length - 1; i >= 0; i--) {
    const { source } = executions[i];
    const { sourceReport, simulationReport, simulationRunId } = source;
    if (sourceReport) return { ...sourceReport, simulationRunId, currency: undefined };
    if (source.simulationRole !== "exit" || !simulationReport) continue;
    const netPnl = simulationReport["净损益 CNY"];
    const returnPercent = simulationReport["回报 %"];
    const durationBars = simulationReport["持续时间（K线）"];
    if ([netPnl, returnPercent, durationBars].every(value => value?.trim() && Number.isFinite(Number(value)))) {
      return { netPnl, returnPercent, durationBars, simulationRunId, currency: "CNY" };
    }
  }
}

// Each publication gets fresh caches. Start a worker only when an idle prediction is eligible.
function createPositionCache(episode: TradeEpisode, generation: object | undefined) {
  const owner = generation ? { generation, executions: episode.executions } : undefined;
  let worker: ReturnType<typeof createOrdinaryPositionWorker> | undefined;
  return {
    metrics: createRecallActualMetricsSlot(),
    ledger: createOrdinaryPositionLedgerSlot(),
    owner,
    get worker() { return worker; },
    startPrediction() {
      if (owner) worker ??= createOrdinaryPositionWorker(owner);
      return worker;
    },
    dispose() {
      worker?.dispose();
      worker = undefined;
    },
  };
}

export type UseRecallEvidenceArgs = {
  document?: RecallDocument | null;
  editingSnapshotId: string | null;
  episode: TradeEpisode;
};

export function useRecallEvidence({ document, editingSnapshotId, episode }: UseRecallEvidenceArgs) {
  const viewedSnapshot = document?.snapshots.find(snapshot => snapshot.id === editingSnapshotId);
  const viewedBundle = document?.retainedBundles?.find(bundle => bundle.id === viewedSnapshot?.retainedBundleId);
  const missingCapture = Boolean(editingSnapshotId && !viewedBundle);
  const displayEpisode = useMemo<TradeEpisode>(() => {
    if (!editingSnapshotId) return episode;
    // Labels are omitted from retained evidence. Never merge in live financial facts.
    if (!viewedBundle) return { ...episode, executions: [] };
    const { payload } = viewedBundle.executionEvidence;
    return {
      ...payload.episode,
      accountLabel: episode.accountLabel,
      instrument: { ...payload.episode.instrument, name: episode.instrument.name },
      executions: payload.executions.map(fill => ({
        ...fill, accountLabel: episode.accountLabel, instrument: { ...fill.instrument, name: episode.instrument.name },
      })),
    };
  }, [editingSnapshotId, episode, viewedBundle]);
  const directionUncertain = displayEpisode.directionKnown === false || displayEpisode.accuracy?.reasons.includes("ambiguous-opening");
  const entryVerb = directionUncertain ? "入场" : displayEpisode.direction === "short" ? "卖出" : "买入";
  const preEntryLabel = `${entryVerb}前判断`;

  return {
    viewedSnapshot,
    viewedBundle,
    missingCapture,
    displayEpisode,
    directionUncertain,
    entryVerb,
    preEntryLabel,
  } as const;
}

export type UseRecallPositionArgs = {
  allCandles: Candle[];
  chartCandles: Candle[];
  currentExecutions: TradeExecution[];
  displayEpisode: TradeEpisode;
  document?: RecallDocument | null;
  editingSnapshotId: string | null;
  episode: TradeEpisode;
  evidencePublication?: RecallEvidencePublication;
  evidenceSummary: EvidenceSummary;
  eventReplaySource: ReturnType<typeof useRecallReplaySource>["eventReplaySource"];
  historyMode: boolean;
  missingCapture: boolean;
  phase: RecallPhase;
  replay: RecallReplayCursor | null;
  snapshotCandles: Candle[] | null;
  snapshotEdit?: RecallSnapshot;
  directionUncertain: boolean | undefined;
  viewedBundle?: RecallRetainedBundle;
};

export function useRecallPosition({
  allCandles,
  chartCandles,
  currentExecutions,
  displayEpisode,
  document,
  editingSnapshotId,
  episode,
  evidencePublication,
  evidenceSummary,
  eventReplaySource,
  historyMode,
  missingCapture,
  phase,
  replay,
  snapshotCandles,
  snapshotEdit,
  directionUncertain,
  viewedBundle,
}: UseRecallPositionArgs) {
  const chartExecutions = useMemo(() => {
    if (!snapshotEdit) return replay?.mode === "history"
      ? orderedRecallExecutions(currentExecutions)
      : replay?.revealedExecutions ?? [];
    if (snapshotEdit.phase === "pre-entry") return [];
    const retained = visibleRecallExecutions(displayEpisode.executions, snapshotEdit.executionCursor, snapshotEdit.cursor);
    if (snapshotEdit.phase) return retained;
    // Phase-less captures also obey the live replay's narrower knowledge boundary.
    const known = new Set(replay?.revealedExecutions.map(fill => fill.id));
    return retained.filter(fill => known.has(fill.id));
  }, [currentExecutions, displayEpisode, replay?.mode, replay?.revealedExecutions, snapshotEdit]);
  // The chart uses positionEffect to label opens and closes. Keep the original
  // executions for evidence and accounting even when the episode disputes it.
  const markerExecutions = useMemo(() => directionUncertain
    ? chartExecutions.map(fill => fill.source.positionEffect
      ? { ...fill, source: { ...fill.source, positionEffect: undefined } }
      : fill)
    : chartExecutions, [chartExecutions, directionUncertain]);
  const latestCandle = chartCandles.at(-1);
  const evidenceDigest = evidenceSummary.status === "ready" && evidenceSummary.executionCount === episode.executions.length ? evidenceSummary.digest : undefined;
  const positionGeneration = evidencePublication?.tokenFor(episode) ? evidencePublication.generation : undefined;
  const cache = useMemo(() => createPositionCache(episode, positionGeneration), [episode, positionGeneration]);
  const actualMetrics = useMemo(() => {
    if (editingSnapshotId) return viewedBundle?.actualMetrics ?? null;
    // Older ambiguous episodes lack the direction flag required by the metrics panel.
    if (directionUncertain && episode.directionKnown !== false) return null;
    if (!document || !replay || evidenceDigest === undefined) return null;
    const linked = new Set(document.planAssociations?.filter(link => link.status === "linked").map(link => link.planId));
    const versions = (document.plans?.versions ?? []).filter(version => linked.has(version.planId)
      && Date.parse(version.knowledgeCutoff.cursor) <= Date.parse(replay.cursor)
      && executionBoundaryForCursor(episode.executions, version.knowledgeCutoff.executionCursor)
        <= executionBoundaryForCursor(episode.executions, replay.executionCursor));
    const input = {
      episode, decisions: document.decisions, planVersions: versions,
      riskBaselines: (document.plans?.riskBaselines ?? []).filter(baseline => versions.some(version => version.id === baseline.planVersionId)),
      context: { phase, cursor: replay.cursor, executionCursor: replay.executionCursor },
      ...(latestCandle ? { mark: { price: String(latestCandle.close), time: candleKnowledgeAt(latestCandle), priceBasis: "raw" as const } } : {}),
      source: { documentRevision: document.revision, evidenceDigest, computedAt: nowIso() },
    };
    return positionGeneration ? cache.metrics.read(input, { generation: positionGeneration, episode }) : calculateRecallActualMetrics(input);
  }, [document, editingSnapshotId, episode, latestCandle, phase, replay, viewedBundle, evidenceDigest, positionGeneration, directionUncertain, cache]);
  const positionProjection = useMemo(() => projectRecallSplitUnits(
    chartExecutions, snapshotEdit?.cursor ?? replay?.cursor,
    latestCandle ? { price: String(latestCandle.close), time: candleKnowledgeAt(latestCandle) }
      : chartExecutions.at(-1) ? { price: chartExecutions.at(-1)!.price, time: chartExecutions.at(-1)!.executedAt } : undefined,
  ), [chartExecutions, latestCandle, replay?.cursor, snapshotEdit?.cursor]);
  useEffect(() => () => cache.dispose(), [cache]);
  useEffect(() => {
    cache.worker?.invalidate();
    if (!positionGeneration || !evidencePublication || !replay || !document || editingSnapshotId || snapshotCandles || historyMode || replay.mode !== "replay" || phase === "post-review" || replay.revealedCandles.length >= allCandles.length) return;
    let cancelled = false;
    const predict = () => {
      if (cancelled || !evidencePublication.tokenFor(episode)) return;
      try {
        if (!ordinaryPredictionData(allCandles) || !ordinaryPredictionData(replay)) return;
        const controller = cache.startPrediction();
        if (!controller?.eligible) return;
        const next = eventReplaySource().revealBar(replay);
        if (next === replay) return;
        const candle = next.revealedCandles.at(-1);
        const lastExecution = next.revealedExecutions.at(-1);
        const projected = projectRecallSplitUnits(next.revealedExecutions, next.cursor,
          candle ? { price: String(candle.close), time: candleKnowledgeAt(candle) }
            : lastExecution ? { price: lastExecution.price, time: lastExecution.executedAt } : undefined);
        controller.prepare({ executions: projected.executions, visibleExecutionIds: next.revealedExecutions.map(execution => execution.id), cursor: next.cursor, markPrice: projected.markPrice ?? "0" });
      } catch { /* Prediction cannot alter the real action's synchronous error. */ }
    };
    const idle = typeof window.requestIdleCallback === "function";
    const schedule = idle ? window.requestIdleCallback(predict) : window.setTimeout(predict, 0);
    return () => { cancelled = true; if (idle) window.cancelIdleCallback(schedule); else window.clearTimeout(schedule); cache.worker?.invalidate(); };
  }, [positionGeneration, evidencePublication, episode, replay, document, editingSnapshotId, snapshotCandles, historyMode, phase, allCandles, cache, eventReplaySource]);
  const position = useMemo(
    () => {
      const input = {
        executions: positionProjection.executions,
        episode: displayEpisode,
        markPrice: positionProjection.markPrice ?? "0",
        cursor: snapshotEdit?.cursor ?? replay?.cursor,
        visibleExecutionIds: chartExecutions.map(execution => execution.id),
      };
      const owner = editingSnapshotId ? undefined : cache.owner;
      const predicted = owner && input.cursor && !snapshotEdit && !snapshotCandles && !historyMode && phase !== "post-review" && replay?.mode === "replay"
        ? cache.worker?.read({ ...input, cursor: input.cursor }, owner) : undefined;
      const value = predicted ?? cache.ledger.read(input, owner);
      return positionProjection.markPrice === null && positionProjection.executions.length
        ? { ...value, ...(positionProjection.reason ? { quantityKnown: false as const, costKnown: false as const } : {}), accuracy: { pnl: "unavailable" as const, reasons: [...(value.accuracy?.reasons ?? []), positionProjection.reason ?? "price-basis-mismatch"] } }
        : value;
    },
    [chartExecutions, positionProjection, replay?.cursor, replay?.mode, snapshotEdit, snapshotCandles, historyMode, phase, cache, displayEpisode, editingSnapshotId],
  );
  const tradeNature = episode.tradeNature ?? (currentExecutions[0] ? tradeNatureOf(currentExecutions[0]) : "unknown");
  const visibleSourceReport = tradeNature === "simulation" ? latestSourceReport(chartExecutions) : undefined;
  const simulationRunId = visibleSourceReport?.simulationRunId ?? chartExecutions.at(-1)?.source.simulationRunId
    ?? episode.simulationRunId ?? currentExecutions.find((execution) => tradeNatureOf(execution) === "simulation")?.source.simulationRunId;
  const pnlAvailable = !missingCapture && !directionUncertain && !position.accuracy;
  const disputedBalance = position.accuracy?.reasons.includes("position-gap") && chartExecutions.some(execution => {
    if (execution.executedAt.length !== 10) return false;
    const balances = execution.source.statementPositions?.filter(p => p.phase === "closing" && p.date === execution.executedAt);
    return balances?.length && balances.every(p => p.source.some(fragment => fragment.role === "transaction-position"));
  });
  const quantityAvailable = !missingCapture && !directionUncertain && !disputedBalance && position.quantityKnown !== false &&
    !position.accuracy?.reasons.some((reason) => ["ambiguous-opening", "ambiguous-event-order", "history-incomplete"].includes(reason));

  return {
    chartExecutions,
    markerExecutions,
    latestCandle,
    actualMetrics,
    positionProjection,
    position,
    tradeNature,
    simulationRunId,
    pnlAvailable,
    quantityAvailable,
    visibleSourceReport,
  };
}
