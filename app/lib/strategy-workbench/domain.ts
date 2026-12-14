/** Serializable mock contracts. Amounts are explicit user inputs, not defaults. */
export type PackageKind = 'screen' | 'entry' | 'exit';
export type PackageSnapshot = {
  id: string;
  name: string;
  kind: PackageKind;
  version: string;
  preset: string;
  parameters: string;
  presetParameters?: string;
  source: string;
  execution: string;
  interfaceInput?: string;
  interfaceOutput?: string;
  dataRequirements?: string[];
  warmup?: string;
  marketScope?: string;
  executionSemantics?: string;
};
export type StrategySnapshot = {
  id: string;
  sourceStrategyId?: string;
  sourceStrategyVersion?: string;
  previewStatus?: 'ready' | 'empty' | 'missing-data' | 'failed';
  previewReason?: string;
  partialData?: boolean;
  name: string;
  version: string;
  packages: PackageSnapshot[];
  executable: boolean;
  publishedAt: string;
  configuration?: {
    ranking: string;
    allocation: string;
    rebalance: string;
    priority: string;
    execution: string;
    feeSource: string;
  };
};
export type CoverageBias = { remaining: string[]; missing: string[]; packageName: string; capability: string; start: string; end: string; historical: string; universe: string; trading: string };
export type CombinationSnapshot = {
  id: string;
  strategy: StrategySnapshot;
  coverageBias?: CoverageBias;
  capital: number;
  currency: string;
  feePercent: number;
  slippagePercent: number;
  shareRule: 'whole' | 'fractional';
};
export type ExperimentSnapshot = {
  updatedAt?: string;
  id: string;
  submissionKey: string;
  sourceExperimentId?: string;
  sourceCombinationIds?: string[];
  sourceCoverageBias?: CoverageBias[];
  name: string;
  t0: string;
  time: string;
  timezone: string;
  market: string;
  universe: string;
  duration?: string;
  partial?: boolean;
  nominalEnd: string;
  actualEnd: string;
  dataVersion: string;
  coverage?: {
    warmup: string;
    decisionCutoff: string;
    limitation: string;
  };
  combinations: CombinationSnapshot[];
  seenSources: SeenSource[];
};
export type NoCommonRange = { kind:'no-common'; inspectionThrough:string; commonResult:null; selectedIds:string[]; ranges:{id:string;days:string[]}[] };
export type SeenSource = {
  action: 'advance' | 'reveal' | 'result' | 'compare';
  experimentId: string;
  sourceId: string;
  through: string;
  comparisonRange?: NoCommonRange;
  origin?: { name: string; combinations: { id: string; name: string; version: string }[] };
};
export type ResultEvent = {
  id: string;
  combinationId: string;
  day: string;
  type: string;
  description: string;
  tradeDisplay?: { assetName: string; price: number; fee: number };
  assetId?: string;
  side?: 'buy' | 'sell';
  quantity?: number;
};
export type ResultCombination = {
  id: string;
  executionThrough: string;
  valuationThrough: string;
  valid: boolean;
  invalidReason?: string;
  bars: {
    day: string;
    value: number | null;
  }[];
  assetSeries?: { id:string; name:string; bars:{day:string;value:number|null;open?:number;high?:number;low?:number}[] }[];
  drawdownHistory: {
    day: string;
    value: number | null;
  }[];
  exposureHistory: {
    day: string;
    value: number | null;
  }[];
  holdings: {
    name: string;
    value: number;
  }[];
  events: ResultEvent[];
  contributions: {
    id: string;
    name: string;
    value: number | null;
    reason?: string;
  }[];
  plans: {
    id: string;
    day: string;
    status: string;
    description: string;
    reason?: string;
  }[];
  metrics: {
    netAsset: number | null;
    returnPercent: number | null;
    drawdownPercent: number | null;
    exposurePercent: number | null;
    cash: number | null;
    holdingsValue: number | null;
    realized: number | null;
    unrealized: number | null;
    fee: number | null;
    closedTrades: number | null;
    benchmark: number | null;
    quality: string | null;
    unknownReason: string | null;
  };
};
export type ResultProjection = {
  resultThrough: string;
  intersection: {
    start: string;
    end: string;
  } | null;
  combinations: ResultCombination[];
  seenSources: SeenSource[];
};
