import type { SharedScope } from "../../lib/reviews/shared-scope";
import { isLibraryPerformanceSort } from "./library-browse-model";
import { resetTradeLibraryBrowseState, type TradeLibraryBrowseState } from "./library-browse-state";
import type { ReviewQueueSort } from "../../lib/reviews/review-queue";

export type AdvancedFilterKind =
  | "broker"
  | "account"
  | "year"
  | "positionStatus"
  | "dataStatus"
  | "tag"
  | "closeDateRange"
  | "roomScope";

type FilterActionsOptions = {
  browseState: TradeLibraryBrowseState;
  effectiveAccounts: readonly string[];
  sort: ReviewQueueSort;
  sharedScope?: SharedScope;
  onSharedScopeChange?: (patch: Partial<SharedScope>) => void;
  withValidRun: (patch: Partial<SharedScope>) => Partial<SharedScope>;
  performanceSortAvailability: { allowed: boolean; reason?: string | null };
  updateBrowseState: (patch: Partial<TradeLibraryBrowseState>) => void;
  setFilterDrawerOpen: (open: boolean | null) => void;
  setQueueNotice: (notice: string) => void;
  resetReviewProgress: () => void;
};

/** Owns browse filter transitions so the page component only composes views. */
export function useLibraryFilterActions(options: FilterActionsOptions) {
  const {
    browseState,
    effectiveAccounts,
    sort,
    sharedScope,
    onSharedScopeChange,
    withValidRun,
    performanceSortAvailability,
    updateBrowseState,
    setFilterDrawerOpen,
    setQueueNotice,
    resetReviewProgress,
  } = options;

  const updateSort = (next: ReviewQueueSort) => {
    if (isLibraryPerformanceSort(next) && !performanceSortAvailability.allowed) {
      updateBrowseState({ sort: "newest" });
      setQueueNotice(`当前范围无法按绩效排序：${performanceSortAvailability.reason ?? "请缩小统计范围"}。`);
      return;
    }
    updateBrowseState({ sort: next });
    setQueueNotice("");
  };

  const resetBrowseFilters = () => {
    setFilterDrawerOpen(null);
    updateBrowseState(resetTradeLibraryBrowseState(browseState));
    setQueueNotice("");
    resetReviewProgress();
  };

  const applyAdvancedFilters = (patch: Partial<TradeLibraryBrowseState>) => {
    const accounts = [...(patch.accounts ?? effectiveAccounts)];
    updateBrowseState({
      ...patch,
      accounts,
      account: patch.account ?? (accounts.length === 1 ? accounts[0] : "all"),
      sort: patch.sort ?? sort,
    });
    if (sharedScope && onSharedScopeChange && patch.accounts) {
      onSharedScopeChange(withValidRun({ accountIds: [...accounts] }));
    }
    resetReviewProgress();
    setQueueNotice("");
    setFilterDrawerOpen(false);
  };

  const removeAdvancedFilter = (kind: AdvancedFilterKind, value?: string) => {
    const patch: Partial<TradeLibraryBrowseState> = {};
    if (kind === "broker" && value) patch.brokers = browseState.brokers.filter((id) => id !== value);
    if (kind === "account" && value) {
      const nextAccounts = effectiveAccounts.filter((id) => id !== value);
      patch.accounts = nextAccounts;
      patch.account = nextAccounts.length === 1 ? nextAccounts[0] : "all";
      if (sharedScope && onSharedScopeChange) {
        onSharedScopeChange(withValidRun({ accountIds: nextAccounts }));
      }
    }
    if (kind === "year") patch.year = "all";
    if (kind === "positionStatus") patch.positionStatus = "all";
    if (kind === "dataStatus") patch.dataStatus = "all";
    if (kind === "tag") patch.tag = "all";
    if (kind === "closeDateRange") {
      patch.closeDateFrom = null;
      patch.closeDateTo = null;
    }
    if (kind === "roomScope") patch.roomFilters = null;
    updateBrowseState(patch);
    setQueueNotice("");
    resetReviewProgress();
  };

  return { updateSort, resetBrowseFilters, applyAdvancedFilters, removeAdvancedFilter };
}
