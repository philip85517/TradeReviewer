import type { StrategyRule, StrategyRules } from "../contracts/strategy";

export type RecallStrategyCheckState = "checked" | "unchecked" | "unknown";

/**
 * A normalized, immutable-at-bind-time copy of the strategy version used by a
 * recall.  The version identity is retained alongside the copy so a later
 * strategy edit can never reinterpret an existing recall.
 */
export type RecallStrategyBinding = {
  strategyId: string;
  strategyVersionId: string;
  strategyVersion: number;
  name: string;
  rules: StrategyRules;
  boundAt: string;
  boundPhase: "pre-entry";
  entryChecks: Record<string, RecallStrategyCheckState>;
  riskChecks: Record<string, RecallStrategyCheckState>;
  checksCutoff: {
    cursor: string;
    executionCursor: string;
    hasSeenFuture: boolean;
  };
  exitChecks?: RecallStrategyExitCheck[];
};

export type RecallStrategyExitAdherence = "as-planned" | "deviated" | "no-plan" | null;

export type RecallStrategyExitCheck = {
  decisionId: string;
  executionIds: string[];
  adherence: RecallStrategyExitAdherence;
  recordedPhase: "post-review";
  comparedRuleIds: string[];
  comparedPlanVersionId: string | null;
  recordedAt: string;
};

export type RecallStrategyBindingValidationContext = {
  /** The document decision -> execution identity map, when validating a document. */
  decisionExecutionIds?: ReadonlyMap<string, ReadonlySet<string>>;
};

export class RecallStrategyBindingValidationError extends Error {
  readonly code = "invalid-recall-strategy-binding";

  constructor(message: string) {
    super(message);
    this.name = "RecallStrategyBindingValidationError";
  }
}

function invalid(message: string): never {
  throw new RecallStrategyBindingValidationError(message);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return invalid(`${field} must be a non-empty string`);
  }
  return value;
}

function timestamp(value: unknown, field: string): void {
  const text = stringValue(value, field);
  if (!Number.isFinite(Date.parse(text))) invalid(`${field} must be a valid ISO timestamp`);
}

function uniqueStrings(value: unknown, field: string, atLeastOne = false): string[] {
  if (!Array.isArray(value)) return invalid(`${field} must be an array`);
  if (atLeastOne && value.length === 0) return invalid(`${field} must not be empty`);
  const values = value.map((item, index) => stringValue(item, `${field}[${index}]`));
  if (new Set(values).size !== values.length) return invalid(`${field} contains duplicate identity`);
  return values;
}

function validateRule(value: unknown, field: string): asserts value is StrategyRule {
  const rule = record(value, field);
  stringValue(rule.id, `${field}.id`);
  stringValue(rule.label, `${field}.label`);
  if (rule.description !== undefined && typeof rule.description !== "string") {
    invalid(`${field}.description must be a string`);
  }
  if (typeof rule.enabled !== "boolean") invalid(`${field}.enabled must be boolean`);
  if (rule.parameters !== undefined) {
    const parameters = record(rule.parameters, `${field}.parameters`);
    for (const [key, parameter] of Object.entries(parameters)) {
      if (
        parameter !== null &&
        typeof parameter !== "string" &&
        typeof parameter !== "boolean" &&
        (typeof parameter !== "number" || !Number.isFinite(parameter))
      ) {
        invalid(`${field}.parameters.${key} must be a JSON scalar`);
      }
    }
  }
}

function validateRules(value: unknown): asserts value is StrategyRules {
  const rules = record(value, "strategyBinding.rules");
  const ids = new Set<string>();
  for (const group of ["entry", "risk", "exit"] as const) {
    const items = rules[group];
    if (!Array.isArray(items)) invalid(`strategyBinding.rules.${group} must be an array`);
    items.forEach((item, index) => {
      validateRule(item, `strategyBinding.rules.${group}[${index}]`);
      if (ids.has(item.id)) invalid(`strategyBinding.rules contains duplicate rule ${item.id}`);
      ids.add(item.id);
    });
  }
}

function validateChecks(
  value: unknown,
  group: "entry" | "risk",
  rules: readonly StrategyRule[],
): asserts value is Record<string, RecallStrategyCheckState> {
  const checks = record(value, `strategyBinding.${group}Checks`);
  const ruleIds = new Set(rules.map((rule) => rule.id));
  for (const rule of rules) {
    if (!Object.hasOwn(checks, rule.id)) invalid(`strategyBinding.${group}Checks.${rule.id} is required`);
  }
  for (const [ruleId, state] of Object.entries(checks)) {
    if (!ruleIds.has(ruleId)) invalid(`strategyBinding.${group}Checks.${ruleId} references an unknown rule`);
    if (state !== "checked" && state !== "unchecked" && state !== "unknown") {
      invalid(`strategyBinding.${group}Checks.${ruleId} has an invalid state`);
    }
  }
}

