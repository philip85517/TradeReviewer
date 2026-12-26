import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  DEFAULT_SHARED_SCOPE,
  normalizeSharedScope,
  type SharedScope,
} from "../../lib/reviews/shared-scope";
import { writeCanonicalSharedScope } from "../../lib/storage/migration-browser-alias";
import { libraryFocusKey } from "../library/library-focus-key";
import { normalizeTradeLibraryBrowseState, type TradeLibraryBrowseState } from "../library/library-browse-state";
import type { TradingViewAccountMigrationAlias } from "../../lib/storage/tradingview-account-migration-client";

export type WorkspaceHomeLibraryScopeEntry = {
  accounts: string[];
  from: string | null;
  to: string | null;
  reportCurrency?: SharedScope["reportCurrency"];
};

export function useWorkspaceScopeState(homeLibraryEntry?: WorkspaceHomeLibraryScopeEntry) {
  const [homeActivityRange, setHomeActivityRange] = useState(
    homeLibraryEntry ? { from: homeLibraryEntry.from, to: homeLibraryEntry.to } : null,
  );
  const [sharedScope, setSharedScope] = useState<SharedScope>(() => homeLibraryEntry ? {
    ...DEFAULT_SHARED_SCOPE,
    reportCurrency: homeLibraryEntry.reportCurrency ?? "CNY",
    accountIds: homeLibraryEntry.accounts,
  } : DEFAULT_SHARED_SCOPE);
  const [sharedScopeRestored, setSharedScopeRestored] = useState(false);
  const sharedScopeRef = useRef(sharedScope);
  const sharedScopeChangeGeneration = useRef(0);
  const sharedScopeInitialized = useRef(false);
  const sharedScopeByNature = useRef(new Map<SharedScope["nature"], SharedScope>());
  const sharedScopeRequestGeneration = useRef(0);
  const focusInteractionGeneration = useRef(0);
  const [libraryFocusRestoreOverride, setLibraryFocusRestoreOverride] = useState<string | null | undefined>(undefined);
  const [libraryFocusReturnTrigger, setLibraryFocusReturnTrigger] = useState<Element | null>(null);

  useEffect(() => {
    const markInteraction = () => { focusInteractionGeneration.current += 1; };
    document.addEventListener("focusin", markInteraction, true);
    document.addEventListener("pointerdown", markInteraction, true);
    document.addEventListener("keydown", markInteraction, true);
    return () => {
      document.removeEventListener("focusin", markInteraction, true);
      document.removeEventListener("pointerdown", markInteraction, true);
      document.removeEventListener("keydown", markInteraction, true);
    };
  }, []);

  const [aliasRecoveryState, setAliasRecoveryState] = useState<"loading" | "ready" | "error">("loading");
  const [aliasRecoveryError, setAliasRecoveryError] = useState<string | null>(null);
  const [aliasRecoveryAttempt, setAliasRecoveryAttempt] = useState(0);
  // Bootstrap owns this read. Settings consumes the scoped result instead of
  // issuing a second active-alias request when it mounts.
  const [activeAliases, setActiveAliases] = useState<readonly TradingViewAccountMigrationAlias[] | null>(null);

  useEffect(() => {
    if (!sharedScopeRestored) return;
    try {
      writeCanonicalSharedScope(window.localStorage, sharedScope);
    } catch {
      // A disabled browser store must not affect the hydrated SQLite ledger.
    }
  }, [sharedScope, sharedScopeRestored]);

  return {
    homeActivityRange,
    setHomeActivityRange,
    sharedScope,
    setSharedScope,
    setSharedScopeRestored,
    sharedScopeRef,
    sharedScopeChangeGeneration,
    sharedScopeInitialized,
    sharedScopeByNature,
    sharedScopeRequestGeneration,
    focusInteractionGeneration,
    libraryFocusRestoreOverride,
    setLibraryFocusRestoreOverride,
    libraryFocusReturnTrigger,
    setLibraryFocusReturnTrigger,
    aliasRecoveryState,
    setAliasRecoveryState,
    aliasRecoveryError,
    setAliasRecoveryError,
    aliasRecoveryAttempt,
    setAliasRecoveryAttempt,
    activeAliases,
    setActiveAliases,
  };
}

