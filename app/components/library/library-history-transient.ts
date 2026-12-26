import type { TradeLibraryBrowseState } from "./library-browse-state";
import { tradeLibraryBrowseRangeKey } from "../../lib/trades/library-browse-state";
import type { TradeLibraryEntry } from "../../lib/trades/library";

const HISTORY_KEY = "tradeReviewLibraryTransient";

export type LibraryHistoryTransient = {
  href: string;
  entry?: { session: string; index: number };
  mode: TradeLibraryBrowseState["mode"];
  rangeKey: string;
  instrumentId: string;
  episodeId: string;
  candidateIds: string[];
  focusKey: string;
  expandedFill?: TradeLibraryBrowseState["expandedFill"] & { accountId?: string; episodeIds?: readonly string[] };
};

type HistoryState = Record<string, unknown> & {
  tradeWorkspace?: { session?: unknown; index?: unknown };
  [HISTORY_KEY]?: unknown;
};

function historyState(): HistoryState {
  const current = window.history.state;
  return current && typeof current === "object" ? current as HistoryState : {};
}

function currentHref() {
  return window.location.pathname + window.location.search + window.location.hash;
}

function validEntry(value: unknown): value is { session: string; index: number } {
  return !!value && typeof value === "object" &&
    typeof (value as { session?: unknown }).session === "string" &&
    Number.isSafeInteger((value as { index?: unknown }).index);
}

function validTransient(value: unknown): value is LibraryHistoryTransient {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<LibraryHistoryTransient>;
  return typeof item.href === "string" &&
    (item.entry === undefined || validEntry(item.entry)) &&
    (item.mode === "queue" || item.mode === "stocks") &&
    typeof item.rangeKey === "string" &&
    typeof item.instrumentId === "string" &&
    typeof item.episodeId === "string" &&
    Array.isArray(item.candidateIds) && item.candidateIds.every(id => typeof id === "string") &&
    typeof item.focusKey === "string" &&
    (item.expandedFill === undefined || (typeof item.expandedFill === "object" && item.expandedFill !== null &&
      typeof item.expandedFill.id === "string" && typeof item.expandedFill.instrumentId === "string" &&
      (item.expandedFill.accountId === undefined || typeof item.expandedFill.accountId === "string") &&
      Array.isArray(item.expandedFill.episodeIds) && item.expandedFill.episodeIds.every(id => typeof id === "string")));
}

export function libraryHistoryTransientRangeKey(state: TradeLibraryBrowseState) {
  return JSON.stringify([
    tradeLibraryBrowseRangeKey(state),
    state.showFills ?? null,
    state.fillRange ?? null,
    state.fillDescending ?? false,
  ]);
}

export function readLibraryHistoryTransient(): LibraryHistoryTransient | undefined {
  if (typeof window === "undefined") return undefined;
  const current = historyState();
  const value = current[HISTORY_KEY];
  if (!validTransient(value)) return undefined;
  const workspaceEntry = current.tradeWorkspace;
  if (value.entry) {
    if (!validEntry(workspaceEntry) || workspaceEntry.session !== value.entry.session || workspaceEntry.index !== value.entry.index) {
      return undefined;
    }
  } else if (value.href !== currentHref()) {
    return undefined;
  }
  return value;
}

/** Keep an older session focus from taking over while this entry's transient
 * is being validated or invalidated. */
export function hasLibraryHistoryTransient() {
  if (typeof window === "undefined") return false;
  return validTransient(historyState()[HISTORY_KEY]);
}

export function rememberLibraryHistoryTransient({
  browseState,
  instrumentId,
  episodeId,
  candidateIds,
  focusKey,
}: {
  browseState: TradeLibraryBrowseState;
  instrumentId: string;
  episodeId: string;
  candidateIds: readonly string[];
  focusKey: string;
}) {
  if (typeof window === "undefined") return;
  const current = historyState();
  const entry = validEntry(current.tradeWorkspace) ? current.tradeWorkspace : undefined;
  const transient: LibraryHistoryTransient = {
    href: currentHref(),
    ...(entry ? { entry } : {}),
    mode: browseState.mode,
    rangeKey: libraryHistoryTransientRangeKey(browseState),
    instrumentId,
    episodeId,
    candidateIds: [...new Set(candidateIds)],
    focusKey,
    ...(browseState.expandedFill ? { expandedFill: browseState.expandedFill } : {}),
  };
  try {
    window.history.replaceState({ ...current, [HISTORY_KEY]: transient }, "");
  } catch {
    // A browser limit on history state must not block opening the review.
    clearLibraryHistoryTransient();
  }
}

export function clearLibraryHistoryTransient() {
  if (typeof window === "undefined") return;
  const current = historyState();
  if (!(HISTORY_KEY in current)) return;
  const next = { ...current };
  delete next[HISTORY_KEY];
  try {
    window.history.replaceState(next, "");
  } catch {
    // History writes may be unavailable during navigation.
  }
}

export function restoreLibraryHistoryTransient(
  browseState: TradeLibraryBrowseState | undefined,
  entries: readonly TradeLibraryEntry[],
  liveFillList = false,
) {
  const transient = readLibraryHistoryTransient();
  if (!transient || !browseState || transient.mode !== browseState.mode ||
      transient.rangeKey !== libraryHistoryTransientRangeKey(browseState) ||
      browseState.selectedInstrumentId || browseState.selectedEpisodeId) return undefined;
  const entry = entries.find(item => item.instrument.id === transient.instrumentId);
  const selectedEpisodeIds = new Set(entry?.episodes.map(item => item.episode.id));
  const allEpisodeIds = new Set(entries.flatMap(item => item.episodes.map(item => item.episode.id)));
  // Candidate IDs intentionally may span symbols in a text search. Only the
  // selected row and the captured candidate snapshot must still exist.
  if (!entry || !selectedEpisodeIds.has(transient.episodeId) || transient.candidateIds.some(id => !allEpisodeIds.has(id))) return undefined;
  if (transient.expandedFill && (transient.expandedFill.instrumentId !== transient.instrumentId ||
      transient.expandedFill.episodeIds?.some(id => !selectedEpisodeIds.has(id)))) return undefined;
  const restored = transient.mode === "stocks" && !browseState.statistics && (!liveFillList || browseState.showFills === false)
    ? { ...browseState, expandedStockIds: [...new Set([...browseState.expandedStockIds, transient.instrumentId])] }
    : transient.mode === "stocks" && liveFillList && browseState.showFills !== false && transient.expandedFill?.instrumentId === transient.instrumentId
      ? { ...browseState, expandedFill: transient.expandedFill }
      : browseState;
  return {
    transient,
    browseState: restored,
  };
}
