import { evaluateEma20 } from "./ema20-strategy";
import Decimal from "decimal.js";
import type { SupportedMarket } from "../market/contracts";

export type StrategyPoint = {
  date: string;
  close: string;
  low: string;
  weekEnd: boolean;
  turnover?: string;
  totalCap?: string;
};

export type StrategyInput = {
  asOf: string;
  market: SupportedMarket;
  currency: string;
  series: Record<string, StrategyPoint[]>;
  cash: string;
  holdings: Record<string, number>;
  state: Record<string, unknown>;
};

export type StrategyCandidate = {
  instrumentId: string;
  reason: string;
  score?: string;
  rank?: number;
};

export type StrategyPlan = {
  targets: Array<{ instrumentId: string; quantity?: number; weight?: string }> | null;
  candidates: StrategyCandidate[];
  state: Record<string, unknown>;
};

export type StrategyPluginKey =
  | "leader@1.0.0"
  | "threshold@1.0.0"
  | "hold@1.0.0"
  | "ema20@1.0.0"
  | "ema20-hold@1.0.0";

export type StrategyPluginDeclaration = {
  key: StrategyPluginKey;
  name: string;
  availability: "fixture-only";
  hostApiVersion: "1.0";
  supportedMarkets: readonly SupportedMarket[];
  supportedAssets: readonly ["stock"];
  supportedCurrencies: readonly string[];
  components: readonly ["selection", "ranking", "construction", "rebalance"];
  requiredFields: readonly (keyof StrategyPoint)[];
  units: { close: "price"; low: "price"; turnover: "currency"; totalCap: "currency" };
  warmup: { points: number; frequency: "daily" | "weekly" };
  parameters: {
    schema: { type: "object"; properties: Record<string, unknown>; additionalProperties: false };
    defaults: Record<string, unknown>;
  };
  deterministic: true;
  seed: "none";
  stateSchema: {
    type: "object";
    properties: { plugin: { const: string }; initialized: { type: "boolean" } };
    additionalProperties: false;
  };
};

const MARKETS: readonly SupportedMarket[] = ["US", "HK", "CN-SH", "CN-SZ"];
const REQUIRED_FIELDS: readonly (keyof StrategyPoint)[] = ["date", "close", "low", "weekEnd"];

const declarations: Record<StrategyPluginKey, StrategyPluginDeclaration> = {
  "leader@1.0.0": declaration("leader@1.0.0", "Leading positive return"),
  "threshold@1.0.0": declaration("threshold@1.0.0", "Strict >10% return"),
  "ema20@1.0.0": declaration("ema20@1.0.0", "EMA20 weekly draft"),
  "ema20-hold@1.0.0": declaration("ema20-hold@1.0.0", "EMA20 initial hold draft"),
  "hold@1.0.0": declaration("hold@1.0.0", "Initial leader then hold"),
};