type WorkspaceScopeChangeInput = {
  setScope: Dispatch<SetStateAction<SharedScope>>;
  scopeRef: RefObject<SharedScope>;
  scopeChangeGeneration: RefObject<number>;
  scopeRequestGeneration: RefObject<number>;
  scopeByNature: RefObject<Map<SharedScope["nature"], SharedScope>>;
  focusInteractionGeneration: RefObject<number>;
  isScoped: boolean;
  ensureFull: () => Promise<void>;
  setRetained: (value: undefined) => void;
  /** Clear transient library selection while the shared account/run scope changes. */
  setLibraryQueueSelection?: (snapshot: undefined) => void;
  libraryBrowseByNature: RefObject<Map<SharedScope["nature"], TradeLibraryBrowseState>>;
  setLibraryBrowseState: Dispatch<SetStateAction<TradeLibraryBrowseState | undefined>>;
  setLibraryFocusRestoreOverride: Dispatch<SetStateAction<string | null | undefined>>;
};

export function useWorkspaceScopeChange({
  setScope,
  scopeRef,
  scopeChangeGeneration,
  scopeRequestGeneration,
  scopeByNature,
  focusInteractionGeneration,
  isScoped,
  ensureFull,
  setRetained,
  setLibraryQueueSelection,
  libraryBrowseByNature,
  setLibraryBrowseState,
  setLibraryFocusRestoreOverride,
}: WorkspaceScopeChangeInput) {
  const updateSharedScope = useCallback(function applyScope(
    patch: Partial<SharedScope>,
    fullDataReady = false,
    explicitSource = false,
    focusGeneration = focusInteractionGeneration.current,
  ) {
    if (!fullDataReady) {
      const generation = ++scopeRequestGeneration.current;
      if (isScoped) {
        void ensureFull().then(() => {
          if (generation === scopeRequestGeneration.current) {
            applyScope(patch, true, explicitSource, focusGeneration);
          }
        }).catch(() => undefined);
        return;
      }
    }
    scopeChangeGeneration.current += 1;
    setRetained(undefined);
    // A scope can change while the library is unmounted in review. Clear the
    // owner snapshot at the actual transition so A→B→A cannot revive A's
    // transient checkboxes on a later return.
    setLibraryQueueSelection?.(undefined);
    const current = scopeRef.current;
    const switching = patch.nature && patch.nature !== current.nature;
    if (switching) scopeByNature.current.set(current.nature, current);
    const saved = switching ? scopeByNature.current.get(patch.nature!) : undefined;
    const nextPatch = switching ? {
      accountIds: saved?.accountIds ?? [],
      simulationRunId: saved?.simulationRunId ?? null,
      ...patch,
    } : patch;
    const next = normalizeSharedScope({ ...current, ...nextPatch });
    // Validate a run only after the full-data render below. An upgrade's
    // continuation may still close over the previous scoped entries.
    if (switching && !explicitSource) {
      const active = document.activeElement;
      const userMoved = focusGeneration !== focusInteractionGeneration.current;
      const insideLibrary = active?.closest(".trade-library");
      setLibraryFocusRestoreOverride(userMoved ? (insideLibrary && active ? libraryFocusKey(active) : null) : undefined);
      setLibraryBrowseState(libraryBrowseByNature.current.get(next.nature) ??
        normalizeTradeLibraryBrowseState({ tradeNature: next.nature }, "stocks"));
    }
    scopeRef.current = next;
    setScope(next);
  }, [ensureFull, focusInteractionGeneration, isScoped, libraryBrowseByNature, scopeByNature, scopeChangeGeneration, scopeRef, scopeRequestGeneration, setLibraryBrowseState, setLibraryFocusRestoreOverride, setLibraryQueueSelection, setRetained, setScope]);

  return { updateSharedScope };
}
