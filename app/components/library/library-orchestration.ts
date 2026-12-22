import { useLayoutEffect, useRef, useState } from "react";

import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import {
  normalizeTradeLibraryBrowseState,
  type TradeLibraryBrowseState,
} from "./library-browse-state";
import { prepareLibraryLayout } from "./prepare-library-layout";

export const PAGINATION_RESET_KEYS: ReadonlySet<keyof TradeLibraryBrowseState> = new Set([
  "query",
  "market",
  "account",
  "accounts",
  "brokers",
  "year",
  "closeDateFrom",
  "closeDateTo",
  "fillRange",
  "fillDescending",
  "roomFilters",
  "tradeNature",
  "reviewStatus",
  "sort",
  "positionStatus",
  "dataStatus",
  "tag",
]);

type BrowseTarget = {
  instrumentId: string;
  episodeId: string;
};

type LibraryNature = NonNullable<TradeLibraryBrowseState["tradeNature"]>;

type CommittedLibraryData = {
  directory?: LiveDirectoryModel;
  entries: TradeLibraryEntry[];
  onOpenInReview: (instrumentId: string, episodeId: string, queueIds: string[], candidateIds: string[]) => void;
  onSaveReview: (record: EpisodeReviewRecord) => void | Promise<void>;
  onSharedScopeChange?: (patch: Partial<SharedScope>) => void;
};

type BrowseControllerOptions = {
  initialBrowseState?: TradeLibraryBrowseState;
  defaultMode: TradeLibraryBrowseState["mode"];
  target?: BrowseTarget;
  activeNature: LibraryNature | "unscoped";
  directory?: LiveDirectoryModel;
  liveFillList?: boolean;
  onRequireFullData?: () => Promise<void>;
  committedData: CommittedLibraryData;
};

export function useTradeLibraryBrowseController({
  initialBrowseState,
  defaultMode,
  target,
  activeNature,
  directory,
  liveFillList,
  onRequireFullData,
  committedData,
}: BrowseControllerOptions) {
  const [browseState, setBrowseState] = useState<TradeLibraryBrowseState>(() => {
    const normalized = normalizeTradeLibraryBrowseState(initialBrowseState, defaultMode);
    return target
      ? { ...normalized, selectedInstrumentId: target.instrumentId, selectedEpisodeId: target.episodeId }
      : normalized;
  });
  const [natureHistory, setNatureHistory] = useState(() => ({
    current: activeNature,
    snapshots: new Map<string, TradeLibraryBrowseState>(),
  }));
  const browseGeneration = useRef(0);
  const committed = useRef(committedData);
  const [draftQuery, setDraftQuery] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState("");

  // Scope changes are intentionally handled during render: the next scope
  // gets its own complete snapshot before derived rows are calculated.
  if (natureHistory.current !== activeNature) {
    const snapshots = new Map(natureHistory.snapshots);
    snapshots.set(natureHistory.current, browseState);
    setNatureHistory({ current: activeNature, snapshots });
    setDraftQuery(null);
    setBrowseState(snapshots.get(activeNature) ?? {
      ...normalizeTradeLibraryBrowseState(undefined, defaultMode),
      tradeNature: activeNature === "unscoped" ? "live" : activeNature,
    });
  }

  useLayoutEffect(() => {
    browseGeneration.current += 1;
    return () => { browseGeneration.current += 1; };
  }, [activeNature]);
  useLayoutEffect(() => { committed.current = committedData; });

  const requireComplete = async () => {
    const generation = browseGeneration.current;
    if (!onRequireFullData) throw Error("完整交易读取不可用");
    await onRequireFullData();
    if (generation !== browseGeneration.current || committed.current.directory) throw Error("交易范围已变化");
    return committed.current;
  };

  const runAfterDirectory = (action: () => void, draftValue?: string) => {
    if (!directory) return action();
    const generation = browseGeneration.current;
    void requireComplete().then(() => {
      if (generation === browseGeneration.current) {
        setQueueNotice("");
        action();
      }
    }).catch(() => {
      if (generation !== browseGeneration.current) return;
      if (draftValue !== undefined) setDraftQuery(current => current === draftValue ? null : current);
      setQueueNotice("读取完整交易失败，请重试。");
    });
  };

  const updateBrowseState = (patch: Partial<TradeLibraryBrowseState>, fullDataReady = false) => {
    const showingFills = Boolean(liveFillList && activeNature === "live" && browseState.mode === "stocks" &&
      browseState.showFills !== false && !browseState.statistics);
    const directoryFillPatch = directory && showingFills && Object.keys(patch).every(key =>
      ["fillRange", "fillDescending", "fillPage", "expandedFill"].includes(key));
    if (!fullDataReady && directory && !directoryFillPatch && (patch.mode === "queue" ||
      Object.keys(patch).some(key => PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState)))) {
      runAfterDirectory(() => {
        if (patch.query !== undefined) setDraftQuery(current => current === patch.query ? null : current);
        updateBrowseState(patch, true);
      }, patch.query);
      return;
    }
    if (!fullDataReady && onRequireFullData && !directoryFillPatch &&
        Object.keys(patch).some(key => PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState))) {
      const generation = browseGeneration.current;
      void onRequireFullData().then(() => {
        if (generation !== browseGeneration.current) return;
        updateBrowseState(patch, true);
        if (patch.query !== undefined) setDraftQuery(current => current === patch.query ? null : current);
      }).catch(() => {
        if (generation !== browseGeneration.current || patch.query === undefined) return;
        setDraftQuery(current => current === patch.query ? null : current);
      });
      return;
    }
    setBrowseState(current => {
      const next = { ...current, ...patch };
      const filterChanged = Object.keys(patch).some(key => PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState));
      if (filterChanged) {
        if (next.statistics) next.statistics = { ...next.statistics, bucket: null, page: 1 };
        next.fillPage = 1;
        next.expandedFill = undefined;
        next.stockPage = 1;
        next.roundPage = 1;
      }
      return next;
    });
  };

  return {
    browseState,
    setBrowseState,
    browseGeneration,
    committed,
    draftQuery,
    setDraftQuery,
    queueNotice,
    setQueueNotice,
    updateBrowseState,
    runAfterDirectory,
  };
}

