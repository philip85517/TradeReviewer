import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EMPTY_GLOBAL_MARKET_REFRESH, type GlobalMarketRefreshState } from "../global-market-refresh";
import { isDefaultDirectoryLocation } from "./bootstrap-scope";
import type { MarketHydrationInFlight } from "./use-market-refresh-controller";
import { RefreshCancellationService } from "../../lib/market/refresh-cancellation";
import { useHomeMarketReadScheduler } from "./use-home-market-read-scheduler";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import { ApiMarketDataRepository } from "../../lib/storage/sqlite-repositories";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import { initialHoldingBatch, type InstrumentMarketState } from "./market-read";
import type { QuoteBatch, WorkspaceBootstrapInput } from "./workspace-bootstrap";

export function useWorkspaceMarketSession(storageClient: SqliteHttpClient) {
  const marketDataRepository = useMemo(
    () => new ApiMarketDataRepository(storageClient),
    [storageClient],
  );
  const marketReadScheduler = useHomeMarketReadScheduler(marketDataRepository);

  // This projection is tied to one bootstrap and must never seed the full candle cache.
  const [directoryPage, setDirectoryPage] = useState<LiveDirectoryBootstrap>();
  // Returning from another view must not put an interactive page back into first load.
  const directoryMounted = useRef(false);
  const claimDirectoryMount = useCallback(() => {
    if (directoryMounted.current) return false;
    directoryMounted.current = true;
    return isDefaultDirectoryLocation();
  }, []);
  const [quoteOwner, setQuoteOwner] = useState<RecallEvidencePublication>();
  const [quoteBatch, setQuoteBatch] = useState<QuoteBatch>();
  const discardExpiredQuote = useEffectEvent((expired: QuoteBatch) => {
    setQuoteBatch(current => current === expired ? undefined : current);
  });
  // A first quote is valid only for the directory and session that committed it.
  const acceptedInitial = useRef<typeof quoteBatch>(undefined);
  useLayoutEffect(() => {
    if (acceptedInitial.current?.owner !== directoryPage) acceptedInitial.current = undefined;
    if (!directoryPage || quoteBatch?.owner !== directoryPage || !quoteBatch.initial) return;
    // Transitions can cross a market close. Recheck at the whole-second session
    // boundary before paint, while the original batch still owns this directory.
    const { at, signal } = quoteBatch.initial;
    const now = new Date();
    if (!signal.aborted && (Math.floor(at.getTime() / 1000) === Math.floor(now.getTime() / 1000) ||
        initialHoldingBatch(directoryPage, now))) {
      acceptedInitial.current = quoteBatch;
      return;
    }
    acceptedInitial.current = undefined;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    discardExpiredQuote(quoteBatch);
  }, [directoryPage, quoteBatch]);
  const [detailDailyId, setDetailDailyId] = useState<string>();

  const [marketStates, setMarketStates] = useState<
    Record<string, InstrumentMarketState>
  >({});
  const [marketDataJobs, setMarketDataJobs] = useState<
    Record<string, MarketDataJob>
  >({});
  const [marketDataRefresh, setMarketDataRefresh] =
    useState<GlobalMarketRefreshState>(EMPTY_GLOBAL_MARKET_REFRESH);
  const [failedMarketDataIds, setFailedMarketDataIds] = useState<string[]>([]);
  const [hydratedMarketIds, setHydratedMarketIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [marketIntradayReadyKeys, setMarketIntradayReadyKeys] = useState<Record<string, string>>({});
  const [marketReadAttempt, setMarketReadAttempt] = useState(0);

  const marketDataRequestSequences = useRef<Record<string, number>>({});
  const marketDataJobsRef = useRef<Record<string, MarketDataJob>>({});
  const marketDataAbortControllers = useRef<Record<string, AbortController>>({});
  const refreshCancellation = useRef(new RefreshCancellationService());
  const marketHydrationKeys = useRef(new Map<string, string>());
  const marketHydrationInFlight = useRef(new Map<string, MarketHydrationInFlight>());
  const marketIntradayKeys = useRef(new Map<string, string>());

  const bootstrapQuotes = {
    marketDataJobsRef,
    acceptedInitial,
    marketHydrationKeys,
    marketHydrationInFlight,
    marketIntradayKeys,
  } satisfies WorkspaceBootstrapInput["refs"]["quotes"];
  const bootstrapMarket = {
    setMarketDataJobs,
    setMarketStates,
    setQuoteBatch,
    setFailedMarketDataIds,
    setMarketDataRefresh,
    setHydratedMarketIds,
    setQuoteOwner,
  } satisfies WorkspaceBootstrapInput["actions"]["market"];

  return {
    marketDataRepository,
    marketReadScheduler,
    directoryPage,
    setDirectoryPage,
    claimDirectoryMount,
    quoteOwner,
    quoteBatch,
    marketStates,
    marketDataJobs,
    marketDataRefresh,
    failedMarketDataIds,
    hydratedMarketIds,
    marketIntradayReadyKeys,
    setMarketIntradayReadyKeys,
    marketReadAttempt,
    setMarketReadAttempt,
    detailDailyId,
    setDetailDailyId,
    marketDataRequestSequences,
    marketDataAbortControllers,
    refreshCancellation,
    bootstrapQuotes,
    bootstrapMarket,
  };
}
