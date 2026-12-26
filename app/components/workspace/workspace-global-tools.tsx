"use client";

import type { useWorkspaceNavigation } from "./use-workspace-navigation";
import type { useWorkspaceLibraryModel } from "./use-workspace-library-model";
import type { useLibraryDataScope } from "./library-data-scope";
import type { useLibraryMarketView } from "./use-library-market-view";
import type { createWorkspaceLibraryEntry } from "./workspace-library-entry";
import type { createWorkspaceDataChecks } from "./workspace-data-checks";
import type { createWorkspaceReviewRouting } from "./workspace-review-routing";
import type { useMarketRefreshController } from "./use-market-refresh-controller";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import {
  buildGlobalNotifications,
  type GlobalNotification,
} from "../../lib/reviews/trading-room-global-entries";
import { useCommittedDirectory } from "./use-directory-authority";
import { LibraryScopeControls } from "../library/library-scope-controls";
import {
  TradingRoomGlobalSearch,
  TradingRoomGlobalUtilities,
} from "../shell/trading-room-global-tools";
import type { ReviewReturnView } from "./workspace-review-routing";

type GlobalToolsInput = Omit<Parameters<typeof useCommittedDirectory>[0], "fullHandlers">
  & Pick<ReturnType<typeof useWorkspaceNavigation>, "withCurrentTrades" | "changeLibraryScope" | "openGlobalSearchResult">
  & Pick<ReturnType<typeof useWorkspaceLibraryModel>,
    "tradeLibraryEntries" | "scopedTradeLibraryEntries" | "sharedAccountOptions" | "sharedSimulationRunOptions">
  & Pick<ReturnType<typeof useLibraryMarketView>, "marketDataStatuses" | "marketDataLabels">
  & Pick<ReturnType<typeof createWorkspaceDataChecks>, "openDataCheck" | "openQualityDataCheck">
  & {
    libraryDataScope: ReturnType<typeof useLibraryDataScope>;
    sharedScope: SharedScope;
    updateSharedScope: (patch: Partial<SharedScope>) => void;
    showSearchResult: ReturnType<typeof createWorkspaceLibraryEntry>["showSearchResult"];
    openLibraryEpisode: ReturnType<typeof createWorkspaceReviewRouting>["openLibraryEpisode"];
    startMarketDataUpdate: ReturnType<typeof useMarketRefreshController>["startMarketDataUpdate"];
    openAccountAndCurrency: () => void;
    defaultReturnView: ReviewReturnView;
  };

/** Publish the notification handlers with the same committed snapshot as the directory. */
export function useWorkspaceGlobalTools({
  libraryDataScope, sharedScope, sharedAccountOptions, sharedSimulationRunOptions, updateSharedScope,
  tradeLibraryEntries, scopedTradeLibraryEntries, marketDataStatuses, marketDataLabels,
  withCurrentTrades, changeLibraryScope, showSearchResult, openGlobalSearchResult,
  openDataCheck, openLibraryEpisode, startMarketDataUpdate, openQualityDataCheck,
  openAccountAndCurrency, defaultReturnView, ...authority
}: GlobalToolsInput) {
  const { directoryPage, model, setNavigationNotice } = authority;
  const { isScoped, error, ensureFull } = libraryDataScope;

  function openGlobalNotification(item: GlobalNotification, returnView = defaultReturnView): void {
    if (directoryPage) {
      deferNavigation(api => {
        const current = api.latestNotification(item);
        if (current) api.openGlobalNotification(current, returnView);
        else setNavigationNotice("当前范围下的事项已变化，请重新打开待处理事项。");
      }, item.instrumentId, item.episodeId);
      return;
    }
    if (!item.instrumentId) {
      setNavigationNotice("该待处理事项缺少可定位的标的身份，请先在数据页核对导入记录。");
      return;
    }
    setNavigationNotice(null);
    if (item.action === "open-review" && item.episodeId) {
      const { instrumentId, episodeId } = item;
      withCurrentTrades(reloaded => {
        if (reloaded) showSearchResult({ instrumentId, episodeId });
        else openLibraryEpisode(instrumentId, episodeId, undefined, returnView, "notification");
      });
      return;
    }
    if (item.action === "open-market-data") {
      openQualityDataCheck("historical", [item.instrumentId], undefined, "notification");
      return;
    }
    openQualityDataCheck("transaction", [item.instrumentId], item.episodeId, "notification");
  }

  const fullHandlers = {
    changeLibraryScope,
    showSearchResult,
    latestNotification: (item: GlobalNotification) => buildGlobalNotifications(
      tradeLibraryEntries,
      sharedScope,
      { marketDataStatuses, marketDataLabels },
    ).items.find(candidate => candidate.id === item.id && candidate.action === item.action && candidate.instrumentId === item.instrumentId),
    openGlobalNotification,
    openDataCheck,
    openLibraryEpisode,
    startMarketDataUpdate,
    entries: scopedTradeLibraryEntries,
  };

  const { getCommitted, deferNavigation } = useCommittedDirectory({ ...authority, fullHandlers });

  const workspaceGlobalSearch = (
    <TradingRoomGlobalSearch
      facts={model?.global}
      entries={tradeLibraryEntries}
      scope={sharedScope}
      status={isScoped ? (error ? "error" : "loading") : "ready"}
      onOpenSearchResult={openGlobalSearchResult}
      onRequireFullData={isScoped ? ensureFull : undefined}
    />
  );
  const workspaceGlobalUtilities = (returnView: ReviewReturnView) => (
    <TradingRoomGlobalUtilities
      facts={model?.global}
      entries={tradeLibraryEntries}
      scope={sharedScope}
      marketDataStatuses={marketDataStatuses}
      marketDataLabels={marketDataLabels}
      status={isScoped ? "loading" : "ready"}
      onRequireFullData={isScoped ? ensureFull : undefined}
      onOpenNotification={item => openGlobalNotification(item, returnView)}
      onOpenAccountAndCurrency={openAccountAndCurrency}
    />
  );
  const workspaceScopeControls = (
    <LibraryScopeControls
      scope={sharedScope}
      accountOptions={sharedAccountOptions}
      simulationRunOptions={sharedSimulationRunOptions}
      onChange={patch => updateSharedScope(patch.nature ? { nature: patch.nature } : patch)}
    />
  );

  return {
    getCommitted,
    deferNavigation,
    workspaceGlobalSearch,
    workspaceGlobalUtilities,
    workspaceScopeControls,
    openGlobalNotification,
  };
}
