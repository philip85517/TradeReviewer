import { useEffect, useMemo, useRef, useState } from "react";
import { reviewState, type ReviewQueueItem } from "../../lib/reviews/review-queue";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import { tradeLibraryBrowseRangeKey } from "../../lib/trades/library-browse-state";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import type { TradeLibraryStockGroup } from "./library-stock-rounds";
import { rememberLibraryHistoryTransient } from "./library-history-transient";
import type { SharedScope } from "../../lib/reviews/shared-scope";

const EMPTY_SELECTION = new Set<string>();

export type LibraryQueueSelectionSnapshot = {
  scopeKey: string;
  ids: string[];
};

type QueueSelectionScopeOptions = {
  browseState: TradeLibraryBrowseState;
  candidateIds: readonly string[];
  sharedScope?: Pick<SharedScope, "nature" | "accountIds" | "simulationRunId" | "reportCurrency">;
  reportCurrency?: string;
};

/**
 * Selection is scoped to the exact filtered result set, but deliberately not
 * to sort or pagination: changing either only changes presentation order.
 * The snapshot stays in React memory and is never encoded in URL/storage.
 */
export function libraryQueueSelectionScopeKey({
  browseState,
  candidateIds,
  sharedScope,
  reportCurrency,
}: QueueSelectionScopeOptions) {
  const range = tradeLibraryBrowseRangeKey({ ...browseState, sort: "newest" });
  return JSON.stringify([
    browseState.mode,
    range,
    [...new Set(candidateIds)].sort(),
    sharedScope
      ? {
          nature: sharedScope.nature,
          accountIds: [...sharedScope.accountIds].sort(),
          simulationRunId: sharedScope.simulationRunId,
          reportCurrency: sharedScope.reportCurrency,
        }
      : null,
    reportCurrency ?? null,
  ]);
}

export function useLibraryQueueSelection({
  browseState,
  candidateIds,
  sharedScope,
  reportCurrency,
  scopeReady = true,
  snapshot,
  onSnapshotChange,
}: QueueSelectionScopeOptions & {
  scopeReady?: boolean;
  snapshot?: LibraryQueueSelectionSnapshot;
  onSnapshotChange?: (snapshot: LibraryQueueSelectionSnapshot) => void;
}) {
  // Keep the hook unconditional for React's rules, but avoid scope
  // serialization while the stock view or an empty selection is active.
  const queueEnabled = browseState.mode === "queue";
  const [localSnapshot, setLocalSnapshot] = useState<LibraryQueueSelectionSnapshot>(() => ({ scopeKey: "", ids: [] }));
  const currentSnapshot = snapshot ?? localSnapshot;
  // Do not materialize the full candidate set for an empty selection. The
  // event handler creates it lazily only when a checkbox is actually changed.
  const candidateSet = useMemo(
    () => currentSnapshot.ids.length ? new Set(candidateIds) : undefined,
    [candidateIds, currentSnapshot.ids.length],
  );
  // A scoped list remains interactive while full data loads. Compare the
  // visible range even then, so another check extends the existing selection.
  const hasSelection = queueEnabled && currentSnapshot.ids.length > 0;
  const scopeKey = hasSelection
    ? libraryQueueSelectionScopeKey({ browseState, candidateIds, sharedScope, reportCurrency })
    : "";
  const selectedIds = hasSelection && currentSnapshot.scopeKey === scopeKey
    ? new Set(currentSnapshot.ids.filter(id => candidateSet?.has(id)))
    : EMPTY_SELECTION;

  // A temporary loading shell is not a change of range. Once the range
  // is known, discard mismatches rather than hiding them until A → B → A.
  const invalid = currentSnapshot.ids.length > 0 &&
    (!queueEnabled || (scopeReady && currentSnapshot.scopeKey !== scopeKey));
  if (invalid && !onSnapshotChange && localSnapshot.ids.length) {
    setLocalSnapshot({ scopeKey: "", ids: [] });
  }
  useEffect(() => {
    if (invalid) onSnapshotChange?.({ scopeKey: "", ids: [] });
  }, [invalid, onSnapshotChange]);

  const updateSelection = (ids: ReadonlySet<string>) => {
    const candidates = candidateSet ?? new Set(candidateIds);
    const nextIds = [...ids].filter(id => candidates.has(id));
    const next: LibraryQueueSelectionSnapshot = {
      scopeKey: nextIds.length
        ? libraryQueueSelectionScopeKey({ browseState, candidateIds, sharedScope, reportCurrency })
        : (currentSnapshot.scopeKey || scopeKey),
      ids: nextIds,
    };
    if (onSnapshotChange) onSnapshotChange(next);
    else setLocalSnapshot(next);
  };

  return { scopeKey, selectedIds, updateSelection };
}