export function validateRecallStrategyBinding(
  value: unknown,
  context: RecallStrategyBindingValidationContext = {},
): asserts value is RecallStrategyBinding {
  const binding = record(value, "strategyBinding");
  stringValue(binding.strategyId, "strategyBinding.strategyId");
  stringValue(binding.strategyVersionId, "strategyBinding.strategyVersionId");
  if (!Number.isSafeInteger(binding.strategyVersion) || (binding.strategyVersion as number) < 1) {
    invalid("strategyBinding.strategyVersion must be a positive integer");
  }
  stringValue(binding.name, "strategyBinding.name");
  validateRules(binding.rules);
  timestamp(binding.boundAt, "strategyBinding.boundAt");
  if (binding.boundPhase !== "pre-entry") invalid("strategyBinding.boundPhase must be pre-entry");

  const rules = binding.rules as StrategyRules;
  validateChecks(binding.entryChecks, "entry", rules.entry);
  validateChecks(binding.riskChecks, "risk", rules.risk);

  const cutoff = record(binding.checksCutoff, "strategyBinding.checksCutoff");
  stringValue(cutoff.cursor, "strategyBinding.checksCutoff.cursor");
  stringValue(cutoff.executionCursor, "strategyBinding.checksCutoff.executionCursor");
  if (typeof cutoff.hasSeenFuture !== "boolean") {
    invalid("strategyBinding.checksCutoff.hasSeenFuture must be boolean");
  }

  if (binding.exitChecks !== undefined) {
    if (!Array.isArray(binding.exitChecks)) invalid("strategyBinding.exitChecks must be an array");
    const exitRuleIds = new Set(rules.exit.map((rule) => rule.id));
    const seenDecisions = new Set<string>();
    const seenExecutions = new Set<string>();
    binding.exitChecks.forEach((raw, index) => {
      const check = record(raw, `strategyBinding.exitChecks[${index}]`);
      const decisionId = stringValue(check.decisionId, `strategyBinding.exitChecks[${index}].decisionId`);
      if (seenDecisions.has(decisionId)) invalid(`strategyBinding.exitChecks duplicates decision ${decisionId}`);
      seenDecisions.add(decisionId);
      if (context.decisionExecutionIds && !context.decisionExecutionIds.has(decisionId)) {
        invalid(`strategyBinding.exitChecks[${index}].decisionId references an unknown decision`);
      }
      const executionIds = uniqueStrings(
        check.executionIds,
        `strategyBinding.exitChecks[${index}].executionIds`,
        true,
      );
      const ownedExecutions = context.decisionExecutionIds?.get(decisionId);
      for (const executionId of executionIds) {
        if (seenExecutions.has(executionId)) invalid(`strategyBinding.exitChecks duplicates execution ${executionId}`);
        seenExecutions.add(executionId);
        if (ownedExecutions && !ownedExecutions.has(executionId)) {
          invalid(`strategyBinding.exitChecks[${index}] execution ${executionId} is not owned by decision ${decisionId}`);
        }
      }
      if (!Object.hasOwn(check, "comparedPlanVersionId") ||
          (check.comparedPlanVersionId !== null && typeof check.comparedPlanVersionId !== "string")) {
        invalid(`strategyBinding.exitChecks[${index}].comparedPlanVersionId must be a string or null`);
      }
      if (check.comparedPlanVersionId !== null) stringValue(check.comparedPlanVersionId, `strategyBinding.exitChecks[${index}].comparedPlanVersionId`);
      if (check.adherence !== null && check.adherence !== "as-planned" && check.adherence !== "deviated" && check.adherence !== "no-plan") {
        invalid(`strategyBinding.exitChecks[${index}].adherence has an invalid value`);
      }
      if (check.recordedPhase !== "post-review") invalid(`strategyBinding.exitChecks[${index}].recordedPhase must be post-review`);
      const comparedRuleIds = uniqueStrings(check.comparedRuleIds, `strategyBinding.exitChecks[${index}].comparedRuleIds`);
      for (const ruleId of comparedRuleIds) {
        if (!exitRuleIds.has(ruleId)) invalid(`strategyBinding.exitChecks[${index}] references an unknown exit rule ${ruleId}`);
      }
      if (check.adherence === "no-plan" && (check.comparedPlanVersionId !== null || comparedRuleIds.length > 0)) {
        invalid(`strategyBinding.exitChecks[${index}].adherence no-plan cannot reference a plan or exit rule`);
      }
      timestamp(check.recordedAt, `strategyBinding.exitChecks[${index}].recordedAt`);
    });
  }
}
