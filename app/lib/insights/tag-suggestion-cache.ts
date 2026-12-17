import type { DailyCandleRecord } from "../market/contracts";
import type { TradeLibraryEntry } from "../trades/library";
import {
  buildTagSuggestions,
  type TagSuggestionRecord,
} from "./tag-suggestions";

/** A shared empty input keeps missing daily data stable across renders. */
export const EMPTY_DAILY_CANDLES: readonly DailyCandleRecord[] = [];

type CachedEntrySuggestions = {
  candles: readonly DailyCandleRecord[];
  generatedAt: string;
  candidates: readonly TagSuggestionRecord[];
  instrumentId: string;
  episodes: ReadonlyArray<{ episode: TradeLibraryEntry["episodes"][number]["episode"]; confirmedTagIds: readonly string[] }>;
};

export type TagSuggestionCache = {
  byEntry: ReadonlyMap<TradeLibraryEntry, CachedEntrySuggestions>;
  byFirstEpisode: ReadonlyMap<TradeLibraryEntry["episodes"][number]["episode"], readonly CachedEntrySuggestions[]>;
};

export type CachedTagSuggestionsResult = {
  suggestions: TagSuggestionRecord[];
  cache: TagSuggestionCache;
  /** Observable evidence for the bounded recomputation contract. */
  recomputedEntryCount: number;
};

function stableCandles(
  candles: readonly DailyCandleRecord[] | undefined,
): readonly DailyCandleRecord[] {
  return candles && candles.length > 0 ? candles : EMPTY_DAILY_CANDLES;
}

/**
 * Reuse rule candidates for unchanged entry/candle identities, then merge the
 * current persisted decisions exactly as buildTagSuggestions does.
 *
 * The caller owns the cache. Each invocation replaces its entry map with only
 * the current entries, so removed scopes cannot remain strongly reachable.
 * Entries and candle arrays are treated as immutable identity inputs by the
 * workspace caller; in-place mutation must be represented by a new object.
 */
export function buildCachedTagSuggestions(
  previous: TagSuggestionCache | undefined,
  entries: readonly TradeLibraryEntry[],
  candlesByInstrument: Readonly<
    Record<string, readonly DailyCandleRecord[] | undefined>
  >,
  priorSuggestions: readonly TagSuggestionRecord[],
  generatedAt: string,
): CachedTagSuggestionsResult {
  const byId = new Map(
    priorSuggestions.map((suggestion) => [suggestion.id, suggestion]),
  );
  const byEntry = new Map<TradeLibraryEntry, CachedEntrySuggestions>();
  const byFirstEpisode = new Map<TradeLibraryEntry["episodes"][number]["episode"], CachedEntrySuggestions[]>();
  let recomputedEntryCount = 0;

  for (const entry of entries) {
    const candles = stableCandles(candlesByInstrument[entry.instrument.id]);
    const direct = previous?.byEntry.get(entry);
    const firstEpisode = entry.episodes[0]?.episode;
    const matches = (item: CachedEntrySuggestions) =>
      item.candles === candles && item.generatedAt === generatedAt &&
      item.instrumentId === entry.instrument.id && item.episodes.length === entry.episodes.length &&
      item.episodes.every((old, index) => {
        const current = entry.episodes[index];
        return old.episode === current.episode && old.confirmedTagIds.length === current.confirmedTagIds.length &&
          old.confirmedTagIds.every((tag, i) => tag === current.confirmedTagIds[i]);
      });
    const cached = direct && direct.candles === candles && direct.generatedAt === generatedAt
      ? direct
      : firstEpisode ? previous?.byFirstEpisode?.get(firstEpisode)?.find(matches) : undefined;
    const candidates = cached ? cached.candidates : buildTagSuggestions(
      [entry], { [entry.instrument.id]: candles as DailyCandleRecord[] }, [], generatedAt,
    );
    if (!cached) recomputedEntryCount += 1;
    const stored: CachedEntrySuggestions = {
      candles, generatedAt, candidates, instrumentId: entry.instrument.id,
      episodes: entry.episodes.map(({ episode, confirmedTagIds }) => ({ episode, confirmedTagIds: [...confirmedTagIds] })),
    };
    byEntry.set(entry, stored);
    if (firstEpisode) {
      const bucket = byFirstEpisode.get(firstEpisode) ?? [];
      bucket.push(stored);
      byFirstEpisode.set(firstEpisode, bucket);
    }

    for (const candidate of candidates) {
      if (!byId.has(candidate.id)) byId.set(candidate.id, candidate);
    }
  }

  return {
    suggestions: [...byId.values()].sort(
      (left, right) =>
        left.episodeId.localeCompare(right.episodeId) ||
        left.id.localeCompare(right.id),
    ),
    cache: { byEntry, byFirstEpisode },
    recomputedEntryCount,
  };
}
