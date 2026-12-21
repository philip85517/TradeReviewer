import Decimal from "decimal.js";
import type { DailyCandleRecord } from "../market/contracts";
import type { MarketProjection } from "../market/library-market-client";
import type { MarketDataSyncStatus } from "../market/sync-status";
import type { RecallReviewSummary } from "../recall/summary";
import { overlayStoredInstrumentMetadata } from "../reviews/instrument-display-overlay";
import { summarizeLibraryAssessments, type LibraryFxSnapshot } from "../reviews/library-performance";
import { calculateRMultiple } from "../reviews/review-metrics";
import { reviewState } from "../reviews/review-queue";
import type { GlobalEpisodeFact } from "../reviews/trading-room-global-entries";
import type { EpisodeReviewRecord } from "../reviews/types";
import type { StoredInstrument } from "../storage/sqlite-contracts";
import { compareTradeLibraryEntries, holdingQuoteFromCandle, markIndexedHolding, projectTradeLibraryInstrument, revalueTradeLibraryInstrumentFacts, selectTradeLibraryMarket } from "./library";
import type { LiveDetail, LiveDirectory } from "./live-directory";
import { takeEffective } from "./live-effective";
import { decodeGroup } from "./live-pair-binding";
import type { Instrument } from "./types";

type Inputs = {
  metadata: StoredInstrument[];
  reviews: Record<string, EpisodeReviewRecord>;
  recalls: Record<string, RecallReviewSummary>;
  fx?: LibraryFxSnapshot;
  projections?: ReadonlyMap<string, MarketProjection>;
  candles?: Record<string, DailyCandleRecord[]>;
  statuses?: Record<string, MarketDataSyncStatus>;
};
function market(input: Inputs, instrument: Instrument) {
  const projected = input.projections?.get(instrument.id);
  return projected
    ? { holdingCandle: projected.holding ?? undefined, latestCandle: projected.latest ?? undefined }
    : selectTradeLibraryMarket(instrument, input.candles?.[instrument.id] ?? []);
}

type SourceRow = LiveDirectory["rows"][number];
type Candle = DailyCandleRecord | undefined;
type StockCache = Map<number[], ReturnType<typeof summarizeLibraryAssessments> | undefined>;
const valuation = Symbol("directory valuation");

function valueRow(row: SourceRow, candle: Candle, review: EpisodeReviewRecord | undefined, instrument: Instrument) {
  const mark = row.holding ? markIndexedHolding(row.holding, candle) : undefined;
  const quote = mark && row.assessment.scope.tradeNature !== "simulation" && mark.metrics.pnlAvailable !== false &&
    mark.metrics.unrealizedPnl !== null ? holdingQuoteFromCandle(candle, instrument) : undefined;
  return {
    assessment: mark ? {
      ...row.assessment,
      unrealizedPnl: mark.metrics.pnlAvailable === false ? null : mark.metrics.unrealizedPnl,
      ...(quote ? { holdingQuote: quote } : {}),
    } : row.assessment,
    valuationNote: mark?.valuationNote,
    rMultiple: calculateRMultiple(mark?.metrics ?? row, review?.plan.plannedRiskAmount ?? ""),
  };
}

type ValuedRow = ReturnType<typeof valueRow>;
function stockValues(members: ValuedRow[]) {
  const rs = members.map(item => item.rMultiple);
  return {
    cumulativeR: rs.every(r => r !== null) ? rs.reduce((total, r) => total.plus(r), new Decimal(0)).toString() : null,
    notes: [...new Set(members.flatMap(item => item.valuationNote ? [item.valuationNote] : []))],
  };
}

function performanceFor(rows: ValuedRow[], fx: Inputs["fx"], cache: StockCache) {
  return (indices: number[]) => {
    const cached = cache.get(indices);
    if (cached) return cached;
    const summary = summarizeLibraryAssessments(indices.map(i => rows[i].assessment), fx, "CNY");
    // Only publication-owned stock arrays have a stable membership and order.
    if (cache.has(indices)) cache.set(indices, summary);
    return summary;
  };
}

