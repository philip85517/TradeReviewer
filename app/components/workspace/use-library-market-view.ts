import { noEligibleHours } from "../../lib/storage/market-job-contract";
import { useMemo } from "react";

import type { MarketProjection } from "../../lib/market/library-market-client";
import {
  displayMarketDataStatus,
  marketDataStatusLabel,
  type MarketDataSyncStatus,
} from "../../lib/market/sync-status";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { QuoteBatch } from "./workspace-bootstrap";
import {
  applyPersistedMarketDataJob,
  displaySavedMarketDataStatus,
  emptyMarketState,
  liveLibraryMarketLabel,
  type InstrumentMarketState,
} from "./market-read";

export function useLibraryMarketView({
  pageInstruments,
  importedInstruments,
  marketStates,
  marketDataJobs,
  hydratedMarketIds,
  listBatch,
  showLiveCoverage,
}: {
  pageInstruments: readonly (
    | InstrumentTradeSummary
    | LiveDirectoryBootstrap["liveDirectory"]["instruments"][number]
  )[];
  importedInstruments: readonly InstrumentTradeSummary[];
  marketStates: Readonly<Record<string, InstrumentMarketState>>;
  marketDataJobs: Readonly<Record<string, MarketDataJob>>;
  hydratedMarketIds: ReadonlySet<string>;
  listBatch: QuoteBatch | undefined;
  showLiveCoverage: boolean;
}) {
  const marketDataCandles = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map((summary) => [
          summary.instrument.id,
          marketStates[summary.instrument.id]?.daily ?? [],
        ]),
      ),
    [pageInstruments, marketStates],
  );

  const dailyCoverageByInstrument = useMemo(
    () =>
      Object.fromEntries(
        importedInstruments.map((summary) => [
          summary.instrument.id,
          marketStates[summary.instrument.id]?.dailyCoverage ?? [],
        ]),
      ),
    [importedInstruments, marketStates],
  );

  const listQuotes = useMemo(() => {
    if (!listBatch) return undefined;
    const visible = new Map<string, MarketProjection>();
    for (const [id, item] of listBatch.values) {
      const state = marketStates[id];
      if (
        (!hydratedMarketIds.has(id) && state?.dailyStatus !== "syncing") ||
        (state?.dailyStatus === "storage-error" && !state.daily.length)
      ) {
        visible.set(id, item);
      }
    }
    return visible;
  }, [listBatch, hydratedMarketIds, marketStates]);

  const listStates = useMemo(() => {
    if (!listQuotes?.size) return marketStates;
    const next = { ...marketStates };
    for (const [id, item] of listQuotes) {
      // A persisted job failure predates the successful projection. Only
      // a completed full read can supersede it with a current read error.
      if (
        hydratedMarketIds.has(id) &&
        marketStates[id]?.dailyStatus === "storage-error"
      ) {
        continue;
      }
      next[id] = applyPersistedMarketDataJob(
        { ...emptyMarketState(), dailyStatus: item.dailyStatus },
        marketDataJobs[id],
        item.hasDaily || item.hasCoverage,
      );
    }
    return next;
  }, [listQuotes, marketStates, marketDataJobs, hydratedMarketIds]);

  const marketDataStatuses = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map((summary) => {
          const state = listStates[summary.instrument.id];
          const savedHourly = marketDataJobs[summary.instrument.id]?.intervals.find(item => item.interval === "1h");
          return [
            summary.instrument.id,
            displayMarketDataStatus(
              state?.dailyStatus ?? ("not-requested" satisfies MarketDataSyncStatus),
              state?.intradayStatus ?? ("not-requested" satisfies MarketDataSyncStatus),
              {
                hasDailyData:
                  listQuotes?.get(summary.instrument.id)?.hasDaily ??
                  Boolean(state?.daily.length),
                hasIntradayData: Boolean(state?.intraday.length),
                intradayJobStatus: noEligibleHours(savedHourly)
                  ? "complete"
                  : displaySavedMarketDataStatus(savedHourly?.status ?? "not-requested"),
              },
            ),
          ];
        }),
      ),
    [pageInstruments, marketDataJobs, listStates, listQuotes],
  );

  const marketDataLabels = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map(({ instrument: { id } }) => {
          const state = listStates[id];
          return [
            id,
            showLiveCoverage
              ? liveLibraryMarketLabel(
                  state,
                  listQuotes?.get(id),
                  hydratedMarketIds.has(id),
                  marketDataJobs[id],
                )
              : `日线：${marketDataStatusLabel(
                  state?.dailyStatus ?? "not-requested",
                )}；1H：${marketDataStatusLabel(
                  state?.intradayStatus ?? "not-requested",
                )}`,
          ];
        }),
      ),
    [
      pageInstruments,
      listStates,
      showLiveCoverage,
      listQuotes,
      hydratedMarketIds,
      marketDataJobs,
    ],
  );

  const marketDataDailyStatuses = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map(({ instrument }) => [
          instrument.id,
          listStates[instrument.id]?.dailyStatus ??
            ("not-requested" satisfies MarketDataSyncStatus),
        ]),
      ),
    [pageInstruments, listStates],
  );

  return {
    marketDataCandles,
    dailyCoverageByInstrument,
    listQuotes,
    marketDataStatuses,
    marketDataLabels,
    marketDataDailyStatuses,
  };
}