export function entryKey(entry: TradeLibraryEntry) {
  return `${entry.instrument.id}|${entry.scopeKey ?? "legacy"}`;
}

/**
 * Inputs used to build the review-session candidate set.
 *
 * The caller supplies rows after the browse model has applied the active
 * filters.  Keeping this function pure makes it harder for an open action to
 * accidentally fall back to a page or to the unfiltered source entries.
 */
export type ReviewQueueCandidateInput = {
  directoryActive: boolean;
  showingFills: boolean;
  directoryFillCandidateIds?: ReadonlySet<string>;
  browseRows: readonly ReviewQueueItem[];
  mode: "queue" | "stocks";
  reviewStatus: "pending" | "completed" | "all";
  includeReviewedStockIds: readonly string[];
  rawStockGroups: readonly TradeLibraryStockGroup[];
};

/**
 * Return the complete, de-duplicated candidate order for a review session.
 *
 * A directory supplies the full filtered snapshot across pages. Without a
 * directory the browse rows themselves are the filtered source. Explicitly
 * expanded stock groups may add their reviewed rows when the status filter is
 * active; that is the existing opt-in meaning of `includeReviewedStockIds`.
 */
export function buildReviewQueueCandidateIds({
  directoryActive,
  showingFills,
  directoryFillCandidateIds,
  browseRows,
  mode,
  reviewStatus,
  includeReviewedStockIds,
  rawStockGroups,
}: ReviewQueueCandidateInput): string[] {
  // A mounted directory owns the complete candidate snapshot. This is also
  // true outside the fills presentation; explicit reviewed expansion is
  // layered on below, just as it is for a non-directory browse.
  const candidates = new Set(directoryActive
    ? directoryFillCandidateIds ?? []
    : browseRows.map(({ item }) => item.episode.id));
  if (!showingFills && mode === "stocks" && reviewStatus !== "all" && includeReviewedStockIds.length) {
    const included = new Set(includeReviewedStockIds);
    for (const group of rawStockGroups) {
      if (!included.has(group.entry.instrument.id)) continue;
      for (const row of group.allRows) candidates.add(row.item.episode.id);
    }
  }
  return [...candidates];
}

type QueueCommittedData = {
  entries: TradeLibraryEntry[];
  onOpenInReview?: (instrumentId: string, episodeId: string, queueIds: string[], candidateIds: string[]) => void;
};

type ReviewQueueSourceOptions = {
  directory?: LiveDirectoryModel;
  committed: { readonly current: QueueCommittedData };
  onOpenInReview?: QueueCommittedData["onOpenInReview"];
  preloadReviewWorkspace: () => void;
};

type ReviewQueueBrowseOptions = Omit<ReviewQueueCandidateInput, "directoryActive"> & {
  browseState: TradeLibraryBrowseState;
  fillRange: TradeLibraryBrowseState["fillRange"];
  filteredFillEpisodeIds?: readonly string[];
  pendingBrowseRows: readonly ReviewQueueItem[];
  queueRows: readonly ReviewQueueItem[];
};

type ReviewQueueStateOptions = {
  onFocusKeyChange?: (key: string | null) => void;
  selectedEpisodeId: string | null;
  selectedEpisodeForQueue?: string;
  updateBrowseState: (patch: Partial<TradeLibraryBrowseState>) => void;
  setQueueNotice: (notice: string) => void;
  runAfterDirectory: (action: () => void) => void;
};

export type ReviewQueueOrchestrationOptions = {
  source: ReviewQueueSourceOptions;
  browse: ReviewQueueBrowseOptions;
  state: ReviewQueueStateOptions;
};

