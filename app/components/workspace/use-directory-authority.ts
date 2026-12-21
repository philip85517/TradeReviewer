import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { InitialOwner, StorageState } from "./workspace-bootstrap";

import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";

export type DirectoryUpgrade = {
  promise: Promise<void>;
  resolve(): void;
  reject(reason: unknown): void;
};

export function useWorkspaceEvidence(storageState: StorageState) {
  const [evidencePublication, setEvidencePublication] = useState<RecallEvidencePublication>();
  const evidencePublicationRef = useRef<RecallEvidencePublication | undefined>(undefined);
  // During the first concurrent render the loading screen is still committed.
  // Only its successor may install write authority and the matching raw snapshot.
  const initialOwner = useRef<InitialOwner | undefined>(undefined);
  useLayoutEffect(() => {
    const owner = initialOwner.current;
    if (!owner || owner.publication !== evidencePublication || storageState !== "ready") return;
    initialOwner.current = undefined;
    owner.install();
  }, [evidencePublication, storageState]);
  return { evidencePublication, setEvidencePublication, evidencePublicationRef, initialOwner };
}

type DirectoryAuthorityInput = {
  directoryPage: boolean;
  ensureFull: () => Promise<void>;
  startRevisionAwareReload: () => Promise<void>;
  setNavigationNotice: (notice: string | null) => void;
};

export type DirectoryAuthority = {
  directoryUpgradeRef: RefObject<DirectoryUpgrade | null>;
  requireAuthoritative: () => Promise<void>;
};

/** Gives a directory a read-only view until a complete publication is committed. */
export function useDirectoryAuthority({
  directoryPage,
  ensureFull,
  startRevisionAwareReload,
  setNavigationNotice,
}: DirectoryAuthorityInput): DirectoryAuthority {
  const directoryUpgradeRef = useRef<DirectoryUpgrade | null>(null);
  const requireAuthoritative = useCallback(() => {
    if (!directoryPage) return ensureFull();
    if (directoryUpgradeRef.current) return directoryUpgradeRef.current.promise;
    const request = Promise.withResolvers<void>();
    directoryUpgradeRef.current = request;
    void startRevisionAwareReload().catch(error => {
      if (directoryUpgradeRef.current !== request) return;
      directoryUpgradeRef.current = null;
      request.reject(error);
      setNavigationNotice("完整交易读取失败，请重试。");
    });
    return request.promise;
  }, [directoryPage, ensureFull, setNavigationNotice, startRevisionAwareReload]);

  useEffect(() => () => {
    directoryUpgradeRef.current?.reject(new DOMException("Cancelled", "AbortError"));
    directoryUpgradeRef.current = null;
  }, []);

  return { directoryUpgradeRef, requireAuthoritative };
}

type CommittedDirectoryInput<Handlers extends object> = {
  directoryPage: LiveDirectoryBootstrap | undefined;
  storageState: StorageState;
  evidencePublication: RecallEvidencePublication | undefined;
  evidencePublicationRef: RefObject<RecallEvidencePublication | undefined>;
  rawExecutionsRef: RefObject<readonly unknown[] | null>;
  model: LiveDirectoryModel | undefined;
  navigationAttemptRef: RefObject<number>;
  reloadOwnerMounted: RefObject<boolean>;
  liveRevision: RefObject<string | undefined>;
  requireAuthoritative: () => Promise<void>;
  setNavigationNotice: (notice: string | null) => void;
  fullHandlers: Handlers;
  directoryUpgradeRef: RefObject<DirectoryUpgrade | null>;
};

/** Publishes handlers only alongside the full, current evidence snapshot. */
export function useCommittedDirectory<Handlers extends { entries: readonly TradeLibraryEntry[] }>({
  directoryPage,
  storageState,
  evidencePublication,
  evidencePublicationRef,
  rawExecutionsRef,
  fullHandlers,
  directoryUpgradeRef,
  model, navigationAttemptRef, reloadOwnerMounted, liveRevision, requireAuthoritative, setNavigationNotice,
}: CommittedDirectoryInput<Handlers>) {
  const committed = useRef<Handlers | undefined>(undefined);
  useLayoutEffect(() => {
    committed.current = !directoryPage && storageState === "ready" && evidencePublication &&
      evidencePublicationRef.current === evidencePublication && rawExecutionsRef.current !== null
      ? fullHandlers : undefined;
    const request = directoryUpgradeRef.current;
    if (!request || directoryPage || storageState !== "ready") return;
    directoryUpgradeRef.current = null;
    if (committed.current) request.resolve();
    else request.reject(Error("Incomplete trade snapshot"));
  }, [directoryUpgradeRef, directoryPage, evidencePublication, evidencePublicationRef, fullHandlers, rawExecutionsRef, storageState]);


  function deferNavigation(action: (api: Handlers) => void, id?: string, episodeId?: string, accountId?: string) {
    const attempt = ++navigationAttemptRef.current;
    const from = directoryPage;
    const expected = episodeId && model?.ordered.find(row => row.instrument.id === id && row.episodeId === episodeId);
    void requireAuthoritative().then(() => {
      if (attempt !== navigationAttemptRef.current || !reloadOwnerMounted.current) return;
      const api = committed.current;
      if (!api || from?.liveIndexRevision !== liveRevision.current ||
          (id && !api.entries.some(entry => entry.instrument.id === id &&
            entry.instrument.market === from?.liveDirectory.instruments.find(x => x.instrument.id === id)?.instrument.market &&
            entry.episodes.some(({ episode }) => (!episodeId || (expected && episode.id === episodeId &&
              episode.accountId === expected.accountId)) && (!accountId || episode.accountId === accountId))))) {
        setNavigationNotice("交易数据已变化，请重新选择。");
        return;
      }
      action(api);
    }).catch(() => undefined);
  }

  return { getCommitted: () => committed.current, deferNavigation };
}
