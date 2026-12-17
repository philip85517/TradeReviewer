import type { StatementEvent, StatementPosition } from "../import/monthly-statement";
import type { TradeEpisodeMetrics } from "./episode-metrics";
import type { InstrumentTradeSummary } from "./instruments";
import type { EntryFacts } from "./library";
import type { TradeEpisode, TradeExecution } from "./types";

// Offsets are local to one instrument's chronological input. A reversal and
// episode-bounded statement evidence are the only changes to a source fill.
export type FillRef = number | {
  at: number;
  part?: ["close" | "reverse", string, string];
  evidence?: { opening?: number; positions?: number[]; events?: (number | StatementEvent)[] };
};

export type MetricValues = [
  number, number, string, string, string, string, string,
  string | null, string | null, string | null, number | null, false?,
];

export type PairGroup = {
  instrument: string;
  order: number;
  pairs: [Omit<TradeEpisode, "executions" | "instrument" | "accountId" | "accountLabel">,
    number, FillRef[], MetricValues][];
  entries: (Omit<EntryFacts, "executions" | "episodes"> & { executions: number[]; episodes: number[] })[];
};
export type LivePairIndex = { groups: PairGroup[] };

type Bound = { pairs: TradeEpisode[]; facts: EntryFacts[] };
const prepared = new WeakMap<TradeExecution[], Bound>();

// The storage layer verifies the full snapshot and index digests together.
// This extra check catches client-side regrouping/reordering before using offsets.
export function inputOrder(input: TradeExecution[]) {
  let hash = 2166136261;
  for (const e of input) {
    const key = JSON.stringify([e.id, e.accountId, e.executedAt, e.side, e.price, e.quantity, e.fee, e.instrument.currency]);
    for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  }
  return hash;
}

export function evidenceRows(input: TradeExecution[]) {
  const positions: StatementPosition[] = [], events: StatementEvent[] = [];
  for (const { source } of input) {
    if (source.openingPosition) positions.push(source.openingPosition);
    if (source.statementPositions) positions.push(...source.statementPositions);
    if (source.positionEvents) events.push(...source.positionEvents);
  }
  return { positions, events };
}

function at<T>(rows: T[], index: number): T {
  if (!Number.isInteger(index) || !rows[index]) throw Error("Invalid live index reference");
  return rows[index];
}

function unpackMetrics(values: MetricValues): TradeEpisodeMetrics {
  const [buyCount, sellCount, boughtQuantity, soldQuantity, grossExposure, fees, realizedPnl,
    unrealizedPnl, netPnl, returnPercent, holdingMilliseconds, pnlAvailable] = values;
  return { ...(pnlAvailable === false ? { pnlAvailable } : {}), buyCount, sellCount,
    boughtQuantity, soldQuantity, grossExposure, fees, realizedPnl, unrealizedPnl, netPnl, returnPercent, holdingMilliseconds };
}

export function decodeGroup(summary: InstrumentTradeSummary, group: PairGroup): Bound {
  const input = summary.executions;
  if (group.instrument !== summary.instrument.id || group.order !== inputOrder(input)) throw Error("Mismatched live index");
  const { positions, events } = evidenceRows(input);
  const fill = (ref: FillRef) => {
    if (typeof ref === "number") return at(input, ref);
    const original = at(input, ref.at);
    const result = { ...original };
    if (ref.part) {
      const [suffix, quantity, fee] = ref.part;
      result.id += ":" + suffix;
      result.quantity = quantity;
      result.fee = fee;
    }
    if (ref.evidence) {
      const patch = ref.evidence;
      const source = result.source = { ...original.source };
      delete source.openingPosition;
      delete source.statementPositions;
      delete source.positionEvents;
      if (patch.opening !== undefined) source.openingPosition = at(positions, patch.opening);
      if (patch.positions) source.statementPositions = patch.positions.map(i => at(positions, i));
      if (patch.events) source.positionEvents = patch.events.map(i => typeof i === "number" ? at(events, i) : i);
    }
    return result;
  };
  const items = group.pairs.map(([header, template, refs, values]) => {
    const { instrument, accountId, accountLabel } = at(input, template);
    const executions = refs.map(fill);
    if (!executions.length || executions.some(e => e.accountId !== accountId)) throw Error("Invalid live episode");
    return { episode: { ...header, instrument, accountId, accountLabel, executions }, metrics: unpackMetrics(values) };
  });
  const facts = group.entries.map(entry => ({
    ...entry, executions: entry.executions.map(i => at(input, i)), episodes: entry.episodes.map(i => at(items, i)),
  }));
  return { pairs: items.map(item => item.episode), facts };
}

export function bindPairs(summaries: InstrumentTradeSummary[], index?: LivePairIndex): boolean {
  if (!index) return false;
  try {
    if (index.groups.length !== summaries.length) return false;
    const decoded = summaries.map((summary, i) => {
      if (!Object.isFrozen(summary.executions)) throw Error("Expected an immutable publication");
      return decodeGroup(summary, index.groups[i]);
    });
    summaries.forEach((summary, i) => prepared.set(summary.executions, decoded[i]));
    return true;
  } catch {
    return false;
  }
}

export function preparedPairs(input: TradeExecution[]) {
  return prepared.get(input)?.pairs;
}

export function preparedFacts(input: TradeExecution[]) {
  return prepared.get(input)?.facts;
}
