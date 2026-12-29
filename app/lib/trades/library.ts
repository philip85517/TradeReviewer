import { verifiedSplitBoundaries } from "../home/split-valuation-safety";
import type { RecallReviewSummary } from "../recall/summary";
import { displayTradeNature, resolvedTradeScopeKey, tradingNatureLabel } from "./trading-nature";
import Decimal from "decimal.js";

import type { DailyCandleRecord } from "../market/contracts";
import { isImmutableDailyCandles } from "../market/immutable-daily-candles";
import type { MarketDataSyncStatus } from "../market/sync-status";
import { marketTradingDate } from "../market/trading-date";
import {
  calculateRMultiple,
  episodeReviewStatus,
} from "../reviews/review-metrics";
import { REVIEW_TAG_DICTIONARY_VERSION } from "../reviews/review-tags";
import type {
  EpisodeReviewRecord,
  EpisodeReviewStatus,
} from "../reviews/types";
import {
  indexEpisodeAmounts,
  markIndexedAmounts,
  summarizeTradeEpisode,
  type IndexedEpisodeAmounts,
  type TradeEpisodeMetrics,
} from "./episode-metrics";
import { preparedFacts } from "./live-pair-binding";
import { buildTradeEpisodes } from "./episodes";
import type { InstrumentTradeSummary } from "./instruments";
import {
  type Instrument,
  type TradeEpisode,
  type TradeExecution,
} from "./types";
import { resolvedEpisodeTradeNatureOf } from "./nature-resolution";
import {
  isCanonicalTradingViewAccountExecution,
  tradingViewEpisodeBusinessScope,
} from "./tradingview-account-identity";

export type HoldingQuote = Pick<DailyCandleRecord, "instrumentId" | "tradingDate" | "close" | "provider"> & {
  market: string;
};

// The latest displayed quote may be different from the raw close actually
// accepted for an open position. Only retain that close on the view model.
export function holdingQuoteFromCandle(candle: DailyCandleRecord | undefined, instrument: Instrument): HoldingQuote | undefined {
  if (!candle || !validHoldingCandle(candle, instrument)) return undefined;
  const { instrumentId, tradingDate, close, provider } = candle;
  return { instrumentId, market: instrument.market, tradingDate, close, provider };
}

export type TradeLibraryEpisode = {
  holdingQuote?: HoldingQuote;
  episode: TradeEpisode;
  metrics: TradeEpisodeMetrics;
  valuationNote?: string;
  review?: EpisodeReviewRecord;
  recallReview?: RecallReviewSummary;
  reviewStatus: EpisodeReviewStatus;
  confirmedTagIds: string[];
  tagDictionaryVersion: number;
  rMultiple: string | null;
};

/** Latest source-backed close, exposed for read-only holdings views. */
export type TradeLibraryQuoteProjection = {
  price: string;
  currency: string;
  quoteDate: string;
  fetchedAt: string;
  provider: DailyCandleRecord["provider"];
  status: MarketDataSyncStatus;
};

export type TradeLibraryEntry = {
  groupId?: string;
  tradingLabel?: string;
  scopeKey?: string;
  tradeNature?: "live" | "simulation" | "unknown";
  simulationRunId?: string;
  instrument: Instrument;
  executions: TradeExecution[];
  episodes: TradeLibraryEpisode[];
  accountCount: number;
  tradeCount: number;
  episodeCount: number;
  firstTradeAt: string;
  lastTradeAt: string;
  status: "open" | "closed";
  netPnl: string | null;
  returnPercent: string | null;
  reviewedEpisodeCount: number;
  confirmedTagIds: string[];
  cumulativeR: string | null;
  latestQuote?: TradeLibraryQuoteProjection;
};

function validSourceTradingDate(value: string | undefined): string | null {
  const candidate = value?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : null;
}

/** Prefer the source exchange date; timestamps are only the compatibility fallback. */
export function tradeExecutionTradingDate(execution: TradeExecution): string {
  return validSourceTradingDate(execution.source.tradingDate) ??
    validSourceTradingDate(execution.source.marketCalendarDate) ??
    marketTradingDate(execution.executedAt, execution.instrument.market);
}

