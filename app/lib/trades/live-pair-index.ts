import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import { DEFAULT_SHARED_SCOPE, sharedScopeMatchesEpisode } from "../reviews/shared-scope";
import type { LiveIndexCounts } from "../storage/live-index-contract";
import type { StorageBootstrap } from "../storage/sqlite-contracts";
import type { TradeEpisodeMetrics } from "./episode-metrics";
import { buildTradeEpisodes } from "./episodes";
import { buildInstrumentTradeSummaries, type InstrumentTradeSummary } from "./instruments";
import { projectTradeLibraryInstrument, tradeLibraryFactsForPairs, type EntryFacts, type TradeLibraryEntry } from "./library";
import {
  decodeGroup, evidenceRows, inputOrder,
  type FillRef, type LivePairIndex, type MetricValues, type PairGroup,
} from "./live-pair-binding";
import { displayTradeNature } from "./trading-nature";
import type { TradeEpisode, TradeExecution } from "./types";

export type { LivePairIndex };
export type LivePreparedGroup = {
  summary: InstrumentTradeSummary;
  pairs: TradeEpisode[];
  entries: TradeLibraryEntry[];
  group: PairGroup;
};
type Input = Pick<StorageBootstrap, "executions" | "importHistory">;

function packMetrics(m: TradeEpisodeMetrics): MetricValues {
  const values: MetricValues = [m.buyCount, m.sellCount, m.boughtQuantity, m.soldQuantity,
    m.grossExposure, m.fees, m.realizedPnl, m.unrealizedPnl, m.netPnl, m.returnPercent, m.holdingMilliseconds];
  if (m.pnlAvailable === false) values.push(false);
  return values;
}

function encodeGroup(summary: InstrumentTradeSummary, pairs: TradeEpisode[], facts: EntryFacts[]): PairGroup {
  const input = summary.executions;
  const offsets = new Map(input.map((e, i) => [e.id, i]));
  if (offsets.size !== input.length) throw Error("Duplicate live input ID");
  const { positions, events } = evidenceRows(input);
  const fill = (e: TradeExecution): FillRef => {
    const part = e.id.match(/:(close|reverse)$/);
    const offset = offsets.get(e.id) ?? (part ? offsets.get(e.id.slice(0, -part[0].length)) : undefined);
    if (offset === undefined) throw Error("Missing live source fill");
    const original = input[offset];
    const ref: Exclude<FillRef, number> = { at: offset };
    if (original.id !== e.id && part) ref.part = [part[1] as "close" | "reverse", e.quantity, e.fee];
    const { openingPosition, statementPositions, positionEvents } = e.source;
    if (openingPosition !== original.source.openingPosition ||
        !isDeepStrictEqual(statementPositions, original.source.statementPositions) ||
        !isDeepStrictEqual(positionEvents, original.source.positionEvents)) {
      ref.evidence = {};
      if (openingPosition) ref.evidence.opening = positions.indexOf(openingPosition);
      if (statementPositions) ref.evidence.positions = statementPositions.map(p => positions.indexOf(p));
      if (positionEvents) ref.evidence.events = positionEvents.map(event => {
        const i = events.indexOf(event);
        return i < 0 ? event : i; // A gift confirmation may augment the broker event.
      });
    }
    return ref.part || ref.evidence ? ref : offset;
  };

  const metrics = new Map(facts.flatMap(f => f.episodes.map(item => [item.episode, item.metrics] as const)));
  const pairOffsets = new Map(pairs.map((episode, i) => [episode, i]));
  return {
    instrument: summary.instrument.id, order: inputOrder(input),
    pairs: pairs.map(episode => {
      const { instrument, accountId, accountLabel, executions, ...header } = episode;
      // A statement can open the episode on a different template than its first fill.
      const template = input.findIndex(e => e.accountId === accountId && e.accountLabel === accountLabel &&
        (e.instrument === instrument || isDeepStrictEqual(e.instrument, instrument)));
      return [header, template, executions.map(fill), packMetrics(metrics.get(episode)!)];
    }),
    entries: facts.map(({ executions, episodes, ...entry }) => ({
      ...entry, executions: executions.map(e => offsets.get(e.id)!),
      episodes: episodes.map(item => pairOffsets.get(item.episode)!),
    })),
  };
}

// Keep an independent seal until the asynchronous publisher checks its handoff.
// Validation of the generated DTO must not run the pairing algorithm a second time.
const checked = new WeakMap<LivePairIndex, string>();
function seal(input: Input, index: LivePairIndex, counts: LiveIndexCounts) {
  return createHash("sha256").update(JSON.stringify([input.executions, input.importHistory, index,
    counts.executionCount, counts.instrumentCount, counts.episodeCount, counts.holdingCount])).digest("hex");
}

export function prepareLivePairIndex(input: Input): {
  index: LivePairIndex; counts: LiveIndexCounts; effective: TradeExecution[]; prepared: LivePreparedGroup[];
} {
  const rows = input.executions.filter(e => e.source.platform !== "demo");
  const effective = applyMonthlyHistoryEvidence(rows, selectMonthlyEvidenceHistory(input.importHistory));
  const counts = {
    executionCount: rows.filter(e => displayTradeNature(e) === "live").length,
    instrumentCount: 0, episodeCount: 0, holdingCount: 0,
  };
  const prepared = buildInstrumentTradeSummaries(effective).map(summary => {
    const pairs = buildTradeEpisodes(summary.executions);
    const facts = tradeLibraryFactsForPairs(summary, pairs);
    const entries = projectTradeLibraryInstrument(facts, summary.instrument, undefined, "not-requested", {}, {});
    const live = entries.flatMap(entry => entry.episodes.filter(({ episode }) =>
      sharedScopeMatchesEpisode(entry, episode, DEFAULT_SHARED_SCOPE)));
    if (live.length) counts.instrumentCount++;
    counts.episodeCount += live.length;
    if (live.some(({ episode }) => episode.status === "open")) counts.holdingCount++;

    const group = encodeGroup(summary, pairs, facts);
    const decoded = decodeGroup(summary, JSON.parse(JSON.stringify(group)));
    if (!isDeepStrictEqual(decoded.pairs, pairs) || !isDeepStrictEqual(decoded.facts, facts)) {
      throw Error("Live index failed episode and metric round trip");
    }
    return { summary, pairs, entries, group };
  });
  const index = { groups: prepared.map(item => item.group) };
  checked.set(index, seal(input, index, counts));
  return { index, counts, effective, prepared };
}

export function validateLivePairIndex(input: Input, index: LivePairIndex, counts: LiveIndexCounts, originalIndex = index): void {
  const expected = checked.get(originalIndex);
  if (!expected) {
    const baseline = prepareLivePairIndex(input);
    if (isDeepStrictEqual(baseline.index, index) && isDeepStrictEqual(baseline.counts, counts)) return;
  }
  if (!expected || seal(input, index, counts) !== expected) {
    throw Error("Live index changed before publication");
  }
}
