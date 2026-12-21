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
  const offsets = new Map<string, number>();
  for (let i = 0; i < input.length; i++) offsets.set(input[i].id, i);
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

  const metrics = new Map<TradeEpisode, TradeEpisodeMetrics>();
  for (const fact of facts) {
    for (const item of fact.episodes) metrics.set(item.episode, item.metrics);
  }
  const pairOffsets = new Map<TradeEpisode, number>();
  for (let i = 0; i < pairs.length; i++) pairOffsets.set(pairs[i], i);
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

// Public callers keep mutable objects, so their handoff requires a digest.
// A worker owns its SQLite rows and can instead protect the validated graph.
type WorkerHandoff = { input: Input; counts: LiveIndexCounts };
const checked = new WeakMap<LivePairIndex, string | WorkerHandoff>();

// Only for acyclic, enumerable data from SQLite and our own generated
// records. Check JSON stability during the same walk. A conversion such
// as -0 to 0 needs the original round-trip check for the affected group.
// Always finish freezing the graph, even after finding such a value.
function freezeWorkerGraph(value: unknown, checkJson = true): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value) && !Object.is(value, -0);
  if (typeof value !== "object") return false;
  let stable = !("toJSON" in value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!freezeWorkerGraph(value[i], checkJson)) stable = false;
    }
  } else {
    if (checkJson && (Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length)) stable = false;
    for (const key in value) {
      if (Object.hasOwn(value, key) && !freezeWorkerGraph((value as Record<string, unknown>)[key], checkJson)) stable = false;
    }
  }
  Object.freeze(value);
  return stable;
}

function hasJsonHook(): boolean {
  return "toJSON" in Object.prototype || "toJSON" in Array.prototype;
}

// Seal the exact first two publication lines. The handoff seal is private
// to this process, independent of the database's publication digest.
function publicationLines(input: Input, index: LivePairIndex) {
  return [
    JSON.stringify({ importHistory: input.importHistory, livePairIndex: index }),
    JSON.stringify({ executions: input.executions }),
  ] as const;
}

function seal(lines: ReturnType<typeof publicationLines>, counts: LiveIndexCounts) {
  return createHash("sha256").update(lines[0]).update("\n").update(lines[1]).update("\n")
    .update(JSON.stringify([counts.executionCount, counts.instrumentCount, counts.episodeCount, counts.holdingCount]))
    .digest("hex");
}

// Public callers retain their mutable inputs and the original wire check.
function jsonCheckedGroup(group: PairGroup, owned: boolean): PairGroup {
  if (owned && freezeWorkerGraph(group)) return group;
  return {
    instrument: group.instrument,
    order: group.order,
    pairs: JSON.parse(JSON.stringify(group.pairs)) as PairGroup["pairs"],
    entries: JSON.parse(JSON.stringify(group.entries)) as PairGroup["entries"],
  };
}

function prepareLivePairIndexCore(input: Input, owned: boolean): {
  index: LivePairIndex; counts: LiveIndexCounts; effective: TradeExecution[]; prepared: LivePreparedGroup[];
} {
  const rows = input.executions.filter(e => e.source.platform !== "demo");
  const monthly = selectMonthlyEvidenceHistory(input.importHistory);
  // Even with no monthly documents the projection normalizes carried evidence.
  // Only plain fills can keep their original identities unchanged.
  const plain = !monthly.length && rows.every(({ source }) =>
    !("openingPosition" in source || "statementPositions" in source ||
      "positionEvents" in source || "historyIncomplete" in source));
  const effective = plain ? rows : applyMonthlyHistoryEvidence(rows, monthly);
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
    const decoded = decodeGroup(summary, jsonCheckedGroup(group, owned));
    if (!isDeepStrictEqual(decoded.pairs, pairs)) {
      throw Error("Live index failed episode and metric round trip");
    }
    // A single group compares the entire execution set at once. Keep
    // the direct check for smaller, independently decoded groups.
    if (summary.executions.length === effective.length) {
      // The decoded facts are private to this check.
      // Substitute by actual reference, never by fact position. Unrecognized
      // references still receive the full structural comparison below.
      const originals = new Map<TradeEpisode, TradeEpisode>();
      for (let i = 0; i < pairs.length; i++) originals.set(decoded.pairs[i], pairs[i]);
      for (const fact of decoded.facts) {
        for (const item of fact.episodes) {
          const original = originals.get(item.episode);
          if (original) item.episode = original;
        }
      }
    }
    if (!isDeepStrictEqual(decoded.facts, facts)) {
      throw Error("Live index failed episode and metric round trip");
    }
    return { summary, pairs, entries, group };
  });
  const index = { groups: prepared.map(item => item.group) };
  return { index, counts, effective, prepared };
}

export function prepareLivePairIndex(input: Input) {
  const result = prepareLivePairIndexCore(input, false);
  checked.set(result.index, seal(publicationLines(input, result.index), result.counts));
  return result;
}

/** Takes ownership of a private SQLite snapshot. Never pass caller-owned rows. */
export function prepareLivePairIndexForWorker(input: Input) {
  if (hasJsonHook()) return prepareLivePairIndex(input);
  const result = prepareLivePairIndexCore(input, true);
  freezeWorkerGraph(input, false);
  // Each group was frozen before decoding. Seal the two outer containers.
  Object.freeze(result.index.groups);
  Object.freeze(result.index);
  Object.freeze(result.counts);
  checked.set(result.index, { input, counts: result.counts });
  return result;
}

export function validateLivePairIndex(input: Input, index: LivePairIndex, counts: LiveIndexCounts, originalIndex = index) {
  const expected = checked.get(originalIndex);
  if (typeof expected === "object") {
    if (originalIndex !== index || expected.input !== input || expected.counts !== counts || hasJsonHook()) {
      throw Error("Live index changed before publication");
    }
    return publicationLines(input, index);
  }
  const lines = publicationLines(input, index);
  if (!expected) {
    const baseline = prepareLivePairIndex(input);
    if (isDeepStrictEqual(baseline.index, index) && isDeepStrictEqual(baseline.counts, counts)) return lines;
  }
  if (!expected || seal(lines, counts) !== expected) {
    throw Error("Live index changed before publication");
  }
  return lines;
}
