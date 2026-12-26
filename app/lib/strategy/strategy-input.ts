import "server-only";

import {
  ApiBadRequestError,
} from "../http";
import type {
  StrategyDefinition,
  StrategyExecutionModel,
  StrategyInputSource,
  StrategyRules,
} from "../contracts/strategy";
import {
  DEMO_EXECUTION,
  DEMO_RULES,
  DEMO_SOURCE,
  DEMO_STRATEGY_KIND,
} from "./strategy-sample";

type InputRecord = Record<string, unknown>;

const record = (value: unknown): InputRecord | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as InputRecord)
    : undefined;

export function requireId(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 160)
    throw new ApiBadRequestError(`${label} is invalid`);
  return value.trim();
}

export function normalizeRules(
  value: unknown,
  kind: StrategyDefinition["kind"],
): StrategyRules {
  if (value === undefined && kind === DEMO_STRATEGY_KIND) return DEMO_RULES;
  const input = record(value);
  if (
    !input ||
    !["entry", "risk", "exit"].every((group) => Array.isArray(input[group]))
  )
    throw new ApiBadRequestError("entry, risk and exit rules are required");
  const output = {} as StrategyRules;
  for (const group of ["entry", "risk", "exit"] as const) {
    output[group] = (input[group] as unknown[]).map((item, index) => {
      const rule = record(item);
      if (
        !rule ||
        typeof rule.id !== "string" ||
        !rule.id.trim() ||
        typeof rule.label !== "string" ||
        !rule.label.trim()
      )
        throw new ApiBadRequestError(`invalid ${group} rule at ${index}`);
      return {
        id: rule.id.trim(),
        label: rule.label.trim(),
        enabled: rule.enabled !== false,
        ...(typeof rule.description === "string"
          ? { description: rule.description }
          : {}),
        ...(record(rule.parameters)
          ? {
              parameters: rule.parameters as Record<
                string,
                string | number | boolean | null
              >,
            }
          : {}),
      };
    });
  }
  return output;
}

export function normalizeSource(
  value: unknown,
  currency: string,
  kind: StrategyDefinition["kind"],
): StrategyInputSource {
  const source = record(value);
  if (kind === DEMO_STRATEGY_KIND) {
    return {
      ...DEMO_SOURCE,
      currency,
      ...(source?.provider === undefined
        ? {}
        : { provider: requireId(source.provider, "source provider") }),
    };
  }
  if (
    !source ||
    source.kind !== "market-database" ||
    typeof source.provider !== "string" ||
    typeof source.version !== "string" ||
    typeof source.calendar !== "string" ||
    !Array.isArray(source.universe)
  )
    throw new ApiBadRequestError("strategy input source is incomplete");
  const explicitFixture = source.explicitFixture === true ? true : false;
  return {
    kind: "market-database",
    provider: requireId(source.provider, "source provider"),
    version: requireId(source.version, "source version"),
    calendar: requireId(source.calendar, "calendar"),
    universe: source.universe
      .filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      )
      .map((item) => item.trim()),
    currency,
    explicitFixture,
  };
}

export function defaultExecution(value: unknown): StrategyExecutionModel {
  const input = record(value);
  const initialCapital =
    input?.initialCapital === undefined
      ? DEMO_EXECUTION.initialCapital
      : requireId(input.initialCapital, "initial capital");
  if (!/^\d+(\.\d{1,2})?$/.test(initialCapital) || Number(initialCapital) <= 0)
    throw new ApiBadRequestError("initial capital is invalid");
  return {
    ...DEMO_EXECUTION,
    ...(input as Partial<StrategyExecutionModel>),
    initialCapital,
    quantity: DEMO_EXECUTION.quantity,
    timing: "next-open",
    fees: "0",
    slippage: "0",
    currency: "CNY",
  };
}