export function projectLiveDirectory(directory: LiveDirectory, input: Inputs) {
  const instruments = overlayStoredInstrumentMetadata(directory.instruments, input.metadata);
  const global: GlobalEpisodeFact[] = [];
  const prices = new Map<number, Candle>();
  const rows = directory.rows.map(row => {
    const { instrument } = instruments[row.instrument];
    const review = input.reviews[row.episodeId];
    const recall = input.recalls[row.episodeId];
    const state = reviewState({ review, recallReview: recall?.episodeId === row.episodeId ? recall : undefined });
    global.push({ instrument, episodeId: row.episodeId, status: row.status, pending: state === "pending",
      startedAt: row.startedAt, endedAt: row.endedAt, dataIssue: row.dataIssue });
    if (row.holding && !prices.has(row.instrument)) {
      const candle = market(input, instrument).holdingCandle;
      prices.set(row.instrument, candle && { ...candle });
    }
    return { instrument, episodeId: row.episodeId, accountId: row.accountId, state,
      closeDate: row.closeDate, metrics: row.metrics,
      ...valueRow(row, prices.get(row.instrument), review, instrument), tags: review?.confirmedTagIds ?? [] };
  });
  const pending: typeof rows = [];
  const holdings: { index: number; position: number; pendingIndex: number }[] = [];
  const ordered = directory.order.map((index, position) => {
    const row = rows[index];
    const pendingIndex = row.state === "pending" ? pending.push(row) - 1 : -1;
    if (directory.rows[index].holding) holdings.push({ index, position, pendingIndex });
    return row;
  });
  const cache: StockCache = new Map();
  const stockPositions = new Map<number, number>();
  const performance = performanceFor(rows, input.fx, cache);
  const stocks = directory.stocks.map((stock, position) => {
    if (prices.has(stock.instrument)) stockPositions.set(stock.instrument, position);
    cache.set(stock.rows, undefined);
    const members = stock.rows.map(i => rows[i]);
    return {
      ...stock, instrument: instruments[stock.instrument].instrument,
      ...stockValues(members),
      reviewedCount: members.filter(item => item.state === "completed").length,
      confirmedTagIds: [...new Set(members.flatMap(item => item.tags))],
    };
  });
  return { instruments, global, ordered, stocks, performance, fillPage: directory.fillPage, summary: performance(directory.order),
    pending, [valuation]: { rows, holdings, prices, stockPositions, cache },
    reviewedCount: ordered.filter(row => row.state === "completed").length,
    accounts: directory.accounts, markets: directory.markets, sort: directory.sort };
}
export type LiveDirectoryModel = ReturnType<typeof projectLiveDirectory>;

function samePrice(a: Candle, b: Candle) {
  return a === b || (!!a && !!b && a.instrumentId === b.instrumentId && a.currency === b.currency &&
    a.adjustmentMode === b.adjustmentMode && a.tradingDate === b.tradingDate && a.close === b.close && a.provider === b.provider);
}

/** The selector owns the directory, review, metadata and FX identity boundary. */
export function revalueLiveDirectory(directory: LiveDirectory, model: LiveDirectoryModel, input: Inputs): LiveDirectoryModel {
  const previous = model[valuation];
  const changed = new Map<number, Candle>();
  previous.prices.forEach((price, id) => {
    const candle = market(input, model.instruments[id].instrument).holdingCandle;
    if (!samePrice(price, candle)) changed.set(id, candle && { ...candle });
  });
  if (!changed.size) return model;

  const rows = previous.rows.slice();
  const ordered = model.ordered.slice();
  const pending = model.pending.slice();
  for (const { index, position, pendingIndex } of previous.holdings) {
    const row = directory.rows[index];
    if (!changed.has(row.instrument)) continue;
    const next = { ...rows[index], ...valueRow(row, changed.get(row.instrument), input.reviews[row.episodeId], model.instruments[row.instrument].instrument) };
    rows[index] = ordered[position] = next;
    if (pendingIndex >= 0) pending[pendingIndex] = next;
  }
  const stocks = model.stocks.slice();
  const cache = new Map(previous.cache);
  const prices = new Map(previous.prices);
  changed.forEach((candle, id) => {
    prices.set(id, candle);
    const position = previous.stockPositions.get(id);
    if (position === undefined) return;
    const stock = stocks[position];
    stocks[position] = { ...stock, ...stockValues(stock.rows.map(i => rows[i])) };
    cache.set(stock.rows, undefined);
  });
  const performance = performanceFor(rows, input.fx, cache);
  const { open } = performance(previous.holdings.map(item => item.index));
  return { ...model, ordered, pending, stocks, performance, summary: { ...model.summary, open },
    [valuation]: { ...previous, rows, prices, cache } };
}

// Only a fresh single-use detail response is consumed. There is deliberately
// no publication of raw imports or write authority in this read-only path.
export function decodeLiveDetail(detail: LiveDetail, target: Instrument) {
  const { header, effective, group } = detail;
  if (header.instrument.id !== target.id || header.instrument.market !== target.market) throw Error("Wrong instrument");
  const summary = { ...header, executions: takeEffective(effective) };
  return { summary, ...decodeGroup(summary, group) };
}

export function projectLiveDetail(facts: ReturnType<typeof decodeGroup>["facts"], target: Instrument, input: Inputs) {
  const { holdingCandle, latestCandle } = market(input, target);
  const entries = projectTradeLibraryInstrument(holdingCandle ? revalueTradeLibraryInstrumentFacts(facts, holdingCandle) : facts,
    target, latestCandle, input.statuses?.[target.id] ?? "not-requested", input.reviews, input.recalls, holdingCandle);
  return entries.sort(compareTradeLibraryEntries);
}

export function takeLiveDetail(detail: LiveDetail, target: Instrument, input: Inputs) {
  const decoded = decodeLiveDetail(detail, target);
  return { ...decoded, entries: projectLiveDetail(decoded.facts, target, input) };
}