function chronologicalExecutions(executions: readonly TradeExecution[]) {
  return [...executions].sort((left, right) =>
    left.executedAt.localeCompare(right.executedAt) || left.id.localeCompare(right.id),
  );
}

export function tradeEpisodeOpeningTradingDate(episode: TradeEpisode): string {
  const first = chronologicalExecutions(episode.executions)[0];
  return first
    ? tradeExecutionTradingDate(first)
    : marketTradingDate(episode.startedAt, episode.instrument.market);
}

export function tradeEpisodeClosingTradingDate(episode: TradeEpisode): string {
  const executions = chronologicalExecutions(episode.executions);
  const endedAt = episode.endedAt ? Date.parse(episode.endedAt) : Number.NaN;
  const eligible = Number.isFinite(endedAt)
    ? executions.filter(execution => {
        const executedAt = Date.parse(execution.executedAt);
        return Number.isFinite(executedAt) && executedAt <= endedAt;
      })
    : executions;
  const closing = eligible.at(-1) ?? executions.at(-1);
  return closing
    ? tradeExecutionTradingDate(closing)
    : marketTradingDate(episode.endedAt ?? episode.startedAt, episode.instrument.market);
}

export function tradeEntryOpeningTradingDate(entry: TradeLibraryEntry): string {
  const first = chronologicalExecutions(entry.executions)[0];
  return first
    ? tradeExecutionTradingDate(first)
    : marketTradingDate(entry.firstTradeAt, entry.instrument.market);
}

export function tradeEntryClosingTradingDate(entry: TradeLibraryEntry): string {
  const closing = chronologicalExecutions(entry.executions).at(-1);
  return closing
    ? tradeExecutionTradingDate(closing)
    : marketTradingDate(entry.lastTradeAt, entry.instrument.market);
}

// A quote must cover every source session. Split safety uses actual execution
// instants separately, including rejection of invalid or mixed-unit evidence.
type HoldingEvidence = {
  instrument: Pick<Instrument, "id" | "currency">;
  latestTradingDate: string | null;
  firstExecutionMs: number | null;
  lastExecutionMs: number | null;
};

function holdingEvidence(episode: TradeEpisode): HoldingEvidence {
  let latestTradingDate: string | null = null;
  let first = Infinity;
  let last = -Infinity;
  for (const execution of episode.executions) {
    const date = tradeExecutionTradingDate(execution);
    if (latestTradingDate === null || date > latestTradingDate) latestTradingDate = date;
    const time = Date.parse(execution.executedAt);
    first = Math.min(first, time);
    last = Math.max(last, time);
  }
  return {
    instrument: { id: episode.instrument.id, currency: episode.instrument.currency },
    latestTradingDate,
    firstExecutionMs: Number.isFinite(first) ? first : null,
    lastExecutionMs: Number.isFinite(last) ? last : null,
  };
}

/** Holdings marks use valid local daily closes, independently of replay coverage. */
function localHoldingMark(evidence: HoldingEvidence, candle: DailyCandleRecord): { price?: string; note?: string } {
  const { latestTradingDate, firstExecutionMs, lastExecutionMs } = evidence;
  if (latestTradingDate === null || latestTradingDate > candle.tradingDate) return {};
  let price = new Decimal(candle.close);
  let note: string | undefined;
  for (const split of verifiedSplitBoundaries) {
    if (split.instrumentId !== evidence.instrument.id) continue;
    if (firstExecutionMs === null || lastExecutionMs === null) return {};
    const before = lastExecutionMs < Date.parse(split.effectiveAt);
    const after = firstExecutionMs >= Date.parse(split.effectiveAt);
    // Mixed units require an inventory projection; never guess by changing source fills.
    if (!before && !after) return {};
    const quoteAfter = candle.tradingDate >= split.firstSession;
    if (after && !quoteAfter) return {};
    if (before && quoteAfter) {
      price = price.times(split.ratio);
      note = `拆股推算：1 拆 ${split.ratio}，${candle.tradingDate} 日收按原回合单位换算；余仓毛浮盈不含费用`;
    }
  }
  return { price: price.toString(), ...(note ? { note } : {}) };
}

