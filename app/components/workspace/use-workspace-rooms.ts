import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  type RefObject,
} from "react";
import { useRoomShell, type Room } from "../shell/app-shell";
import type { RecallLeaveDestination, RecallLeaveGuard } from "../recall/recall-workspace";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { TradeLibraryBrowseState } from "../library/trade-library";
import type { LibraryQueueSelectionSnapshot } from "../library/library-queue-orchestration";
import type { RoomPendingSourceSnapshot } from "../../lib/reviews/trading-room-pending";
import type { ReviewChartLocateRequest } from "../../lib/replay/chart-location";
import type { NavigationRead, WorkspaceView } from "./workspace-bootstrap";
import { FULL_CONTEXT_KEY } from "../home/full-library";
import { useWorkspaceHistory } from "./use-workspace-history";
import type { ReviewReturnView } from "./workspace-review-routing";

export type WorkspaceDataTab = "market" | "import" | "quality" | "index";
const labels = {
  home: "首页", library: "交易库", insights: "分析", strategy: "策略", data: "数据", settings: "设置",
} as const;

export type UseWorkspaceRoomStateOptions = {
  initialWorkspaceView: WorkspaceView;
  initialReviewReturnView: ReviewReturnView;
  initialDashboardOpened: boolean;
  initialLibraryBrowseState: () => TradeLibraryBrowseState | undefined;
  initialLibraryFocus?: string;
  sharedScope?: SharedScope;
};