// Focus identities describe controls, not changing labels or DOM positions.
export function libraryFocusKey(element: Element): string | null {
  const explicit = element.getAttribute("data-library-focus");
  if (explicit) return `control:${explicit}`;
  const tab = element.getAttribute("data-mode");
  if (tab) return `tab:${tab}`;
  const label = element.getAttribute("aria-label") ?? "";
  if (element.matches(".review-queue-row") || element.closest(".review-queue-row-shell") || label.startsWith("打开") && label.includes("次交易")) return null;
  if (element.closest('[aria-label="股票列表排序"]')) {
    const column = label.split("，")[0];
    return ["最近成交", "净盈亏", "收益率"].includes(column) ? `stock-sort:${column}` : null;
  }
  if (element.closest('[aria-label="回合列表排序"]')) {
    const column = label.startsWith("按成交时间排序") ? "date" : label.startsWith("按加权收益率排序") ? "return" : /^按 .+ 净盈亏排序/.test(label) ? "pnl" : null;
    return column ? `round-sort:${column}` : null;
  }
  const pagination = element.closest('nav[aria-label="股票列表分页"], nav[aria-label="回合列表分页"]');
  if (pagination && element.matches("button")) {
    const direction = label || element.textContent?.trim();
    return direction === "上一页" || direction === "下一页" ? `page:${pagination.getAttribute("aria-label")}:${direction}` : null;
  }
  if (element.matches("summary")) {
    const text = element.textContent?.trim() ?? "";
    const name = ["绩效摘要", "原币绩效汇总", "统计详情", "原币金额", "折算用途与快照", "列设置"].find(value => text.startsWith(value));
    return name ? `summary:${name}` : null;
  }
  return label ? `label:${label}` : null;
}

function isFocusTargetVisible(element: HTMLElement): boolean {
  if (element.matches(":disabled")) return false;
  let child: HTMLElement | null = null;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (current.hidden || current.hasAttribute("inert")) return false;
    if (current.tagName === "DETAILS" && !current.hasAttribute("open") && child?.tagName !== "SUMMARY") return false;
    const style = window.getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden") return false;
    child = current;
  }
  return true;
}

