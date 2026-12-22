import "server-only";

import type {
  StrategyExecutionModel,
  StrategyInputSource,
  StrategyMarketBarInput,
  StrategyRules,
} from "../contracts/strategy";

export const DEMO_STRATEGY_KIND = "daily-relative-strength-demo" as const;
export const DEMO_START_DATE = "2024-06-14";
export const DEMO_INSTRUMENTS = ["CN:DEMO-A", "CN:DEMO-B"] as const;

export const DEMO_SOURCE: StrategyInputSource = {
  kind: "isolated-demo",
  provider: "TradeReview isolated fixture",
  version: "daily-relative-strength-demo-v1",
  calendar: "CN-trading-days-fixture",
  universe: [...DEMO_INSTRUMENTS],
  currency: "CNY",
  explicitFixture: true,
};

export const DEMO_EXECUTION: StrategyExecutionModel = {
  timing: "next-open",
  quantity: 100,
  fees: "0",
  slippage: "0",
  initialCapital: "100000",
  currency: "CNY",
};

export const DEMO_RULES: StrategyRules = {
  entry: [{ id: "positive-leading-return", label: "前一交易日涨幅领先且为正", enabled: true }],
  risk: [{ id: "fixed-quantity", label: "每次持有 100 股", enabled: true, parameters: { quantity: 100 } }],
  exit: [{ id: "non-positive-return", label: "领先涨幅非正则空仓", enabled: true }],
};

/**
 * Deliberately private to the server. The UI creates the run with `{}` and
 * receives only bars up to the persisted viewDate from the projection.
 */
export const DEMO_BARS: readonly StrategyMarketBarInput[] = [
  { date: "2024-06-13", instrumentId: "CN:DEMO-A", open: "10", high: "10.2", low: "9.8", close: "10" },
  { date: "2024-06-13", instrumentId: "CN:DEMO-B", open: "20", high: "20.8", low: "19.7", close: "20.4" },
  { date: "2024-06-14", instrumentId: "CN:DEMO-A", open: "11", high: "11.4", low: "10.6", close: "11" },
  { date: "2024-06-14", instrumentId: "CN:DEMO-B", open: "20.4", high: "21", low: "20.1", close: "20.8" },
  { date: "2024-06-17", instrumentId: "CN:DEMO-A", open: "10", high: "11.2", low: "9.9", close: "11" },
  { date: "2024-06-17", instrumentId: "CN:DEMO-B", open: "20.8", high: "21.2", low: "20.2", close: "20.5" },
  { date: "2024-06-18", instrumentId: "CN:DEMO-A", open: "11", high: "11.1", low: "10.2", close: "10.5" },
  { date: "2024-06-18", instrumentId: "CN:DEMO-B", open: "20", high: "22.5", low: "19.9", close: "22" },
  { date: "2024-06-19", instrumentId: "CN:DEMO-A", open: "10.5", high: "10.7", low: "10.1", close: "10.3" },
  { date: "2024-06-19", instrumentId: "CN:DEMO-B", open: "22", high: "22.4", low: "21.2", close: "21.5" },
  { date: "2024-06-20", instrumentId: "CN:DEMO-A", open: "10.3", high: "11.2", low: "10.2", close: "11" },
  { date: "2024-06-20", instrumentId: "CN:DEMO-B", open: "21.5", high: "21.7", low: "20.6", close: "21" },
  { date: "2024-06-21", instrumentId: "CN:DEMO-A", open: "11", high: "11.1", low: "10.6", close: "10.8" },
  { date: "2024-06-21", instrumentId: "CN:DEMO-B", open: "21", high: "22.3", low: "20.9", close: "22" },
  { date: "2024-06-24", instrumentId: "CN:DEMO-A", open: "10.8", high: "11.3", low: "10.7", close: "11.2" },
  { date: "2024-06-24", instrumentId: "CN:DEMO-B", open: "22", high: "22.1", low: "20.8", close: "21" },
  { date: "2024-06-25", instrumentId: "CN:DEMO-A", open: "11.2", high: "11.5", low: "10.9", close: "11.1" },
  { date: "2024-06-25", instrumentId: "CN:DEMO-B", open: "21", high: "22.6", low: "20.9", close: "22.5" },
  { date: "2024-06-26", instrumentId: "CN:DEMO-A", open: "11.1", high: "11.3", low: "10.5", close: "10.7" },
  { date: "2024-06-26", instrumentId: "CN:DEMO-B", open: "22.5", high: "22.8", low: "21.6", close: "22" },
  { date: "2024-06-27", instrumentId: "CN:DEMO-A", open: "10.7", high: "11.4", low: "10.6", close: "11.3" },
  { date: "2024-06-27", instrumentId: "CN:DEMO-B", open: "22", high: "22.2", low: "21.2", close: "21.5" },
  { date: "2024-06-28", instrumentId: "CN:DEMO-A", open: "11.3", high: "11.6", low: "11", close: "11.4" },
  { date: "2024-06-28", instrumentId: "CN:DEMO-B", open: "21.5", high: "23.5", low: "21.3", close: "23.2" },
];