/** State shared by the room rail, browser history and the review leave guard. */
export function useWorkspaceRoomState({
  initialWorkspaceView,
  initialReviewReturnView,
  initialDashboardOpened,
  initialLibraryBrowseState,
  initialLibraryFocus,
  sharedScope,
}: UseWorkspaceRoomStateOptions) {
  const [libraryBrowseState, setLibraryBrowseState] = useState(initialLibraryBrowseState);
  const libraryBrowseByNature = useRef(new Map<SharedScope["nature"], TradeLibraryBrowseState>());
  const [libraryFocusByNature, setLibraryFocusByNature] = useState<Partial<Record<SharedScope["nature"], string>>>(() => (
    initialLibraryFocus ? { live: initialLibraryFocus } : {}
  ));
  const [librarySourceSnapshot, setLibrarySourceSnapshot] = useState<RoomPendingSourceSnapshot | null>(null);
  const [dashboardRestoreContext, setDashboardRestoreContext] = useState<RoomPendingSourceSnapshot | null>(null);
  const [reviewQueueIds, setReviewQueueIds] = useState<string[]>();
  // Kept in the workspace owner so leaving the library for a single review
  // does not discard its temporary checkbox selection. TradeLibrary still
  // validates the scope before exposing it again.
  const [libraryQueueSelection, setLibraryQueueSelection] = useState<LibraryQueueSelectionSnapshot>();
  // The library itself is unmounted in other rooms. A scope change there
  // must also clear the selection, even if the user returns to the old account.
  const scopeKey = useMemo(() => sharedScope && JSON.stringify([
    sharedScope.nature, sharedScope.simulationRunId,
    [...sharedScope.accountIds].sort(), sharedScope.reportCurrency,
  ]), [sharedScope]);
  const [previousScope, setPreviousScope] = useState(scopeKey);
  if (previousScope !== scopeKey) {
    setPreviousScope(scopeKey);
    if (libraryQueueSelection?.ids.length) setLibraryQueueSelection(undefined);
  }
  const [navigationNotice, setNavigationNotice] = useState<string | null>(null);
  const [activeView, setActiveViewState] = useState<WorkspaceView>(initialWorkspaceView);
  const [dashboardOpened, setDashboardOpened] = useState(initialDashboardOpened);
  const [settingsOpened, setSettingsOpened] = useState(initialWorkspaceView === "settings");
  const [reviewReturnView, setReviewReturnView] = useState<ReviewReturnView>(initialReviewReturnView);
  const [dataTab, setDataTab] = useState<WorkspaceDataTab>();

  const recallLeaveGuardRef = useRef<RecallLeaveGuard | null>(null);
  const dataCheckAliveRef = useRef(false);
  const fullDataRevealHandlerRef = useRef<((episodeId: string) => boolean) | null>(null);
  const navigationAttemptRef = useRef(0);
  const liveRevision = useRef<string | undefined>(undefined);
  const reloadForNavigation = useRef<((read: NavigationRead) => Promise<boolean | undefined>) | undefined>(undefined);
  const workspaceRoot = useRef<HTMLElement>(null);
  const notificationOrigin = useRef<ReviewReturnView | null>(null);

  useEffect(() => {
    dataCheckAliveRef.current = true;
    return () => { dataCheckAliveRef.current = false; };
  }, []);

  const registerFullDataRevealHandler = useCallback((handler: (episodeId: string) => boolean) => {
    fullDataRevealHandlerRef.current = handler;
    return () => {
      if (fullDataRevealHandlerRef.current === handler) fullDataRevealHandlerRef.current = null;
    };
  }, []);
  const registerRecallLeaveGuard = useCallback((guard: RecallLeaveGuard | null) => {
    recallLeaveGuardRef.current = guard;
  }, []);

  useLayoutEffect(() => {
    if (activeView !== "data" && activeView !== "settings") return;
    const page = workspaceRoot.current?.querySelector<HTMLElement>(".workspace.data-management-mode");
    if (page) page.scrollTop = 0;
  }, [activeView]);

  useLayoutEffect(() => {
    if (activeView === "review") return;
    const origin = notificationOrigin.current;
    notificationOrigin.current = null;
    if (origin === activeView && document.activeElement === document.body) {
      workspaceRoot.current
        ?.querySelector<HTMLButtonElement>("[data-notification-trigger]")
        ?.focus({ preventScroll: true });
    }
  }, [activeView]);

  return {
    libraryBrowseState, setLibraryBrowseState, libraryBrowseByNature,
    libraryFocusByNature, setLibraryFocusByNature,
    librarySourceSnapshot, setLibrarySourceSnapshot,
    dashboardRestoreContext, setDashboardRestoreContext, reviewQueueIds, setReviewQueueIds,
    libraryQueueSelection, setLibraryQueueSelection,
    navigationNotice, setNavigationNotice, activeView, setActiveViewState,
    dashboardOpened, setDashboardOpened, settingsOpened, setSettingsOpened,
    reviewReturnView, setReviewReturnView, dataTab, setDataTab,
    recallLeaveGuardRef, dataCheckAliveRef, fullDataRevealHandlerRef,
    navigationAttemptRef, liveRevision, reloadForNavigation, workspaceRoot, notificationOrigin,
    registerFullDataRevealHandler, registerRecallLeaveGuard,
  };
}

export type WorkspaceViewActionsOptions = {
  activeView: WorkspaceView;
  setActiveViewState: (view: WorkspaceView) => void;
  navigationAttemptRef: RefObject<number>;
  recallLeaveGuardRef: RefObject<RecallLeaveGuard | null>;
  reloadOwnerMounted: RefObject<boolean>;
  setNavigationNotice: (notice: string | null) => void;
  commitHistory: (view: WorkspaceView) => void;
  setDataTab: (tab: WorkspaceDataTab) => void;
  setDashboardOpened: (opened: boolean) => void;
  setSettingsOpened: (opened: boolean) => void;
  cancelTraversal: () => void;
  dashboardAvailable: boolean;
  directoryPage: boolean;
  requireAuthoritative: () => Promise<void>;
  isScoped: boolean;
  ensureFull: () => Promise<void>;
  sharedScopeRef: RefObject<SharedScope>;
  libraryBrowseByNature: RefObject<Map<SharedScope["nature"], TradeLibraryBrowseState>>;
  setLibraryBrowseState: (state: TradeLibraryBrowseState) => void;
  invalidatePendingImportedReplayRestore: () => void;
  demoModel: boolean;
  stopDemoPlayback: (reason: "leave") => void;
  setLocateRequest: (value: ReviewChartLocateRequest | undefined) => void;
  prepareInsightReturn: () => void;
};