export function useReviewQueueActions({ source, browse, state }: ReviewQueueOrchestrationOptions) {
  const processedIds = useRef(new Set<string>());
  const reopenedIds = useRef(new Set<string>());
  const resetReviewProgress = () => {
    processedIds.current.clear();
    reopenedIds.current.clear();
  };
  const markPending = (episodeId: string) => {
    processedIds.current.delete(episodeId);
  };

  const openFilteredReview = (instrumentId: string, episodeId: string, requestedQueueIds: string[]) => {
    const open = source.directory ? source.committed.current.onOpenInReview : source.onOpenInReview;
    if (!open) return;
    // Keep the established candidate snapshot semantics: the stock row's
    // queue IDs are per-instrument, while candidate IDs retain the complete
    // filtered browse range (the review host narrows it to the selected
    // instrument). This distinction is important for mixed symbol searches.
    const candidates = buildReviewQueueCandidateIds({
      directoryActive: Boolean(source.directory),
      ...browse,
    });
    rememberLibraryHistoryTransient({
      browseState: browse.showingFills
        ? browse.browseState
        : { ...browse.browseState, expandedFill: undefined },
      instrumentId,
      episodeId,
      candidateIds: candidates,
      focusKey: `control:${browse.mode === "stocks" ? "stock" : "queue"}-round:${episodeId}`,
    });
    open(instrumentId, episodeId, requestedQueueIds, candidates);
    source.preloadReviewWorkspace();
  };

  const openQueued = (
    { entry, item }: ReviewQueueItem,
    requestedQueueIds?: string[],
    batchReturn?: "row" | "columns",
  ) => {
    if (batchReturn) {
      state.onFocusKeyChange?.(batchReturn === "row" ? `control:queue-round:${item.episode.id}` : "summary:列设置");
    }
    if (processedIds.current.has(item.episode.id)) reopenedIds.current.add(item.episode.id);
    processedIds.current.delete(item.episode.id);
    state.updateBrowseState({
      selectedInstrumentId: entryKey(entry),
      selectedEpisodeId: item.episode.id,
    });
    state.setQueueNotice("");
    openFilteredReview(
      entry.instrument.id,
      item.episode.id,
      requestedQueueIds ?? browse.queueRows.map(row => row.item.episode.id),
    );
  };

  const continueReview = () => {
    if (state.selectedEpisodeId) processedIds.current.add(state.selectedEpisodeId);
    const next = nextReviewQueueItem(
      browse.queueRows,
      state.selectedEpisodeForQueue,
      processedIds.current,
      reopenedIds.current,
    );
    if (next) openQueued(next);
    else {
      state.updateBrowseState({ selectedInstrumentId: null, selectedEpisodeId: null, mode: "queue" });
      state.setQueueNotice("本轮复盘已完成。可以回看结论，或到阶段总结整理下一步。");
    }
  };

  const startReview = () => {
    if (source.directory) {
      const pending = browse.showingFills && browse.fillRange
        ? source.directory.pending.filter(row => browse.filteredFillEpisodeIds?.includes(row.episodeId) ?? false)
        : source.directory.pending;
      const first = pending[0];
      if (!first) return;
      state.runAfterDirectory(() => {
        const entry = source.committed.current.entries.find(candidate => candidate.instrument.id === first.instrument.id &&
          candidate.episodes.some(item => item.episode.id === first.episodeId && item.episode.accountId === first.accountId));
        const item = entry?.episodes.find(item => item.episode.id === first.episodeId);
        if (!entry || !item || reviewState(item) !== "pending") {
          state.setQueueNotice("待复盘回合已变化，请重新开始。");
          return;
        }
        openQueued({ entry, item }, [...(browse.directoryFillCandidateIds ?? [])]);
      });
      return;
    }
    const firstPending = browse.pendingBrowseRows[0];
    if (!firstPending) return;
    openQueued(firstPending, browse.browseRows.map(row => row.item.episode.id));
  };

  return { openFilteredReview, openQueued, continueReview, startReview, resetReviewProgress, markPending };
}

/**
 * Find the next pending row in queue order.  Once the cursor reaches the end,
 * only rows explicitly reopened during this session may be revisited.
 */
export function nextReviewQueueItem(
  queueRows: readonly ReviewQueueItem[],
  currentEpisodeId: string | undefined,
  processedIds: ReadonlySet<string>,
  reopenedIds: ReadonlySet<string>,
): ReviewQueueItem | undefined {
  const currentIndex = queueRows.findIndex(row => row.item.episode.id === currentEpisodeId);
  const next = queueRows
    .slice(Math.max(currentIndex + 1, 0))
    .find(row => reviewState(row.item) === "pending" && !processedIds.has(row.item.episode.id));
  if (next) return next;

  return queueRows
    .slice(0, Math.max(currentIndex, 0))
    .find(row => reopenedIds.has(row.item.episode.id) && reviewState(row.item) === "pending");
}