function declaration(key: StrategyPluginKey, name: string): StrategyPluginDeclaration {
  const weekly = key.startsWith("ema20");
  return {
    availability: "fixture-only",
    key,
    name,
    hostApiVersion: "1.0",
    supportedMarkets: weekly ? ["CN-SH", "CN-SZ"] : MARKETS,
    supportedAssets: ["stock"],
    supportedCurrencies: weekly ? ["CNY"] : ["CNY", "USD", "HKD"],
    components: ["selection", "ranking", "construction", "rebalance"],
    requiredFields: weekly ? [...REQUIRED_FIELDS, "turnover", "totalCap"] : REQUIRED_FIELDS,
    units: { close: "price", low: "price", turnover: "currency", totalCap: "currency" },
    warmup: weekly ? { points: 60, frequency: "weekly" } : { points: 2, frequency: "daily" },
    parameters: { schema: { type: "object", properties: {}, additionalProperties: false }, defaults: {} },
    deterministic: true,
    seed: "none",
    stateSchema: {
      type: "object",
      properties: { plugin: { const: key }, initialized: { type: "boolean" } },
      additionalProperties: false,
    },
  };
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function positiveDecimal(value: string, field: string): Decimal {
  try {
    const result = new Decimal(value);
    if (!result.isFinite() || result.lte(0)) throw new Error();
    return result;
  } catch {
    throw new Error(`strategy ${field} must be a positive decimal`);
  }
}

function nonNegativeDecimal(value: string, field: string): Decimal {
  try {
    const result = new Decimal(value);
    if (!result.isFinite() || result.lt(0)) throw new Error();
    return result;
  } catch {
    throw new Error(`strategy ${field} must be a non-negative decimal`);
  }
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("strategy evaluation was aborted");
}

function validateInput(input: StrategyInput): void {
  if (!input || !validDate(input.asOf)) throw new Error("strategy asOf must be an ISO date");
  if (!MARKETS.includes(input.market)) throw new Error("strategy market is unsupported");
  if (input.currency !== { "CN-SH": "CNY", "CN-SZ": "CNY", US: "USD", HK: "HKD" }[input.market])
    throw new Error("strategy currency is required");
  nonNegativeDecimal(input.cash, "cash");
  if (!input.series || typeof input.series !== "object") throw new Error("strategy series is required");
  if (!input.holdings || typeof input.holdings !== "object") throw new Error("strategy holdings are required");
  if (!input.state || typeof input.state !== "object") throw new Error("strategy state is required");
  if (Object.keys(input.state).some((key) => key !== "plugin" && key !== "initialized"))
    throw new Error("strategy state contains unknown fields");
  for (const [instrumentId, points] of Object.entries(input.series)) {
    if (!instrumentId || !Array.isArray(points)) throw new Error("strategy series is invalid");
    let prior = "";
    for (const point of points) {
      if (!validDate(point.date) || point.date <= prior || point.date > input.asOf) {
        throw new Error("strategy series contains an invalid or future point");
      }
      prior = point.date;
      positiveDecimal(point.close, "close");
      positiveDecimal(point.low, "low");
      if (point.turnover !== undefined) nonNegativeDecimal(point.turnover, "turnover");
      if (point.totalCap !== undefined) nonNegativeDecimal(point.totalCap, "totalCap");
      if (typeof point.weekEnd !== "boolean") throw new Error("strategy weekEnd is invalid");
    }
    if (points.length < 2) throw new Error("strategy series does not meet warmup");
  }
  for (const [instrumentId, quantity] of Object.entries(input.holdings)) {
    if (!instrumentId || !Number.isSafeInteger(quantity) || quantity < 0)
      throw new Error("strategy holdings are invalid");
  }
}

function candidates(input: StrategyInput, threshold: Decimal | null): StrategyCandidate[] {
  const excluded: StrategyCandidate[] = [];
  const ranked: Array<StrategyCandidate & { returnValue: Decimal }> = [];
  for (const [instrumentId, points] of Object.entries(input.series)) {
    const latest = points[points.length - 1];
    const previous = points[points.length - 2];
    const latestClose = positiveDecimal(latest.close, "close");
    const previousClose = positiveDecimal(previous.close, "close");
    const gain = latestClose.div(previousClose).minus(1);
    if (latestClose.lte(previousClose.mul((threshold ?? new Decimal(0)).plus(1)))) {
      excluded.push({
        instrumentId,
        reason: `excluded: return ${gain.mul(100)}% must exceed ${threshold ? "10%" : "0%"}`,
      });
      continue;
    }
    ranked.push({
      instrumentId,
      score: gain.toString(),
      reason: `return ${gain.mul(100).toString()}% from ${previous.date} to ${latest.date}`,
      returnValue: gain,
    });
  }
  ranked.sort(
    (a, b) =>
      b.returnValue.comparedTo(a.returnValue) ||
      (a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0),
  );
  return [
    ...ranked.map(({ returnValue: _returnValue, ...candidate }, index) => ({ ...candidate, rank: index + 1 })),
    ...excluded,
  ];
}

export function evaluateStrategy(key: string, input: StrategyInput, signal?: AbortSignal): StrategyPlan {
  checkAbort(signal);
  validateInput(input);
  if (!Object.prototype.hasOwnProperty.call(declarations, key)) throw new Error(`unknown strategy plugin: ${key}`);
  const pluginKey = key as StrategyPluginKey;
  if (
    (input.state.plugin !== undefined && input.state.plugin !== key) ||
    (input.state.initialized !== undefined && typeof input.state.initialized !== "boolean")
  )
    throw new Error("Invalid plugin state");
  if (declarations[pluginKey].warmup.frequency === "weekly") {
    const plan = evaluateEma20(input, key === "ema20-hold@1.0.0", signal);
    plan.state = { plugin: key, initialized: true };
    validateStrategyPlan(plan);
    return plan;
  }
  const hold = pluginKey === "hold@1.0.0";
  const initialized = input.state["initialized"] === true;
  const threshold = pluginKey === "threshold@1.0.0" ? new Decimal("0.1") : null;
  const ranked = candidates(input, threshold);
  const selected = ranked.find((candidate) => candidate.score !== undefined);
  const nextState: Record<string, unknown> = { plugin: pluginKey, initialized: true };
  if (hold && (initialized || Object.values(input.holdings).some((quantity) => quantity > 0)))
    return { targets: null, candidates: ranked, state: nextState };
  checkAbort(signal);
  const plan: StrategyPlan = {
    targets: selected ? [{ instrumentId: selected.instrumentId, quantity: 100 }] : [],
    candidates: ranked,
    state: nextState,
  };
  validateStrategyPlan(plan);
  return plan;
}

export function validateStrategyPlan(plan: StrategyPlan): void {
  if (!plan || !Array.isArray(plan.candidates) || !plan.state || typeof plan.state !== "object")
    throw new Error("strategy plan is invalid");
  if (plan.targets !== null && !Array.isArray(plan.targets)) throw new Error("strategy targets are invalid");
  const ids = new Set<string>();
  for (const target of plan.targets ?? []) {
    if (!target.instrumentId || ids.has(target.instrumentId))
      throw new Error("strategy targets contain duplicate instruments");
    ids.add(target.instrumentId);
    if ((target.quantity === undefined) === (target.weight === undefined))
      throw new Error("strategy target requires exactly one quantity or weight");
    if (target.quantity !== undefined && (!Number.isSafeInteger(target.quantity) || target.quantity < 0))
      throw new Error("strategy target quantity is invalid");
    if (target.weight !== undefined) nonNegativeDecimal(target.weight, "target weight");
  }
  for (const candidate of plan.candidates) {
    if (!candidate.instrumentId || !candidate.reason) throw new Error("strategy candidate is invalid");
  }
  const totalWeight = (plan.targets ?? []).reduce(
    (total, target) => total.plus(target.weight ?? 0),
    new Decimal(0),
  );
  if (totalWeight.gt(1)) throw new Error("strategy target weights exceed 100%");
}

export function getStrategyPlugin(key: string): StrategyPluginDeclaration | undefined {
  return Object.hasOwn(declarations, key) ? structuredClone(declarations[key as StrategyPluginKey]) : undefined;
}

export function listStrategyPlugins(): readonly StrategyPluginDeclaration[] {
  return structuredClone(Object.values(declarations));
}
