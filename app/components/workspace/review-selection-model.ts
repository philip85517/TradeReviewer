import {
  filterEntriesBySharedScope,
  sharedScopeMatchesEpisode,
  type SharedScope,
} from "../../lib/reviews/shared-scope";
import { stableAccountDisplayLabels } from "../../lib/reviews/review-queue";
import { fullLibraryActivityEntriesForNature } from "../../lib/trades/full-library";
import { sharedEpisodeNature } from "../../lib/trades/library-simulation-scope";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { TradeEpisode } from "../../lib/trades/types";

export function buildWorkspaceScopedEntries(
  entries: readonly TradeLibraryEntry[],
  homeActivityRange: { from: string | null; to: string | null } | null,
  sharedScope: SharedScope,
): TradeLibraryEntry[] {
  return filterEntriesBySharedScope(
    fullLibraryActivityEntriesForNature(entries, homeActivityRange, sharedScope.nature),
    sharedScope,
  );
}

/**
 * Render-local cache for the workspace-wide scope projection.
 *
 * Market publications commonly replace the outer library array while leaving
 * most instrument entries untouched. Caching each entry independently keeps
 * those unchanged entries from being re-filtered, while retaining the pure
 * builder above as the reference implementation.
 */
export type WorkspaceScopedEntriesCache = {
  rangeKey?: string;
  scopeKey?: string;
  byEntry: ReadonlyMap<TradeLibraryEntry, TradeLibraryEntry[]>;
};

function workspaceRangeKey(range: { from: string | null; to: string | null } | null): string {
  return JSON.stringify([range?.from ?? null, range?.to ?? null]);
}

function workspaceScopeKey(scope: SharedScope): string {
  return JSON.stringify([
    scope.nature,
    scope.simulationRunId,
    scope.reportCurrency,
    [...scope.accountIds].sort(),
  ]);
}

export function buildWorkspaceScopedEntriesCached(
  entries: readonly TradeLibraryEntry[],
  homeActivityRange: { from: string | null; to: string | null } | null,
  sharedScope: SharedScope,
  cache: WorkspaceScopedEntriesCache,
): { entries: TradeLibraryEntry[]; cache: WorkspaceScopedEntriesCache } {
  const rangeKey = workspaceRangeKey(homeActivityRange);
  const scopeKey = workspaceScopeKey(sharedScope);
  const reusable = cache.rangeKey === rangeKey && cache.scopeKey === scopeKey;

  // Preserve independent projection of duplicate references.
  if (new Set(entries).size !== entries.length) {
    return {
      entries: buildWorkspaceScopedEntries(entries, homeActivityRange, sharedScope),
      cache: { rangeKey, scopeKey, byEntry: new Map() },
    };
  }

  const nextByEntry = new Map<TradeLibraryEntry, TradeLibraryEntry[]>();
  const scoped: TradeLibraryEntry[] = [];
  for (const entry of entries) {
    let result = reusable ? cache.byEntry.get(entry) : undefined;
    if (!result) {
      result = buildWorkspaceScopedEntries([entry], homeActivityRange, sharedScope);
    }
    nextByEntry.set(entry, result);
    scoped.push(...result);
  }
  return { entries: scoped, cache: { rangeKey, scopeKey, byEntry: nextByEntry } };
}

type LiveInstrumentRoundNumbers = (
  sources: TradeLibraryEntry["episodes"][],
) => Map<string, number>;

export function buildWorkspaceEpisodeNumbers({
  reviewEntries,
  homeActivityRange,
  sharedScope,
  episodes,
  liveInstrumentRoundNumbers,
}: {
  reviewEntries: readonly TradeLibraryEntry[] | undefined;
  homeActivityRange: { from: string | null; to: string | null } | null;
  sharedScope: SharedScope;
  episodes: readonly TradeEpisode[];
  liveInstrumentRoundNumbers: LiveInstrumentRoundNumbers;
}): Map<string, number> | undefined {
  if (!reviewEntries) return;
  // Match the source entry used by LibraryStockRounds, before local row filters.
  // Evidence order varies between full and scoped reads and must remain intact.
  const sources = fullLibraryActivityEntriesForNature(reviewEntries, homeActivityRange, sharedScope.nature)
    .map(entry => entry.episodes.filter(({ episode }) => sharedScopeMatchesEpisode(entry, episode, sharedScope)))
    .filter(rows => rows.length);
  const numbers = liveInstrumentRoundNumbers(sources);
  if (!episodes.some(item => numbers.has(item.id))) return;
  // The selector can include other accounts or dates outside the source scope.
  let next = numbers.size;
  for (let i = episodes.length - 1; i >= 0; i--) {
    const { id } = episodes[i];
    if (!numbers.has(id)) numbers.set(id, ++next);
  }
  return numbers;
}

export function buildWorkspaceAccountOptions({
  directoryAccounts,
  directory,
  tradeLibraryEntries,
  nature,
}: {
  directoryAccounts: readonly { id: string; label: string }[] | undefined;
  directory: readonly { id: string; label: string; natures: readonly SharedScope["nature"][] }[];
  tradeLibraryEntries: readonly TradeLibraryEntry[];
  nature: SharedScope["nature"];
}): readonly { id: string; label: string }[] {
  if (directoryAccounts !== undefined) return directoryAccounts;
  const options = directory.length > 0
    ? directory
      .filter(account => account.natures.includes(nature))
      .map(({ id, label }) => ({ id, label }))
    : [...new Map(tradeLibraryEntries.flatMap(entry => entry.episodes
      .filter(item => sharedEpisodeNature(entry.tradeNature, item.episode) === nature)
      .map(({ episode }) => [episode.accountId, { id: episode.accountId, label: episode.accountLabel || "未命名账户" }] as const))).values()];
  const displayLabels = stableAccountDisplayLabels(options);
  return options.map(option => ({ ...option, label: displayLabels.get(option.id) ?? option.label }));
}
