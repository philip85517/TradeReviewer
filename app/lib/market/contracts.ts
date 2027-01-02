import type { ArchivedGap } from "./archived-gap";

export type SupportedMarket = "US" | "HK" | "CN-SH" | "CN-SZ";

/** Providers that may be contacted by the online market-data routes. */
export type MarketDataProviderId = "tencent" | "eastmoney" | "yahoo" | "sina" | "baidu" | "tiger" | "baostock";

/**
 * Sources that can only appear on persisted intraday archive records.
 * They are deliberately not part of the online provider route contract.
 */
export type MarketDataArchiveSourceId =
  | "tradingview"
  | "neigezhu"
  | "finnhub-archive"
  | "sina-cn-archive"
  | "ths-cn-archive"
  | "syncster-archive";

export type MarketDataSourceId = MarketDataProviderId | MarketDataArchiveSourceId;

export type AdjustmentMode = "raw";

export type NativeIntradayInterval = "15m" | "1h";

export type NativeMarketInterval = NativeIntradayInterval | "1D";

export type DailyCandleRecord = {
  instrumentId: string;
  tradingDate: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  currency: string;
  provider: MarketDataProviderId;
  providerSymbol: string;
  adjustmentMode: AdjustmentMode;
  fetchedAt: string;
};

export type MarketCandleRecord = {
  instrumentId: string;
  interval: NativeMarketInterval;
  timestamp: string;
  knowledgeAt?: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  currency: string;
  provider: MarketDataSourceId;
  providerSymbol: string;
  adjustmentMode: AdjustmentMode;
  fetchedAt: string;
};

export type ProviderMarketCandle = Pick<
  MarketCandleRecord,
  | "timestamp"
  | "knowledgeAt"
  | "open"
  | "high"
  | "low"
  | "close"
  | "volume"
>;

export type ProviderDailyCandle = Omit<
  DailyCandleRecord,
  | "instrumentId"
  | "currency"
  | "provider"
  | "providerSymbol"
  | "adjustmentMode"
  | "fetchedAt"
> & {
  adjustedClose?: string;
};

export type CoverageStatus =
  | "not-requested"
  | "syncing"
  | "complete"
  | "latest-available"
  | "partial"
  | "stale"
  | "source-rate-limited"
  | "source-forbidden"
  | "source-unavailable"
  | "invalid-response"
  | "storage-error";

export type CoverageSegment = {
  archive?: ArchivedGap;
  startDate: string;
  endDate: string;
  status: CoverageStatus;
  provider?: MarketDataProviderId;
  fetchedAt?: string;
  /** Last trading date actually returned by the provider for a latest-available tail. */
  actualEndDate?: string;
  missingTradingDates: string[];
  reason?: string;
};

export type IntervalCoverageSegment = {
  archive?: ArchivedGap;
  interval: NativeMarketInterval;
  requestedStart: string;
  requestedEnd: string;
  actualStart?: string;
  actualEnd?: string;
  status: CoverageStatus;
  provider?: MarketDataSourceId;
  fetchedAt?: string;
  reason?: string;
};

export type DailyCandleRequest = {
  instrumentId: string;
  symbol: string;
  market: SupportedMarket;
  startDate: string;
  endDate: string;
};

export type ProviderResult = {
  provider: MarketDataProviderId;
  providerSymbol: string;
  fetchedAt: string;
  candles: ProviderDailyCandle[];
  warnings: string[];
  candleSources?: Record<string, { provider: MarketDataProviderId; providerSymbol: string; fetchedAt: string }>;
};

export type IntradayCandleRequest = {
  instrumentId: string;
  symbol: string;
  market: SupportedMarket;
  interval: NativeIntradayInterval;
  startTime: string;
  endTime: string;
};

export type IntradayProviderResult = {
  provider: MarketDataProviderId;
  providerSymbol: string;
  fetchedAt: string;
  interval: NativeIntradayInterval;
  candles: ProviderMarketCandle[];
  warnings: string[];
};

export interface MarketDataProvider {
  readonly id: MarketDataProviderId;
  supports(market: SupportedMarket): boolean;
  fetchDaily(
    request: DailyCandleRequest,
    fetcher?: typeof fetch,
    signal?: AbortSignal,
  ): Promise<ProviderResult>;
  fetchIntraday(
    request: IntradayCandleRequest,
    fetcher?: typeof fetch,
    signal?: AbortSignal,
  ): Promise<IntradayProviderResult>;
}
