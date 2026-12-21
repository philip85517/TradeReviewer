import type { ChartSettings } from "../../lib/storage/chart-settings";
import type { DailyCandleRecord } from "../../lib/market/contracts";
import type { CashSummary } from "../../lib/cash/cash-model";
import type { PositionLedgerSnapshot } from "../../lib/replay/position-ledger";
import type { TradingRoomQuote } from "../../lib/reviews/trading-room-holdings";
import type {
  TradingRoomQualityBuildOptions,
  TradingRoomQualityDimensionId,
  TradingRoomQualityModel,
} from "../../lib/reviews/trading-room-quality";
import type {
  HistoryLibraryNavigationRequest,
  PendingLibraryNavigationRequest,
  RoomPendingSourceSnapshot,
} from "../../lib/reviews/trading-room-pending";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type {
  GlobalNotification,
  GlobalSearchResult,
} from "../../lib/reviews/trading-room-global-entries";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { RoomFxSnapshot, TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import type { TradingRoomGlobalToolsProps } from "../shell/trading-room-global-tools";

export type CashBaselineDisplayDetail = {
  accountId: string;
  accountLabel?: string;
  currency: string;
  balance: string;
  asOf: string | null;
  source: string;
  revision: number;
  coverage: "available" | "partial" | "unavailable" | string;
};

export type ReviewDashboardProps = {
  entries: TradeLibraryEntry[];
  onOpenInReview: (
    instrumentId: string,
    episodeId: string,
    queueIds?: string[],
  ) => void;
  /** Optional setting loaded from SQLite; teal-red is the safe default. */
  colorScheme?: ChartSettings["colorScheme"];
  /** Cached metadata keyed by the original Instrument.id; used only for room classification. */
  instrumentMetadata?: TradingRoomMetadataInput;
  /** A single display snapshot supplied by the future FX module. */
  fxSnapshot?: RoomFxSnapshot;
  /** Optional current quote projection supplied by the market data/navigation layer. */
  holdingsQuotesByInstrument?: Readonly<Record<string, TradingRoomQuote | undefined>>;
  holdingsCandlesByInstrument?: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>;
  positionSnapshotsByEpisode?: Readonly<Record<string, PositionLedgerSnapshot | undefined>>;
  holdingsAsOf?: string;
  holdingsStaleAfterDays?: number;
  /** Enable the persisted principal settings adapter in the real workspace. */
  principalEnabled?: boolean;
  /** Optional workspace projections used by the four-dimension data-quality summary. */
  qualityInput?: Omit<TradingRoomQualityBuildOptions, "scope" | "rows">;
  onOpenPrincipalSettings?: () => void;
  onRetryDataQuality?: (
    dimension: TradingRoomQualityDimensionId,
    instrumentIds: readonly string[],
  ) => void | Promise<void>;
  onOpenDataCheck?: (
    dimension: TradingRoomQualityDimensionId,
    ids: readonly string[],
    episodeId?: string,
  ) => void;
  onOpenSearchResult?: (result: GlobalSearchResult) => void;
  onOpenGlobalNotification?: (item: GlobalNotification, returnView?: "dashboard" | "library" | "insights") => void;
  onOpenAccountAndCurrency?: () => void;
  globalEntryStatus?: TradingRoomGlobalToolsProps["status"];
  /** Scope-valid cash read model for the current holdings/distribution owner. */
  cashSummary?: CashSummary | null;
  cashBaselineDetails?: readonly CashBaselineDisplayDetail[];
  cashLoading?: boolean;
  cashError?: string | null;
  /** Navigate the current pending slice into the library while preserving homepage context. */
  onViewAllPending?: (request: PendingLibraryNavigationRequest) => void;
  /** Navigate the exact closed-history range into the library while preserving homepage context. */
  onViewHistoryLibrary?: (request: HistoryLibraryNavigationRequest) => void;
  /** Context restored after returning from the pending library view. */
  restoreBrowseContext?: RoomPendingSourceSnapshot | null;
  onQualityModelChange?: (model: TradingRoomQualityModel) => void;
  sharedScope?: SharedScope;
  onSharedScopeChange?: (patch: Partial<SharedScope>) => void;
  sharedAccountOptions?: readonly { id: string; label: string }[];
  referenceCapitalEnabled?: boolean;
  workspace?: boolean;
  visible?: boolean;
};