function validHoldingCandle(candle: DailyCandleRecord, instrument: HoldingEvidence["instrument"]): boolean {
  try {
    const price = new Decimal(candle.close);
    return candle.instrumentId === instrument.id && candle.currency === instrument.currency &&
      candle.adjustmentMode === "raw" && /^\d{4}-\d{2}-\d{2}$/.test(candle.tradingDate) &&
      Number.isFinite(Date.parse(candle.tradingDate)) && price.isFinite() && price.gt(0);
  } catch {
    return false;
  }
}

type EpisodeFacts = Pick<TradeLibraryEpisode, "episode" | "metrics" | "valuationNote">;
export type EntryFacts = Omit<TradeLibraryEntry, "instrument" | "episodes" | "reviewedEpisodeCount" | "confirmedTagIds" | "cumulativeR" | "latestQuote"> & { episodes: EpisodeFacts[] };

function hasOwnStringFields(value: object, fields: readonly string[]): boolean {
  return fields.every(field => {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    return descriptor !== undefined && "value" in descriptor && typeof descriptor.value === "string";
  });
}

function canScanMarket(instrument: Instrument, candles: readonly DailyCandleRecord[]): boolean {
  if (instrument == null || typeof instrument !== "object" || Object.getPrototypeOf(instrument) !== Object.prototype ||
      !hasOwnStringFields(instrument, ["id", "currency"]) ||
      !Array.isArray(candles) || Object.getPrototypeOf(candles) !== Array.prototype ||
      Object.hasOwn(candles, Symbol.iterator) || Object.hasOwn(candles, "filter") || Object.hasOwn(candles, "sort")) return false;
  // Immutable daily candles have already passed the same ordinary-record and
  // string-field checks while being copied and frozen. Keep the structural
  // checks above for the instrument and array, then avoid repeating them for
  // every row on the hot path. Unowned inputs retain the defensive scan below.
  if (isImmutableDailyCandles(candles)) return true;
  for (let index = 0; index < candles.length; index++) {
    const item = Object.getOwnPropertyDescriptor(candles, index);
    if (!item || !("value" in item) || !item.value || typeof item.value !== "object" ||
        Object.getPrototypeOf(item.value) !== Object.prototype ||
        !hasOwnStringFields(item.value, ["instrumentId", "currency", "adjustmentMode", "tradingDate", "close"])) return false;
  }
  return true;
}

export function selectTradeLibraryMarket(instrument: Instrument, candles: readonly DailyCandleRecord[]) {
  if (canScanMarket(instrument, candles)) {
    let latestCandle: DailyCandleRecord | undefined;
    let holdingCandle: DailyCandleRecord | undefined;
    for (let index = candles.length - 1; index >= 0; index--) {
      const candle = candles[index];
      if (!latestCandle || candle.tradingDate.localeCompare(latestCandle.tradingDate) > 0) latestCandle = candle;
      if ((!holdingCandle || candle.tradingDate.localeCompare(holdingCandle.tradingDate) > 0) &&
          validHoldingCandle(candle, instrument)) holdingCandle = candle;
    }
    return { latestCandle, holdingCandle };
  }
  const latestCandle = [...candles].sort((a, b) => a.tradingDate.localeCompare(b.tradingDate)).at(-1);
  const holdingCandle = [...candles].filter(candle => validHoldingCandle(candle, instrument))
    .sort((a, b) => a.tradingDate.localeCompare(b.tradingDate)).at(-1);
  return { latestCandle, holdingCandle };
}

function valuation(metrics: TradeEpisodeMetrics, note?: string) {
  return { metrics, ...(note && metrics.unrealizedPnl !== null ? { valuationNote: note } : {}) };
}

function episodeFacts(episode: TradeEpisode, candle?: DailyCandleRecord): EpisodeFacts {
  const mark = episode.status === "open" && candle ? localHoldingMark(holdingEvidence(episode), candle) : {};
  return { episode, ...valuation(summarizeTradeEpisode(episode, mark.price), mark.note) };
}

export type IndexedHolding = HoldingEvidence & { amounts: IndexedEpisodeAmounts };

export function prepareIndexedHolding(episode: TradeEpisode): IndexedHolding {
  return { ...holdingEvidence(episode), amounts: indexEpisodeAmounts(episode) };
}

