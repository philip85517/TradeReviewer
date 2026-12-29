import type { ComponentProps, ReactNode, RefObject } from "react";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { TimeframeAvailability } from "../../lib/market/availability";
import type { Candle, MarketReadIssue, Timeframe } from "../../lib/market/types";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { createRecallRepository } from "../../lib/recall/repository";
import type { RecallDocument } from "../../lib/recall/types";
import type { ChartSettings } from "../../lib/storage/chart-settings";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { Instrument, TradeEpisode } from "../../lib/trades/types";
import type { ChartToolbar } from "../chart/chart-toolbar";
import type { SearchableInstrument } from "../chart/instrument-search-popover";
import type { ChartViewport } from "./recall-snapshot";
import type { WorkingGraph } from "./recall-working-graph";

export type RecallChartHandle = {
  capture: () => Promise<{ imageDataUrl: string; viewport: ChartViewport; warnings?: string[] }>;
  /** Capture a replay graph in an isolated chart without changing the live chart. */
  captureGlobal?: (graph: WorkingGraph) => ReturnType<RecallChartHandle["capture"]>;
  flush: () => Promise<void>;
  getViewport: () => ChartViewport;
  restoreViewport: (viewport: ChartViewport) => void;
  restoreWorkingViewport?: (viewport: ChartViewport) => void;
  fitAll: () => void;
  fitPlanPrices?: () => void;
};

export type RecallRepository = ReturnType<typeof createRecallRepository>;

export type RecallLeaveDestination = "其他复盘" | "首页" | "交易库" | "分析" | "策略" | "数据" | "设置";

export type RecallLeaveGuard = (destination?: RecallLeaveDestination) => Promise<boolean>;

export type RecallWorkspaceProps = {
  episode: TradeEpisode;
  evidencePublication?: RecallEvidencePublication;
  evidenceClient?: Pick<SqliteHttpClient, "getRecallEvidence" | "retryRecallEvidence">;
  reloadEvidence?: () => void | Promise<void>;
  episodes: TradeEpisode[];
  episodeNumbers?: ReadonlyMap<string, number>;
  instrument: Instrument;
  instruments: SearchableInstrument[];
  timeframeAvailability: TimeframeAvailability;
  /** Candles for the current parent timeframe; retained for compatibility. */
  importedTimelineCandles: Candle[];
  /** Full per-timeframe candles keep Recall independent of the old review view. */
  candlesByTimeframe?: Partial<Record<Timeframe, Candle[]>>;
  marketReadIssues?: Partial<Record<"daily" | "intraday", MarketReadIssue>>;
  onRetryMarketRead?: (timeframe: Timeframe) => Promise<void>;
  settings: ChartSettings;
  /** Parent-owned persistence failure for chart preferences. */
  chartSettingsError?: string | null;
  initialDrawings?: NormalizedDrawing[];
  dataDetails?: ComponentProps<typeof ChartToolbar>["dataDetails"];
  repository?: RecallRepository;
  onEpisodeChange: (episodeId: string) => void;
  onInstrumentChange: (instrumentId: string) => void;
  onTimeframeChange?: (timeframe: Timeframe) => void;
  onSettingsChange: (settings: ChartSettings) => void;
  onRefreshMarketData?: () => void;
  reviewStateSave?: {
    pending: boolean;
    error?: string;
    wait: (episodeId: string) => Promise<boolean>;
    retry: () => void;
  };
  /** Parent navigation may await this guard before unmounting Recall. */
  onLeaveGuardChange?: (guard: RecallLeaveGuard | null) => void;
  onFullDataRevealHandlerChange?: (handler: (episodeId: string) => boolean) => () => void;
  /** Notify the parent after any server-accepted draft or formal save. */
  onSaved?: (document: RecallDocument) => void;
  /** Notify the parent only after the server accepts a formal completion. */
  onFormalCompletion?: (document: RecallDocument) => void;
  /** Optional parent-owned focus layout state. */
  focused?: boolean;
  /** Keep the picker outside the inert chart and mounted across instrument loads. */
  onTradeSummaryEpisodeChange?: (episodeId: string | null) => void;
  fullscreenTarget?: RefObject<HTMLElement | null>;
  onFocusedChange?: (focused: boolean) => void;
  /** Export is intentionally an adapter. The export worker owns its dialog and format. */
  onExport?: (document: RecallDocument) => void;
  /** Parent-owned navigation and data actions rendered in the single Recall header. */
  showHoldingAccount?: boolean;
  returnAction?: ReactNode;
  headerActions?: ReactNode;
};

export type RecallConfirmRequest = {
  title?: string;
  message: string;
  cancelLabel?: string;
  confirmLabel?: string;
  discardLabel?: string;
  onConfirm?: () => void | Promise<void>;
  onDiscard?: () => void | Promise<void>;
  onCancel?: () => void;
};