type FocusRestoreOptions = {
  selectedInstrumentId: string | null;
  selectedEpisodeId: string | null;
  initialFocusKey?: string;
  focusReturnTrigger?: Element | null;
  onFocusKeyChange?: (key: string | null) => void;
  browseState: TradeLibraryBrowseState;
  onBrowseStateChange?: (state: TradeLibraryBrowseState) => void;
};

export function useTradeLibraryFocusRestore({
  selectedInstrumentId,
  selectedEpisodeId,
  initialFocusKey,
  focusReturnTrigger,
  onFocusKeyChange,
  browseState,
  onBrowseStateChange,
}: FocusRestoreOptions) {
  const sectionRef = useRef<HTMLElement>(null);
  const wasMountedForFocus = useRef(false);
  const wasInDetail = useRef(Boolean(selectedInstrumentId || selectedEpisodeId));
  useLayoutEffect(() => {
    const inDetail = Boolean(selectedInstrumentId || selectedEpisodeId);
    const returningToList = wasInDetail.current && !inDetail;
    wasInDetail.current = inDetail;
    if (!returningToList && wasMountedForFocus.current) return;
    wasMountedForFocus.current = true;
    if (inDetail || !initialFocusKey || !sectionRef.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active !== focusReturnTrigger) return;
    const target = Array.from(sectionRef.current.querySelectorAll<HTMLElement>("[aria-label], [data-mode], [data-library-focus], button, summary, [role=button]"))
      .find(element => libraryFocusKey(element) === initialFocusKey && isFocusTargetVisible(element));
    target?.focus({ preventScroll: true });
    // Only mount or returning from detail restores focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstrumentId, selectedEpisodeId, sectionRef]);

  useLayoutEffect(() => {
    onBrowseStateChange?.(browseState);
  }, [browseState, onBrowseStateChange]);

  const captureFocus = (event: React.FocusEvent<HTMLElement>) => {
    if (selectedInstrumentId || selectedEpisodeId) return;
    onFocusKeyChange?.(libraryFocusKey(event.target));
  };

  return { sectionRef, captureFocus };
}

type ScrollRestoreOptions = {
  sectionRef: React.RefObject<HTMLElement | null>;
  selectedInstrumentId: string | null;
  selectedEpisodeId: string | null;
  scrollTop: number;
  initialDirectory: boolean;
  claimDirectoryMount?: () => boolean;
  updateBrowseState: (patch: Partial<TradeLibraryBrowseState>) => void;
};

function scrollOwner(section: HTMLElement | null) {
  return section?.closest<HTMLElement>(".workspace.library-mode") ?? section;
}

export function useTradeLibraryScrollRestore({
  sectionRef,
  selectedInstrumentId,
  selectedEpisodeId,
  scrollTop,
  initialDirectory,
  claimDirectoryMount,
  updateBrowseState,
}: ScrollRestoreOptions) {
  const preparing = useRef<ReturnType<typeof prepareLibraryLayout>>(undefined);
  useLayoutEffect(() => {
    if (!claimDirectoryMount?.() || !initialDirectory || window.innerWidth < 1280) return;
    const section = sectionRef.current;
    const owner = scrollOwner(section);
    if (!section || !owner || owner === section) return;
    const request = prepareLibraryLayout(section, owner);
    preparing.current = request;
    return () => {
      request?.cancel();
      preparing.current = undefined;
    };
  }, [claimDirectoryMount, initialDirectory, sectionRef]);
  useLayoutEffect(() => { preparing.current?.check(); });
  useLayoutEffect(() => {
    const owner = scrollOwner(sectionRef.current);
    if (!owner || selectedInstrumentId || selectedEpisodeId) return;
    const captureScroll = () => {
      if (!preparing.current?.pending) updateBrowseState({ scrollTop: owner.scrollTop });
    };
    owner.addEventListener("scroll", captureScroll);
    return () => owner.removeEventListener("scroll", captureScroll);
  });
  useLayoutEffect(() => {
    const owner = scrollOwner(sectionRef.current);
    if (!selectedInstrumentId && !selectedEpisodeId && owner) owner.scrollTop = scrollTop;
    // Restore only when returning to the list; scrolling itself must not reposition it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstrumentId, selectedEpisodeId, sectionRef]);
}
