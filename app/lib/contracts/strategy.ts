/** Stable wire contracts shared by the strategy page and its server API. */

export type StrategyRuleGroup = "entry" | "risk" | "exit";
export type StrategyRunStatus = "not-started" | "running" | "complete" | "failed";
export type StrategyDecisionStatus = "signal" | "no-signal" | "complete" | "failed";
export type StrategyOrderSide = "buy" | "sell";

export interface StrategyRule {
  id: string;
  label: string;
  description?: string;
  enabled: boolean;
  parameters?: Record<string, string | number | boolean | null>;
}

export interface StrategyRules {
  entry: StrategyRule[];
  risk: StrategyRule[];
  exit: StrategyRule[];
}

export interface StrategyInputSource {
  kind: "isolated-demo" | "market-database";
  provider: string;
  version: string;
  calendar: string;
  universe: string[];
  currency: string;
  explicitFixture: boolean;
}

export interface StrategyExecutionModel {
  timing: "next-open";
  quantity: number;
  fees: string;
  slippage: string;
  initialCapital: string;
  currency: string;
}

export interface StrategyDefinition {
  id: string;
  name: string;
  market: string;
  currency: string;
  kind: "daily-relative-strength-demo" | "ema20" | "custom";
  description: string;
  rules: StrategyRules;
  input: StrategyInputSource;
  version: number;
  versionId: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StrategyDefinitionInput {
  name: string;
  market: string;
  currency: string;
  kind?: StrategyDefinition["kind"];
  description?: string;
  rules: StrategyRules;
  input?: Partial<StrategyInputSource>;
}

export interface StrategyOrder {
  id: string;
  date: string;
  instrumentId: string;
  side: StrategyOrderSide;
  quantity: string;
  price: string;
  status: "filled";
}

export interface StrategyFill extends StrategyOrder {
  orderId: string;
  filledAt: string;
}

export interface StrategyHolding {
  date: string;
  instrumentId: string;
  quantity: string;
  averagePrice: string;
  marketPrice: string;
  marketValue: string;
}

export interface StrategyCheckpoint {
  date: string;
  cash: string;
  marketValue: string;
  netAsset: string;
  cumulativeReturn: string;
  maxDrawdown: string;
  holdings: StrategyHolding[];
}

export interface StrategyDecision {
  date: string;
  status: StrategyDecisionStatus;
  selectedInstrumentId?: string;
  reason: string;
  orders: StrategyOrder[];
}

export interface StrategyRun {
  id: string;
  strategyId: string;
  strategyVersionId: string;
  status: StrategyRunStatus;
  source: StrategyInputSource;
  execution: StrategyExecutionModel;
  startDate: string;
  viewDate: string;
  latestDate: string;
  revision: number;
  /** Only bars at or before viewDate are returned. */
  bars: StrategyMarketBarInput[];
  /** Only checkpoints at or before viewDate are returned, including T0. */
  checkpoints: StrategyCheckpoint[];
  checkpoint?: StrategyCheckpoint;
  decisions: StrategyDecision[];
  createdAt: string;
  updatedAt: string;
}

export interface StrategyRunInput {
  startDate?: string;
  initialCapital?: string;
  source?: Partial<StrategyInputSource>;
  execution?: Partial<StrategyExecutionModel>;
  bars?: StrategyMarketBarInput[];
}

export interface StrategyMarketBarInput {
  date: string;
  instrumentId: string;
  open: string;
  high: string;
  low: string;
  close: string;
  currency?: string;
}

export interface StrategyAdvanceInput {
  expectedRevision?: number;
  idempotencyKey?: string;
}

export interface StrategyViewInput {
  viewDate: string;
}

export interface StrategyErrorBody {
  error: { code: string; message: string };
}
