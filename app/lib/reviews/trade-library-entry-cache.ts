import type { MarketProjection } from "../market/library-market-client";
import { isImmutableDailyCandles } from "../market/immutable-daily-candles";
import type { RecallReviewSummary } from "../recall/summary";
import type { DailyCandleRecord } from "../market/contracts";
import type { MarketDataSyncStatus } from "../market/sync-status";
import {
  buildTradeLibraryEntries,
  buildTradeLibraryInstrumentFacts,
  compareTradeLibraryEntries,
  projectTradeLibraryInstrument,
  revalueTradeLibraryInstrumentFacts,
  selectTradeLibraryMarket,
  type TradeLibraryEntry,
} from "../trades/library";
import type { InstrumentTradeSummary } from "../trades/instruments";
import type { EpisodeReviewRecord } from "./types";
import type { RecallDisplaySnapshot } from "../recall/evidence-publication";

/** A shared immutable fallback keeps missing daily data from changing identity on every render. */
export const EMPTY_DAILY_CANDLES: readonly DailyCandleRecord[] = [];

type CachedInstrumentEntries = {
  summary: InstrumentTradeSummary;
  candles: readonly DailyCandleRecord[];
  status: MarketDataSyncStatus;
  entries: TradeLibraryEntry[];
  rawSummary?: InstrumentTradeSummary;
  facts?: ReturnType<typeof buildTradeLibraryInstrumentFacts>;
  factKey?: string;
  markKey?: string;
  market?: ReturnType<typeof selectTradeLibraryMarket>;
  projection?: MarketProjection;
  marketInstrumentId?: string;
  marketCurrency?: string;
};

export type TradeLibraryEntryCache = {
  byInstrument: ReadonlyMap<string, CachedInstrumentEntries>;
  entries: TradeLibraryEntry[];
  reviewsByEpisode: Record<string, EpisodeReviewRecord>;
  summariesByEpisode: Record<string, RecallReviewSummary>;
};

export type CachedTradeLibraryEntriesResult = {
  entries: TradeLibraryEntry[];
  cache: TradeLibraryEntryCache;
};

/**
 * Rebuild only the instrument whose market projection changed.
 *
 * The cache is caller-owned and replaced on every call, so it is bounded by
 * the current inventory and cannot retain old imports or old market snapshots.
 * Review maps are identity barriers: a changed review map invalidates all
 * entries because an episode can belong to any instrument.
 */
export function buildCachedTradeLibraryEntries(
  previous: TradeLibraryEntryCache | undefined,
  summaries: readonly InstrumentTradeSummary[],
  candlesByInstrument: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>,
  marketDataStatuses: Readonly<Record<string, MarketDataSyncStatus | undefined>>,
  reviewsByEpisode: Record<string, EpisodeReviewRecord> = {},
  summariesByEpisode: Record<string, RecallReviewSummary> = {},
  publication?: Pick<RecallDisplaySnapshot, "summaries">,
  projections?: ReadonlyMap<string, MarketProjection>,
): CachedTradeLibraryEntriesResult {
  const reviewInputsStable = previous?.reviewsByEpisode === reviewsByEpisode &&
    previous?.summariesByEpisode === summariesByEpisode;
  const nextByInstrument = new Map<string, CachedInstrumentEntries>();
  const allEntries: TradeLibraryEntry[] = [];

  for (const [index, summary] of summaries.entries()) {
    const instrumentId = summary.instrument.id;
    const inputCandles = candlesByInstrument[instrumentId];
    const candles = inputCandles?.length ? inputCandles : EMPTY_DAILY_CANDLES;
    const status = marketDataStatuses[instrumentId] ?? "not-requested";
    const cached = previous?.byInstrument.get(instrumentId);
    const projection = projections?.get(instrumentId);
    let item: CachedInstrumentEntries;
    if (reviewInputsStable && cached && cached.summary === summary && cached.candles === candles && cached.projection === projection && cached.status === status) {
      item = cached;
    } else {
      const rawSummary = publication?.summaries[index];
      if (!rawSummary || rawSummary.executions !== summary.executions || rawSummary.instrument.id !== instrumentId) {
        item = { summary, candles, status, entries: buildTradeLibraryEntries(
          [summary], { [instrumentId]: candles as DailyCandleRecord[] }, { [instrumentId]: status }, reviewsByEpisode, summariesByEpisode,
        ) };
      } else {
        const market = projection ? {
          latestCandle: projection.latest ?? undefined,
          holdingCandle: projection.holding ?? undefined,
        } : cached?.market && !cached.projection && cached.candles === candles &&
          isImmutableDailyCandles(candles) && cached.marketInstrumentId === instrumentId &&
          cached.marketCurrency === summary.instrument.currency
          ? cached.market : selectTradeLibraryMarket(summary.instrument, candles);
        const factKey = JSON.stringify([instrumentId, summary.firstTradeAt, summary.lastTradeAt]);
        const markKey = JSON.stringify([market.holdingCandle?.tradingDate, market.holdingCandle?.close]);
        let facts = cached?.facts;
        if (cached?.rawSummary !== rawSummary || cached?.factKey !== factKey || !facts) {
          facts = buildTradeLibraryInstrumentFacts(summary, market.holdingCandle);
        } else if (cached.markKey !== markKey) {
          facts = revalueTradeLibraryInstrumentFacts(facts, market.holdingCandle);
        }
        item = { summary, candles, status, projection, rawSummary, factKey, markKey, facts, market, marketInstrumentId: instrumentId, marketCurrency: summary.instrument.currency,
          entries: projectTradeLibraryInstrument(facts, summary.instrument, market.latestCandle, status, reviewsByEpisode, summariesByEpisode, market.holdingCandle),
        };
      }
    }
    nextByInstrument.set(instrumentId, item);
    allEntries.push(...item.entries);
  }

  const sortedEntries = allEntries.sort(compareTradeLibraryEntries);
  const entries = previous &&
    sortedEntries.length === previous.entries.length &&
    sortedEntries.every((entry, index) => previous.entries[index] === entry)
    ? previous.entries
    : sortedEntries;

  return {
    entries,
    cache: {
      byInstrument: nextByInstrument,
      entries,
      reviewsByEpisode,
      summariesByEpisode,
    },
  };
}
