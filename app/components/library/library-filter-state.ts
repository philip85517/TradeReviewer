import { useMemo } from "react";

import type { TradeLibraryBrowseState } from "./library-browse-state";

type LibraryFilterStateOptions = {
  query: string;
  market: string;
  effectiveAccount: string;
  effectiveAccounts: readonly string[];
  brokers: readonly string[];
  year: string | "all";
  closeDateFrom: TradeLibraryBrowseState["closeDateFrom"];
  closeDateTo: TradeLibraryBrowseState["closeDateTo"];
  roomFilters: TradeLibraryBrowseState["roomFilters"];
  effectiveTradeNature: TradeLibraryBrowseState["tradeNature"];
  effectiveSimulationRunId: TradeLibraryBrowseState["simulationRunId"];
  reviewStatus: TradeLibraryBrowseState["reviewStatus"];
  sort: TradeLibraryBrowseState["sort"];
  positionStatus: TradeLibraryBrowseState["positionStatus"];
  dataStatus: TradeLibraryBrowseState["dataStatus"];
  tag: TradeLibraryBrowseState["tag"];
};

/** Builds the stable, filter-only view state consumed by the browse model. */
export function useLibraryFilterState(options: LibraryFilterStateOptions) {
  const {
    query,
    market,
    effectiveAccount,
    effectiveAccounts,
    brokers,
    year,
    closeDateFrom,
    closeDateTo,
    roomFilters,
    effectiveTradeNature,
    effectiveSimulationRunId,
    reviewStatus,
    sort,
    positionStatus,
    dataStatus,
    tag,
  } = options;
  const browseFilterState = useMemo<TradeLibraryBrowseState>(
    () => ({
      mode: "stocks",
      selectedInstrumentId: null,
      selectedEpisodeId: null,
      expandedStockIds: [],
      includeReviewedStockIds: [],
      query,
      market,
      account: effectiveAccount,
      accounts: [...effectiveAccounts],
      brokers: [...brokers],
      year,
      closeDateFrom,
      closeDateTo,
      roomFilters: roomFilters
        ? {
            ...roomFilters,
            instrumentIds: [...roomFilters.instrumentIds],
            markets: [...roomFilters.markets],
            currencies: [...roomFilters.currencies],
            reviewStatuses: [...roomFilters.reviewStatuses],
          }
        : null,
      tradeNature: effectiveTradeNature,
      simulationRunId: effectiveSimulationRunId,
      reviewStatus,
      sort,
      positionStatus,
      dataStatus,
      tag,
      advancedExpanded: false,
      scrollTop: 0,
      stockPage: 1,
      roundPage: 1,
    }),
    [
      brokers,
      closeDateFrom,
      closeDateTo,
      dataStatus,
      effectiveAccount,
      effectiveAccounts,
      effectiveSimulationRunId,
      effectiveTradeNature,
      market,
      positionStatus,
      query,
      reviewStatus,
      roomFilters,
      sort,
      tag,
      year,
    ],
  );

  const allStatusFilterState = useMemo<TradeLibraryBrowseState>(
    () => ({ ...browseFilterState, reviewStatus: "all" }),
    [browseFilterState],
  );

  return { browseFilterState, allStatusFilterState };
}