export function createWorkspaceViewActions(options: WorkspaceViewActionsOptions) {
  function requestRoomNavigation(destination: RecallLeaveDestination, navigate: () => void) {
    const attempt = ++options.navigationAttemptRef.current;
    const guard = options.activeView === "review" ? options.recallLeaveGuardRef.current : null;
    if (!guard) { navigate(); return; }
    void guard(destination).then(allowed => {
      if (allowed && options.reloadOwnerMounted.current && attempt === options.navigationAttemptRef.current) navigate();
    }).catch(() => options.setNavigationNotice("复盘尚未保存，请重试保存后再离开。"));
  }

  function commitActiveView(next: WorkspaceView, nextDataTab?: WorkspaceDataTab) {
    if (options.activeView === "review" && next !== "review" && options.demoModel) {
      options.stopDemoPlayback("leave");
      options.setLocateRequest(undefined);
    }
    options.commitHistory(next);
    if (next === "dashboard") options.setDashboardOpened(true);
    if (next === "settings") options.setSettingsOpened(true);
    if (nextDataTab && next === "data") options.setDataTab(nextDataTab);
    if (next === "insights") options.prepareInsightReturn();
    options.setActiveViewState(next);
  }

  function setActiveView(
    requested: WorkspaceView,
    nextDataTab?: WorkspaceDataTab,
    fullDataReady = false,
  ) {
    const next = requested === "dashboard" && !options.dashboardAvailable ? "library" : requested;
    const attempt = ++options.navigationAttemptRef.current;
    if (options.directoryPage && next !== "library" && !fullDataReady) {
      void options.requireAuthoritative().then(() => {
        if (attempt === options.navigationAttemptRef.current) setActiveView(next, nextDataTab, true);
      }).catch(() => { if (attempt === options.navigationAttemptRef.current) options.cancelTraversal(); });
      return;
    }
    if (!fullDataReady && options.isScoped && next !== "library" && next !== "review") {
      void options.ensureFull().then(() => {
        if (attempt === options.navigationAttemptRef.current) setActiveView(next, nextDataTab, true);
      }).catch(() => { if (attempt === options.navigationAttemptRef.current) options.cancelTraversal(); });
      return;
    }
    if (options.activeView === "library" && next !== "library") {
      const snapshot = options.libraryBrowseByNature.current.get(options.sharedScopeRef.current.nature);
      if (snapshot) options.setLibraryBrowseState(snapshot);
    }
    if (options.activeView === "review" && next !== "review") options.invalidatePendingImportedReplayRestore();
    if (options.activeView !== "review" || next === "review" || !options.recallLeaveGuardRef.current) {
      commitActiveView(next, nextDataTab);
      return;
    }
    void options.recallLeaveGuardRef.current(next === "dashboard" ? labels.home : labels[next]).then(allowed => {
      if (allowed && attempt === options.navigationAttemptRef.current) commitActiveView(next, nextDataTab);
    }).catch(() => options.setNavigationNotice("复盘尚未保存，请重试保存后再离开。"));
  }

  return { requestRoomNavigation, setActiveView };
}

export type UseWorkspaceRoomsOptions = {
  enabled: boolean;
  contentReady: boolean;
  current: Room;
  inert?: boolean;
  activeView: WorkspaceView;
  root: RefObject<HTMLElement | null>;
  homeReturnTo?: string;
  librarySourceSnapshot: RoomPendingSourceSnapshot | null;
  onReturnToDashboardSource: () => void;
  onReturnToLibrary: () => void;
  onRoomView: (room: Exclude<Room, "home" | "library" | "strategy">) => void;
  setPlaying: (playing: boolean) => void;
  requestRoomNavigation: (destination: RecallLeaveDestination, navigate: () => void) => void;
  saveList: () => void;
};