/** Pass selectTradeLibraryMarket(...).holdingCandle, including undefined on withdrawal. */
export function markIndexedHolding(
  holding: IndexedHolding,
  candle: DailyCandleRecord | undefined,
): Pick<TradeLibraryEpisode, "metrics" | "valuationNote"> {
  const mark = holding.amounts.status === "open" && candle && validHoldingCandle(candle, holding.instrument)
    ? localHoldingMark(holding, candle)
    : {};
  return valuation(markIndexedAmounts(holding.amounts, mark.price), mark.note);
}

function aggregateFacts(episodes: EpisodeFacts[]) {
  const netPnl = episodes.every(({ metrics }) => metrics.netPnl !== null)
    ? episodes.reduce((total, { metrics }) => total.plus(metrics.netPnl as string), new Decimal(0)) : null;
  const grossExposure = episodes.reduce((total, { metrics }) => total.plus(metrics.grossExposure), new Decimal(0));
  const returnPercent = netPnl === null || grossExposure.isZero() ? null : netPnl.div(grossExposure).times(100);
  return { netPnl: netPnl?.toString() ?? null, returnPercent: returnPercent?.toString() ?? null };
}

export function revalueTradeLibraryInstrumentFacts(facts: EntryFacts[], candle?: DailyCandleRecord): EntryFacts[] {
  return facts.map(fact => {
    if (!fact.episodes.some(({ episode }) => episode.status === "open")) return fact;
    const episodes = fact.episodes.map(item => item.episode.status === "open" ? episodeFacts(item.episode, candle) : item);
    return { ...fact, episodes, ...aggregateFacts(episodes) };
  });
}

export function buildTradeLibraryInstrumentFacts(summary: InstrumentTradeSummary, holdingCandle?: DailyCandleRecord): EntryFacts[] {
  const facts = preparedFacts(summary.executions);
  if (facts) return holdingCandle ? revalueTradeLibraryInstrumentFacts(facts, holdingCandle) : facts;
  return tradeLibraryFactsForPairs(summary, buildTradeEpisodes(summary.executions), holdingCandle);
}

export function tradeLibraryFactsForPairs(summary: InstrumentTradeSummary, pairs: TradeEpisode[], holdingCandle?: DailyCandleRecord): EntryFacts[] {
  const episodeScopeKey = (episode: TradeEpisode) => {
    const businessScope = tradingViewEpisodeBusinessScope(episode);
    if (businessScope) return `${businessScope.tradeNature}:${businessScope.accountId}`;
    const nature = resolvedEpisodeTradeNatureOf(episode);
    return nature === "simulation" ? `simulation:${episode.simulationRunId ?? episode.executions[0]?.source.simulationRunId ?? "unknown"}` : nature;
  };
  const episodesByScope = new Map<string, TradeEpisode[]>();
  for (const episode of pairs) {
    const key = episodeScopeKey(episode);
    const scopeEpisodes = episodesByScope.get(key);
    if (scopeEpisodes) scopeEpisodes.push(episode);
    else episodesByScope.set(key, [episode]);
  }
  return [...episodesByScope.entries()].map(([scopeKey, scopeEpisodes]) => {
    const isCanonicalScope = scopeEpisodes.some(episode => tradingViewEpisodeBusinessScope(episode));
    const scopedExecutions = isCanonicalScope ? summary.executions.filter(isCanonicalTradingViewAccountExecution)
      : summary.executions.filter(execution => resolvedTradeScopeKey(execution) === scopeKey);
    const episodes = scopeEpisodes.map(episode => episodeFacts(episode, holdingCandle))
      .sort((a, b) => b.episode.startedAt.localeCompare(a.episode.startedAt) || b.episode.id.localeCompare(a.episode.id));
    const first = scopedExecutions[0];
    return {
      // Keep the historical entry shape: an episode whose persisted nature is
      // unknown does not gain a synthetic scopeKey merely because its rows
      // resolve to live on the read side.
      ...(scopeEpisodes[0]?.tradeNature && scopeEpisodes[0].tradeNature !== "unknown" ? { scopeKey } : {}),
      tradeNature: first ? displayTradeNature(first) : "unknown",
      groupId: `${summary.instrument.id}|${scopeKey}`,
      tradingLabel: first ? tradingNatureLabel(first) : "交易性质未知",
      ...(scopeEpisodes[0]?.simulationRunId ? { simulationRunId: scopeEpisodes[0].simulationRunId } : {}),
      executions: scopedExecutions, episodes,
      accountCount: new Set(scopedExecutions.map(execution => execution.accountId)).size,
      tradeCount: scopedExecutions.length, episodeCount: episodes.length,
      firstTradeAt: scopedExecutions[0]?.executedAt ?? summary.firstTradeAt,
      lastTradeAt: scopedExecutions.at(-1)?.executedAt ?? summary.lastTradeAt,
      status: episodes.some(({ episode }) => episode.status === "open") ? "open" : "closed",
      ...aggregateFacts(episodes),
    };
  });
}

