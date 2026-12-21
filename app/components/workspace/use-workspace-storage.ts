import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  LocalizedMetadataHydrationQueue,
  mergeLocalizedMetadata,
  mergeLocalizedMetadataFailures,
} from "../../lib/reviews/localized-metadata-hydration";
import { createActiveAliasLoader, type ActiveAliasLoader } from "../../lib/storage/migration-browser-alias";
import { ApiInstrumentMetadataRepository } from "../../lib/storage/sqlite-repositories";
import { createSqliteHttpClient, type SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";

type WorkspaceStorage = ReturnType<typeof useWorkspaceStorage>;

export function useWorkspaceStorage(
  storageClientOverride?: SqliteHttpClient,
  activeAliasLoaderOverride?: ActiveAliasLoader,
) {
  const [{ storageClient, ownsDecodedBootstrap }] = useState(() => ({
    storageClient: storageClientOverride ?? createSqliteHttpClient(),
    ownsDecodedBootstrap: storageClientOverride === undefined,
  }));
  const [activeAliasLoader] = useState<ActiveAliasLoader>(() =>
    activeAliasLoaderOverride ?? (storageClientOverride ? async () => [] : createActiveAliasLoader()),
  );
  const metadataRepository = useMemo(
    () => new ApiInstrumentMetadataRepository(storageClient),
    [storageClient],
  );
  const [storedInstruments, setStoredInstruments] = useState<StoredInstrument[]>([]);
  const [localizedMetadataFailures, setLocalizedMetadataFailures] = useState<ReadonlySet<string>>(() => new Set());

  return {
    storageClient,
    ownsDecodedBootstrap,
    activeAliasLoader,
    metadataRepository,
    storedInstruments,
    setStoredInstruments,
    localizedMetadataFailures,
    setLocalizedMetadataFailures,
  };
}

type WorkspaceMetadataStorage = Pick<
  WorkspaceStorage,
  | "storageClient"
  | "metadataRepository"
  | "storedInstruments"
  | "setStoredInstruments"
  | "setLocalizedMetadataFailures"
>;

export function useWorkspaceMetadata(
  storage: WorkspaceMetadataStorage,
  {
    localizeVisibleOnly,
    isScoped,
    hydrated,
  }: {
    localizeVisibleOnly: boolean;
    isScoped: boolean;
    hydrated: boolean;
  },
) {
  const {
    storageClient,
    metadataRepository,
    storedInstruments,
    setStoredInstruments,
    setLocalizedMetadataFailures,
  } = storage;
  const localizedHydrationQueue = useRef<LocalizedMetadataHydrationQueue | null>(null);
  if (localizedHydrationQueue.current === null) {
    localizedHydrationQueue.current = new LocalizedMetadataHydrationQueue(new Set<string>());
  }

  useEffect(() => {
    if (localizeVisibleOnly || isScoped || !hydrated || storedInstruments.length === 0) return;
    localizedHydrationQueue.current?.enqueue(storedInstruments);
  }, [localizeVisibleOnly, hydrated, storedInstruments, isScoped]);

  // Only the full publication can persist metadata. Keep page demand separate
  // from the runner so sorting and paging don't abort work already in flight.
  const localizeLibraryPage = useCallback((ids: ReadonlySet<string>) => {
    localizedHydrationQueue.current?.enqueue(storedInstruments.filter(row => ids.has(row.id)));
  }, [storedInstruments]);

  useEffect(() => {
    if (isScoped || !hydrated || !storageClient.getInstrumentMetadata || !storageClient.putInstrumentMetadata) return;
    const controller = new AbortController();
    const queue = localizedHydrationQueue.current;
    if (!queue) return () => controller.abort();
    void queue.run({
      repository: metadataRepository,
      fetcher: fetch,
      signal: controller.signal,
      reload: async (ids) => {
        const wanted = new Set(ids);
        return (await storageClient.getInstrumentMetadata!(ids, controller.signal)).instruments.filter(row => wanted.has(row.id));
      },
      onProgress: (refreshed) => setStoredInstruments(current => controller.signal.aborted ? current : mergeLocalizedMetadata(current, refreshed)),
      onSettled: (outcomes) => setLocalizedMetadataFailures(current => controller.signal.aborted
        ? current
        : mergeLocalizedMetadataFailures(current, outcomes)),
    }).catch(() => undefined);
    return () => controller.abort();
  }, [hydrated, metadataRepository, setLocalizedMetadataFailures, setStoredInstruments, storageClient, isScoped]);

  return localizeLibraryPage;
}