export function useWorkspaceRooms(options: UseWorkspaceRoomsOptions) {
  const shell = useRoomShell(options.enabled ? {
    current: options.current,
    inert: options.inert,
    // Keep copied/new-tab home navigation on the same return contract as a
    // plain click. The current production contract is `/home`; retaining the
    // consumer-owned value also keeps future return URLs from being flattened.
    hrefForRoom: room => room === "home" ? options.homeReturnTo ?? "/home" : undefined,
    onSelect: selectRoom,
  } : null);
  const workspaceHistory = useWorkspaceHistory({
    enabled: options.enabled, contentReady: options.contentReady,
    view: options.activeView, root: options.root, select: selectRoom,
    guard: (room, proceed) => options.requestRoomNavigation(labels[room], proceed),
    saveList: options.saveList,
  });

  // Back consumes the one-shot home context. Forward can revisit this library entry.
  useEffect(() => {
    if (options.homeReturnTo !== "/home") return;
    function captureSource() {
      if (window.location.pathname !== "/trades" || history.state?.tradeLibrarySource) return;
      try {
        const raw = sessionStorage.getItem(FULL_CONTEXT_KEY);
        if (!raw) return;
        const target = JSON.parse(raw)?.libraryHref;
        if (typeof target !== "string" || !target.startsWith("/trades?")) return;
        // The live list reorders source parameters and may add its own market filter.
        const expected = new URL(target, window.location.origin);
        const current = new URL(window.location.href);
        current.searchParams.delete("browseMarket");
        current.searchParams.sort();
        expected.searchParams.sort();
        if (current.pathname !== expected.pathname || current.search !== expected.search) return;
        history.replaceState({ ...history.state, tradeLibrarySource: raw }, "");
        // The source now belongs to this entry. A bare /trades visit must not inherit it.
        sessionStorage.removeItem(FULL_CONTEXT_KEY);
      } catch { /* A missing or unreadable source must not block library navigation. */ }
    }
    // The router may commit the destination URL after mounting the workspace.
    if (window.location.pathname === "/trades") return captureSource();
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    const afterCommit = () => {
      if (window.location.pathname !== "/trades") return;
      navigation?.removeEventListener("currententrychange", afterCommit);
      captureSource();
    };
    navigation?.addEventListener("currententrychange", afterCommit);
    const frame = requestAnimationFrame(afterCommit);
    return () => {
      cancelAnimationFrame(frame);
      navigation?.removeEventListener("currententrychange", afterCommit);
    };
  }, [options.homeReturnTo, options.contentReady]);

  function leaveWorkspace(href: string) {
    if (href === "/home" && options.homeReturnTo === href) {
      const source = history.state?.tradeLibrarySource;
      try {
        if (typeof source === "string") sessionStorage.setItem(FULL_CONTEXT_KEY, source);
        else sessionStorage.removeItem(FULL_CONTEXT_KEY);
      } catch { /* Home can still open without session storage. */ }
    }
    workspaceHistory.prepareDeparture();
    shell.push(href);
  }

  function selectRoom(room: Room) {
    const navigate = () => {
      options.setPlaying(false);
      switch (room) {
        case "strategy":
          leaveWorkspace("/strategy");
          break;
        case "home":
          if (!options.homeReturnTo && options.librarySourceSnapshot) options.onReturnToDashboardSource();
          else leaveWorkspace(options.homeReturnTo ?? "/home");
          break;
        case "library":
          options.onReturnToLibrary();
          break;
        case "insights":
        case "data":
        case "settings":
          options.onRoomView(room);
          break;
      }
    };
    // The embedded menu already flushes the review for local switches. Strategy
    // leaves the workspace, so it must retain the review's unsaved-change guard
    // even when the narrow-screen fallback owns the navigation.
    if (!shell.shared && room !== "home" && room !== "insights" && room !== "strategy") navigate();
    else options.requestRoomNavigation(labels[room], navigate);
  }
  return { shell, workspaceHistory, selectRoom, leaveWorkspace };
}