export function projectTradeLibraryInstrument(facts: EntryFacts[], instrument: Instrument, latestCandle: DailyCandleRecord | undefined, marketDataStatus: MarketDataSyncStatus, reviewsByEpisode: Record<string, EpisodeReviewRecord>, summariesByEpisode: Record<string, RecallReviewSummary>, holdingCandle?: DailyCandleRecord): TradeLibraryEntry[] {
  return facts.map(fact => {
    const episodes = fact.episodes.map(item => {
      const review = reviewsByEpisode[item.episode.id];
      const candidate = summariesByEpisode[item.episode.id];
      const recallReview = candidate?.episodeId === item.episode.id ? candidate : undefined;
      const reviewStatus: EpisodeReviewStatus = recallReview ? recallReview.status === "completed" ? "completed" : "pending" : episodeReviewStatus(review);
      const quote = item.episode.status === "open" && fact.tradeNature !== "simulation" &&
        fact.simulationRunId == null && item.metrics.pnlAvailable !== false && item.metrics.unrealizedPnl !== null
        ? holdingQuoteFromCandle(holdingCandle, instrument) : undefined;
      return { ...item, ...(quote ? { holdingQuote: quote } : {}), review, ...(recallReview ? { recallReview } : {}), reviewStatus,
        confirmedTagIds: review?.confirmedTagIds ?? [], tagDictionaryVersion: review?.tagDictionaryVersion ?? REVIEW_TAG_DICTIONARY_VERSION,
        rMultiple: calculateRMultiple(item.metrics, review?.plan.plannedRiskAmount ?? "") };
    });
    const confirmedTagIds = [...new Set(episodes.flatMap(({ confirmedTagIds }) => confirmedTagIds))];
    const rValues = episodes.map(({ rMultiple }) => rMultiple).filter((value): value is string => value !== null);
    const cumulativeR = rValues.length ? rValues.reduce((total, value) => total.plus(value), new Decimal(0)).toString() : null;
    return { ...fact, instrument, episodes, reviewedEpisodeCount: episodes.filter(({ reviewStatus }) => reviewStatus === "completed").length,
      confirmedTagIds, cumulativeR, ...(latestCandle ? { latestQuote: { price: latestCandle.close, currency: latestCandle.currency,
        quoteDate: latestCandle.tradingDate, fetchedAt: latestCandle.fetchedAt, provider: latestCandle.provider, status: marketDataStatus } } : {}) };
  });
}

export function compareTradeLibraryEntries(a: TradeLibraryEntry, b: TradeLibraryEntry): number {
  return b.lastTradeAt.localeCompare(a.lastTradeAt) || a.instrument.symbol.localeCompare(b.instrument.symbol) || (a.scopeKey ?? "").localeCompare(b.scopeKey ?? "");
}

export function buildTradeLibraryEntries(summaries: InstrumentTradeSummary[], candlesByInstrument: Record<string, DailyCandleRecord[]>, marketDataStatuses: Record<string, MarketDataSyncStatus>, reviewsByEpisode: Record<string, EpisodeReviewRecord> = {}, summariesByEpisode: Record<string, RecallReviewSummary> = {}): TradeLibraryEntry[] {
  return summaries.flatMap(summary => {
    const { latestCandle, holdingCandle } = selectTradeLibraryMarket(summary.instrument, candlesByInstrument[summary.instrument.id] ?? []);
    return projectTradeLibraryInstrument(buildTradeLibraryInstrumentFacts(summary, holdingCandle), summary.instrument, latestCandle,
      marketDataStatuses[summary.instrument.id] ?? "not-requested", reviewsByEpisode, summariesByEpisode, holdingCandle);
  }).sort(compareTradeLibraryEntries);
}
