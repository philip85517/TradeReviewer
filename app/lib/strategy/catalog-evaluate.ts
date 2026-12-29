import Decimal from "decimal.js";
import type { Method, PackageKind, RulePackage } from "../contracts/strategy-catalog";
import { rulePackages } from "./catalog-packages";
import {
  validateStrategyPlan,
  type StrategyCandidate,
  type StrategyInput,
  type StrategyPlan,
  type StrategyPoint,
} from "./strategy-registry";

const SCREEN_IDS = new Set([
  "price-min",
  "price-max",
  "return-min",
  "return-max",
  "drawdown-max",
  "rebound-min",
]);
const ENTRY_IDS = new Set(["strict-return", "inclusive-return"]);
const EXIT_IDS = new Set(["stop-loss", "take-profit"]);

type EvaluatedPoint = StrategyPoint & { suspended?: boolean; status?: string };

function abortIfRequested(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("method evaluation was aborted");
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function decimal(value: string, field: string, positive = false): Decimal {
  try {
    const result = new Decimal(value);
    if (!result.isFinite() || (positive ? result.lte(0) : result.lt(0))) throw new Error();
    return result;
  } catch {
    throw new Error(`method ${field} must be ${positive ? "positive" : "non-negative"}`);
  }
}

function packageError(message: string): never {
  throw new Error(`method package ${message}`);
}

function checkPackage(kind: PackageKind, pkg: RulePackage, method: Method): number {
  const slot = method.slots[kind];
  if (!pkg || pkg.kind !== kind) packageError(`${kind} kind is incompatible`);
  if (slot.id !== pkg.id || slot.version !== pkg.version) packageError(`${kind} slot version does not match`);
  if (!Object.prototype.hasOwnProperty.call(pkg.presets, slot.preset)) packageError(`${kind} preset is missing`);
  const value = pkg.presets[slot.preset];
  if (!Number.isFinite(slot.value)) packageError(`${kind} slot value is invalid`);
  if (!rulePackages.some((registered) => registered.kind === kind && registered.id === pkg.id && registered.version === pkg.version)) {
    packageError(`${kind} package identity/version is not registered`);
  }
  if (!value && value !== 0) packageError(`${kind} preset value is invalid`);
  if (slot.value < pkg.min || slot.value > pkg.max) packageError(`${kind} slot value is outside its declared range`);
  if (value < pkg.min || value > pkg.max) packageError(`${kind} preset is outside its declared range`);
  if (pkg.compatibility !== "sample-v1" || pkg.market !== "CN-SH" || !["内置样本", "我的策略"].includes(pkg.source)) {
    packageError(`${kind} compatibility is unsupported`);
  }
  if (pkg.version !== "1.0" && pkg.version !== "0.9") packageError(`${kind} version is unsupported`);
  if (!pkg.semantics.trim()) packageError(`${kind} execution semantics are missing`);
  return slot.value;
}

export function validateMethod(method: Method): Record<PackageKind, number> {
  if (!method || !["内置样本", "我的策略"].includes(method.source)) {
    throw new Error("method is not a supported sample-v1 method");
  }
  if (!Number.isSafeInteger(method.quantity) || method.quantity < 100 || method.quantity > 1_000_000 || method.quantity % 100 !== 0) {
    throw new Error("method quantity must be a safe whole number from 100 to 1000000 in 100-share lots");
  }
  if (method.rebalance !== "daily" && method.rebalance !== "hold") {
    throw new Error("method rebalance mode is unsupported");
  }
  const screen = method.packages.screen;
  const entry = method.packages.entry;
  const exit = method.packages.exit;
  if (!SCREEN_IDS.has(screen.id)) packageError(`screen ${screen.id} is unsupported`);
  if (!ENTRY_IDS.has(entry.id)) packageError(`entry ${entry.id} is unsupported`);
  if (!EXIT_IDS.has(exit.id)) packageError(`exit ${exit.id} is unsupported`);
  const values = {
    screen: checkPackage("screen", screen, method),
    entry: checkPackage("entry", entry, method),
    exit: checkPackage("exit", exit, method),
  } satisfies Record<PackageKind, number>;
  if (!entry.semantics.trim() || !exit.semantics.trim()) packageError("execution semantics are incomplete");
  if (entry.id === "strict-return" && values.entry < 0) packageError("strict entry threshold must be non-negative");
  if (entry.id === "inclusive-return" && values.entry < 0) packageError("inclusive entry threshold must be non-negative");
  return values;
}

function pointIsSuspended(point: EvaluatedPoint | undefined): boolean {
  return point?.suspended === true || point?.status === "suspended";
}

function visibleSeries(input: StrategyInput): Record<string, EvaluatedPoint[]> {
  if (!validDate(input.asOf)) throw new Error("method asOf must be an ISO date");
  if (input.market !== "CN-SH" || input.currency !== "CNY") throw new Error("method supports CN-SH with CNY only");
  if (!input.series || typeof input.series !== "object") throw new Error("method series is required");
  const output: Record<string, EvaluatedPoint[]> = {};
  for (const [instrumentId, rawPoints] of Object.entries(input.series)) {
    if (!instrumentId || !Array.isArray(rawPoints) || rawPoints.length === 0) throw new Error("method series is invalid");
    let previousDate = "";
    const points: EvaluatedPoint[] = [];
    for (const raw of rawPoints) {
      const point = raw as EvaluatedPoint;
      if (!validDate(point.date) || point.date <= previousDate) throw new Error("method series dates are not strictly increasing");
      if (point.date > input.asOf) throw new Error("method series contains future data");
      const close = decimal(point.close, "close", true);
      const low = decimal(point.low, "low", true);
      if (low.gt(close)) throw new Error("method low cannot exceed close");
      if (typeof point.weekEnd !== "boolean") throw new Error("method weekEnd is invalid");
      previousDate = point.date;
      points.push(point);
    }
    output[instrumentId] = points;
  }
  return output;
}

function validateHoldings(input: StrategyInput): void {
  if (!input.holdings || typeof input.holdings !== "object") throw new Error("method holdings are required");
  for (const [instrumentId, quantity] of Object.entries(input.holdings)) {
    if (!instrumentId || !Number.isSafeInteger(quantity) || quantity < 0) throw new Error("method holdings are invalid");
  }
}

function screenPass(id: string, threshold: Decimal, latest: EvaluatedPoint, previous: EvaluatedPoint): boolean {
  const close = new Decimal(latest.close);
  switch (id) {
    case "price-min": return close.gte(threshold);
    case "price-max": return close.lte(threshold);
    case "return-min": return close.div(previous.close).minus(1).mul(100).gte(threshold);
    case "return-max": return close.div(previous.close).minus(1).mul(100).lte(threshold);
    case "drawdown-max": return new Decimal(1).minus(close.div(previous.close)).mul(100).lte(threshold);
    case "rebound-min": return close.div(latest.low).minus(1).mul(100).gte(threshold);
    default: packageError(`screen ${id} is unsupported`);
  }
}

function screenReason(id: string, threshold: Decimal): string {
  switch (id) {
    case "price-min": return `收盘价需 >= ${threshold} 元`;
    case "price-max": return `收盘价需 <= ${threshold} 元`;
    case "return-min": return `日收益率需 >= ${threshold}%`;
    case "return-max": return `日收益率需 <= ${threshold}%`;
    case "drawdown-max": return `相对前收跌幅需 <= ${threshold}%`;
    case "rebound-min": return `相对日低反弹需 >= ${threshold}%`;
    default: packageError(`screen ${id} is unsupported`);
  }
}

function entryPass(id: string, threshold: Decimal, gainPercent: Decimal): boolean {
  return id === "strict-return" ? gainPercent.gt(threshold) : gainPercent.gte(threshold);
}

function entryReason(id: string, threshold: Decimal): string {
  return id === "strict-return"
    ? `日涨幅需严格超过 ${threshold}%`
    : `日涨幅需达到 ${threshold}%（含边界）`;
}

function exitTriggered(id: string, threshold: Decimal, close: Decimal, cost: Decimal): boolean {
  if (id === "stop-loss") return cost.minus(close).div(cost).mul(100).gte(threshold);
  return close.minus(cost).div(cost).mul(100).gte(threshold);
}

export function evaluateMethod(
  method: Method,
  input: StrategyInput,
  costById: Record<string, string>,
  signal?: AbortSignal,
): StrategyPlan {
  abortIfRequested(signal);
  const values = validateMethod(method);
  const series = visibleSeries(input);
  validateHoldings(input);
  if (!costById || typeof costById !== "object") throw new Error("method costById is required");

  const holdings = Object.entries(input.holdings).filter(([, quantity]) => quantity > 0);
  const exits = new Set<string>();
  const protectedHoldings = new Map<string, number>();
  const exitReasons = new Map<string, string>();

  for (const [instrumentId, quantity] of holdings) {
    abortIfRequested(signal);
    const points = series[instrumentId];
    const latest = points?.at(-1);
    if (!latest || pointIsSuspended(latest)) {
      // A missing or suspended bar cannot prove that an order is executable.
      // Keep the existing position rather than turning a data gap into a sale.
      protectedHoldings.set(instrumentId, quantity);
      continue;
    }
    const cost = costById[instrumentId];
    if (typeof cost !== "string") throw new Error(`method holding cost is required for ${instrumentId}`);
    const holdingCost = decimal(cost, "holding cost", true);
    const close = new Decimal(latest.close);
    if (exitTriggered(method.packages.exit.id, new Decimal(values.exit), close, holdingCost)) {
      exits.add(instrumentId);
      exitReasons.set(instrumentId, method.packages.exit.id === "stop-loss" ? "收盘止损优先于再平衡" : "收盘止盈优先于再平衡");
    }
  }

  const ranked: Array<StrategyCandidate & { gain: Decimal }> = [];
  const excluded: StrategyCandidate[] = [];
  for (const [instrumentId, points] of Object.entries(series)) {
    abortIfRequested(signal);
    const latest = points.at(-1);
    if (!latest) continue;
    if (pointIsSuspended(latest)) {
      if ((input.holdings[instrumentId] ?? 0) > 0) {
        excluded.push({ instrumentId, reason: "停牌或无可执行收盘，保护现有仓位" });
      }
      continue;
    }
    const previous = points.at(-2);
    if (!previous) throw new Error(`method requires a previous close for ${instrumentId}`);
    const gain = new Decimal(latest.close).div(previous.close).minus(1);
    const gainPercent = gain.mul(100);
    if (exits.has(instrumentId)) {
      excluded.push({ instrumentId, reason: exitReasons.get(instrumentId) ?? "退出优先" });
      continue;
    }
    if (!screenPass(method.packages.screen.id, new Decimal(values.screen), latest, previous)) {
      excluded.push({ instrumentId, reason: `筛选未通过：${screenReason(method.packages.screen.id, new Decimal(values.screen))}` });
      continue;
    }
    if (!entryPass(method.packages.entry.id, new Decimal(values.entry), gainPercent)) {
      excluded.push({ instrumentId, reason: `买入未触发：${entryReason(method.packages.entry.id, new Decimal(values.entry))}` });
      continue;
    }
    ranked.push({
      instrumentId,
      score: gainPercent.toString(),
      rank: undefined,
      reason: `日涨幅 ${gainPercent.toString()}%，筛选与买入条件均满足；次日开盘执行`,
      gain,
    });
  }

  ranked.sort((a, b) => b.gain.comparedTo(a.gain) || a.instrumentId.localeCompare(b.instrumentId));
  const candidates: StrategyCandidate[] = [
    ...ranked.map((candidate, index) => ({
      instrumentId: candidate.instrumentId,
      reason: candidate.reason,
      score: candidate.score,
      rank: index + 1,
    })),
    ...excluded,
  ];
  const selected = ranked[0];
  const selectedTarget = selected ? { instrumentId: selected.instrumentId, quantity: method.quantity } : null;
  const protectedTargets = [...protectedHoldings.entries()].map(([instrumentId, quantity]) => ({ instrumentId, quantity }));
  const exitOccurred = exits.size > 0;
  let targets: StrategyPlan["targets"];

  if (method.rebalance === "hold") {
    if (holdings.length > 0 && !exitOccurred) {
      targets = null;
    } else if (exitOccurred) {
      targets = holdings
        .filter(([instrumentId]) => !exits.has(instrumentId))
        .map(([instrumentId, quantity]) => ({ instrumentId, quantity }));
    } else {
      targets = selectedTarget ? [selectedTarget] : [];
    }
  } else {
    targets = [...protectedTargets, ...(selectedTarget ? [selectedTarget] : [])];
  }

  const plan: StrategyPlan = {
    targets,
    candidates,
    state: { ...input.state, methodId: method.id, methodVersion: method.version, initialized: true },
  };
  validateStrategyPlan(plan);
  abortIfRequested(signal);
  return plan;
}
