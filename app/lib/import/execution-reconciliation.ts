import { Temporal } from "@js-temporal/polyfill";
import Decimal from "decimal.js";

import { canonicalInstrumentId } from "../instruments/display-name";
import { tradeNatureOf, tradeScopeKey, type TradeExecution } from "../trades/types";

export type ReconciliationDecision =
  | "keep-existing"
  | "use-incoming"
  | "keep-both";

export type ExecutionConflict = {
  id: string;
  candidateKey: string;
  existing: TradeExecution[];
  incoming: TradeExecution[];
};

export type ExecutionReconciliation = {
  acceptedIncoming: TradeExecution[];
  automaticReplacementIds: string[];
  duplicates: Array<{
    kept: TradeExecution;
    skipped: TradeExecution;
  }>;
  conflicts: ExecutionConflict[];
};

type TaggedExecution = {
  execution: TradeExecution;
  origin: "current" | "incoming";
  candidateKey: string;
  coreKey: string;
  sourceInstanceId: string;
  sourceVerified: boolean;
  instantVerified: boolean;
  coreVerified: boolean;
};

function executionInstantIdentity(executedAt: string) {
  try {
    return {
      value: Temporal.Instant.from(executedAt).toString(),
      verified: true,
    } as const;
  } catch {
    return { value: `invalid:${executedAt}`, verified: false } as const;
  }
}

function decimalIdentity(value: unknown) {
  const raw = typeof value === "string" ? value : String(value ?? "");
  try {
    const decimal = new Decimal(raw);
    if (!decimal.isFinite() || !decimal.gt(0)) {
      return { value: `invalid:${raw}`, verified: false } as const;
    }
    return { value: decimal.toString(), verified: true } as const;
  } catch {
    return { value: `invalid:${raw}`, verified: false } as const;
  }
}

function executionInstrumentIdentity(execution: TradeExecution) {
  const instrument = execution.instrument;
  const symbol = instrument?.symbol;
  const market = instrument?.market;
  if (
    typeof symbol === "string" &&
    symbol.trim() &&
    typeof market === "string" &&
    market.trim()
  ) {
    return canonicalInstrumentId(symbol, market);
  }
  const instrumentId = instrument?.id;
  return typeof instrumentId === "string" && instrumentId.trim()
    ? instrumentId.trim().toUpperCase()
    : `unknown:${execution.id}`;
}

export function executionCandidateKey(execution: TradeExecution) {
  const simulation = tradeNatureOf(execution) === "simulation"
    ? `${tradeScopeKey(execution)}:${execution.source.sourceTradeId ?? execution.source.simulationTradeId ?? ""}|`
    : "";
  return `${simulation}${execution.source.timePrecision === "date-only" ? `account:${execution.accountId}|` : ""}${executionInstrumentIdentity(execution)}|${
    executionInstantIdentity(execution.executedAt).value
  }`;
}

function executionCoreIdentity(execution: TradeExecution) {
  const quantity = decimalIdentity(execution.quantity);
  const price = decimalIdentity(execution.price);
  return {
    value: [
      execution.side,
      quantity.value,
      price.value,
      ...(execution.source.timePrecision === "date-only" ? [execution.source.statementRowFingerprint ?? "", new Decimal(execution.fee || 0).toString()] : []),
    ].join("|"),
    verified: quantity.verified && price.verified,
  };
}

export function executionCoreKey(execution: TradeExecution) {
  return executionCoreIdentity(execution).value;
}

function reportedFeesDisagree(left: TradeExecution, right: TradeExecution) {
  if (left.source.feeStatus !== "reported" || right.source.feeStatus !== "reported") return false;
  try {
    const leftFee = new Decimal(left.fee);
    const rightFee = new Decimal(right.fee);
    return leftFee.isFinite() && rightFee.isFinite() && !leftFee.eq(rightFee);
  } catch {
    return false;
  }
}

export function executionSourceIdentity(execution: TradeExecution) {
  const source = execution.source;
  const fingerprint =
    typeof source?.fileFingerprint === "string"
      ? source.fileFingerprint.trim()
      : "";
  if (fingerprint) {
    return { id: `fingerprint:${fingerprint}`, verified: true } as const;
  }

  const platform =
    typeof source?.platform === "string" ? source.platform.trim() : "";
  const fileName =
    typeof source?.fileName === "string" ? source.fileName.trim() : "";
  if (platform && fileName) {
    return { id: `file:${platform}|${fileName}`, verified: true } as const;
  }

  return { id: `execution:${execution.id}`, verified: false } as const;
}

export function executionSourceInstanceId(execution: TradeExecution) {
  return executionSourceIdentity(execution).id;
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try { Temporal.PlainDate.from(value); return true; } catch { return false; }
}

type SortEntry = { execution: TradeExecution; calendarDate: boolean; key?: ReturnType<typeof executionOrderKey> };
function sortEntry(execution: TradeExecution): SortEntry {
  return { execution, calendarDate: isCalendarDate(execution.executedAt) };
}

export function compareExecutions(left: TradeExecution, right: TradeExecution) {
  return compareExecutionEntries(sortEntry(left), sortEntry(right), parseInstant);
}

export function sortExecutions(executions: TradeExecution[]) {
  return sortWithParser(executions, parseInstant);
}

type InstantParser = (value: string) => bigint;
const parseInstant: InstantParser = (value) => {
  // Only exact UTC round trips qualify. Date can silently normalize invalid
  // days, and non-millisecond instants must keep Temporal's full precision.
  if ((value.length === 20 || value.length === 24) && value.endsWith("Z")) {
    const iso = value.length === 20 ? value.slice(0, -1) + ".000Z" : value;
    const millis = Date.parse(iso);
    if (Number.isFinite(millis) && new Date(millis).toISOString() === iso) {
      return BigInt(millis) * BigInt(1_000_000);
    }
  }
  return Temporal.Instant.from(value).epochNanoseconds;
};

function sortWithParser(executions: TradeExecution[], parser: InstantParser) {
  return executions.map(sortEntry).sort((left, right) => compareExecutionEntries(left, right, parser)).map(({ execution }) => execution);
}

export function createCachedExecutionSorter() {
  const cache = new Map<string, bigint>();
  const parser: InstantParser = (value) => {
    if (typeof value !== "string" || value.length > 128) return parseInstant(value);
    const cached = cache.get(value);
    if (cached !== undefined) return cached;
    const parsed = parseInstant(value);
    if (cache.size === 32768) cache.delete(cache.keys().next().value!);
    cache.set(value, parsed);
    return parsed;
  };
  return { sort: (executions: TradeExecution[]) => sortWithParser(executions, parser), clear: () => cache.clear() };
}

function compareExecutionEntries(leftEntry: SortEntry, rightEntry: SortEntry, parser: InstantParser) {
  const left = leftEntry.execution;
  const right = rightEntry.execution;
  // Date-only evidence belongs in its calendar day, not after every timestamp
  // in the library. This ordering does not manufacture an execution instant.
  if (leftEntry.calendarDate || rightEntry.calendarDate) {
    const day = (execution: TradeExecution) => execution.executedAt.slice(0, 10);
    const difference = day(left).localeCompare(day(right));
    if (difference) return difference;
    const precisionOrder = Number(rightEntry.calendarDate) - Number(leftEntry.calendarDate);
    if (precisionOrder) return precisionOrder;
    return (left.source.sourceOrder ?? left.source.row) - (right.source.sourceOrder ?? right.source.row) || left.id.localeCompare(right.id);
  }
  const leftKey = leftEntry.key ??= executionOrderKey(left, parser);
  const rightKey = rightEntry.key ??= executionOrderKey(right, parser);
  const categoryDifference = leftKey.timeCategory - rightKey.timeCategory;
  let timeDifference = 0;
  if (leftKey.timeCategory === 0 && rightKey.timeCategory === 0) {
    const leftInstant = leftKey.timeValue as bigint;
    const rightInstant = rightKey.timeValue as bigint;
    timeDifference =
      leftInstant < rightInstant ? -1 : leftInstant > rightInstant ? 1 : 0;
  } else if (leftKey.timeCategory === 1 && rightKey.timeCategory === 1) {
    timeDifference = String(leftKey.timeValue).localeCompare(
      String(rightKey.timeValue),
    );
  }
  return (
    categoryDifference ||
    timeDifference ||
    leftKey.sourceOrder - rightKey.sourceOrder ||
    leftKey.id.localeCompare(rightKey.id)
  );
}

function executionOrderKey(execution: TradeExecution, parser: InstantParser) {
  const executedAt =
    typeof execution.executedAt === "string" ? execution.executedAt : "";
  let timeCategory: 0 | 1 = 0;
  let timeValue: bigint | string;
  try {
    timeValue = parser(executedAt);
  } catch {
    timeCategory = 1;
    timeValue = executedAt;
  }
  const source = execution.source;
  const sourceOrderCandidate = source?.sourceOrder ?? source?.row;
  const sourceOrder =
    typeof sourceOrderCandidate === "number" &&
    Number.isFinite(sourceOrderCandidate)
      ? sourceOrderCandidate
      : Number.MAX_SAFE_INTEGER;
  return {
    timeCategory,
    timeValue,
    sourceOrder,
    id: typeof execution.id === "string" ? execution.id : "",
  };
}

function hasMeaningfulAccount(execution: TradeExecution) {
  const account = `${execution.accountId ?? ""} ${
    execution.accountLabel ?? ""
  }`.trim();
  return Boolean(account) && !/(unknown|unassigned|未指定|未知)/i.test(account);
}

function hasMeaningfulFee(execution: TradeExecution) {
  try {
    return !new Decimal(execution.fee || 0).isZero();
  } catch {
    return false;
  }
}

function hasResolvedName(execution: TradeExecution) {
  const name =
    typeof execution.instrument?.name === "string"
      ? execution.instrument.name.trim()
      : "";
  const symbol =
    typeof execution.instrument?.symbol === "string"
      ? execution.instrument.symbol.trim().toUpperCase()
      : "";
  return Boolean(name) &&
    name !== "名称待行情源补充" &&
    (!symbol || name.toUpperCase() !== symbol);
}

function evidenceRank(execution: TradeExecution) {
  return [
    Number(hasMeaningfulFee(execution)),
    Number(hasMeaningfulAccount(execution)),
    Number(hasResolvedName(execution)),
    Number(execution.source?.inputKind === "statement"),
  ] as const;
}

export function compareExecutionEvidence(
  left: TradeExecution,
  right: TradeExecution,
) {
  // A reported zero is evidence too; unknown placeholders must not outrank it.
  // Leave records without explicit fee status on the legacy ranking path.
  if (left.source.feeStatus === "reported" && right.source.feeStatus === "unknown") return 1;
  if (right.source.feeStatus === "reported" && left.source.feeStatus === "unknown") return -1;
  const leftRank = evidenceRank(left);
  const rightRank = evidenceRank(right);
  const leftCount = leftRank[0] + leftRank[1] + leftRank[2];
  const rightCount = rightRank[0] + rightRank[1] + rightRank[2];
  return (
    leftCount - rightCount ||
    leftRank[3] - rightRank[3] ||
    leftRank[0] - rightRank[0] ||
    leftRank[1] - rightRank[1] ||
    leftRank[2] - rightRank[2]
  );
}

function compareTagged(left: TaggedExecution, right: TaggedExecution) {
  return (
    compareExecutions(left.execution, right.execution) ||
    left.sourceInstanceId.localeCompare(right.sourceInstanceId) ||
    left.origin.localeCompare(right.origin)
  );
}

function selectRepresentative<
  T extends { execution: TradeExecution; origin: "current" | "incoming" },
>(candidates: T[], occurrenceCount: (candidate: T) => number = () => 0) {
  return [...candidates].sort(
    (left, right) =>
      compareExecutionEvidence(right.execution, left.execution) ||
      occurrenceCount(right) - occurrenceCount(left) ||
      Number(right.origin === "current") - Number(left.origin === "current") ||
      compareExecutions(left.execution, right.execution) ||
      executionSourceInstanceId(left.execution).localeCompare(
        executionSourceInstanceId(right.execution),
      ),
  )[0];
}

function groupBy<T>(values: readonly T[], keyOf: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  return groups;
}

export function reconcileExecutions(
  current: readonly TradeExecution[],
  incoming: readonly TradeExecution[],
): ExecutionReconciliation {
  const sameIdGroups = groupBy(
    [
      ...current.map((execution) => ({
        execution,
        origin: "current" as const,
      })),
      ...incoming.map((execution) => ({
        execution,
        origin: "incoming" as const,
      })),
    ],
    ({ execution }) => execution.id,
  );
  const effective: Array<{
    execution: TradeExecution;
    origin: "current" | "incoming";
  }> = [];
  const identityDuplicates: ExecutionReconciliation["duplicates"] = [];
  const identityReplacementIds = new Set<string>();
  for (const group of sameIdGroups.values()) {
    const hasIncoming = group.some(({ origin }) => origin === "incoming");
    if (!hasIncoming || group.length === 1) {
      effective.push(...group);
      continue;
    }
    const kept = selectRepresentative(group);
    effective.push(kept);
    for (const skipped of group) {
      if (skipped === kept) continue;
      identityDuplicates.push({
        kept: kept.execution,
        skipped: skipped.execution,
      });
    }
    if (
      kept.origin === "incoming" &&
      group.some(({ origin }) => origin === "current")
    ) {
      identityReplacementIds.add(kept.execution.id);
    }
  }

  const tagged: TaggedExecution[] = effective.map(({ execution, origin }) => {
    const sourceIdentity = executionSourceIdentity(execution);
    const instantIdentity = executionInstantIdentity(execution.executedAt);
    const coreIdentity = executionCoreIdentity(execution);
    return {
      execution,
      origin,
      candidateKey: executionCandidateKey(execution),
      coreKey: coreIdentity.value,
      sourceInstanceId: sourceIdentity.id,
      sourceVerified: sourceIdentity.verified,
      instantVerified: instantIdentity.verified,
      coreVerified: coreIdentity.verified,
    };
  });
  const acceptedIncoming = new Set<TaggedExecution>();
  const automaticReplacementIds = new Set(identityReplacementIds);
  const duplicates: ExecutionReconciliation["duplicates"] = [
    ...identityDuplicates,
  ];
  const unmatchedByCandidate = new Map<
    string,
    { current: TaggedExecution[]; incoming: TaggedExecution[] }
  >();

  const baseCandidateGroups = groupBy(tagged, ({ candidateKey }) => candidateKey);
  const candidateGroups = new Map<string, TaggedExecution[]>();
  for (const [key, group] of baseCandidateGroups) {
    if (group.some(item => item.execution.source.statementMonth || item.execution.source.templateId)) {
      // A monthly statement identifies an account. Do not collapse identical
      // fills in distinct accounts, even when older screenshot imports did.
      for (const [account, members] of groupBy(group, item => item.execution.accountId)) {
        candidateGroups.set(`${key}|account:${account}`, members);
      }
    } else candidateGroups.set(key, group);
  }
  for (const [candidateKey, candidateGroup] of [...candidateGroups].sort(
    ([left], [right]) => left.localeCompare(right),
  )) {
    const unmatched = { current: [], incoming: [] } as {
      current: TaggedExecution[];
      incoming: TaggedExecution[];
    };
    const coreGroups = groupBy(candidateGroup, ({ coreKey }) => coreKey);
    for (const coreGroup of [...coreGroups.values()]) {
      for (const record of coreGroup.filter(
        ({ sourceVerified, instantVerified, coreVerified }) =>
          !sourceVerified || !instantVerified || !coreVerified,
      )) {
        unmatched[record.origin].push(record);
        if (record.origin === "incoming") acceptedIncoming.add(record);
      }
      const sourceGroups = [
        ...groupBy(
          coreGroup.filter(
            ({ sourceVerified, instantVerified, coreVerified }) =>
              sourceVerified && instantVerified && coreVerified,
          ),
          ({ sourceInstanceId }) => sourceInstanceId,
        ),
      ]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, records]) => [...records].sort(compareTagged));
      const maximumMultiplicity = Math.max(
        0,
        ...sourceGroups.map((records) => records.length),
      );
      const sourceMultiplicity = new Map(
        sourceGroups.flatMap((records) =>
          records[0]
            ? [[records[0].sourceInstanceId, records.length] as const]
            : [],
        ),
      );

      for (let index = 0; index < maximumMultiplicity; index += 1) {
        const automaticPair = sourceGroups
          .map((records) => records[index])
          .filter((record): record is TaggedExecution => Boolean(record));
        if (automaticPair.length === 1) {
          const [record] = automaticPair;
          unmatched[record.origin].push(record);
          if (record.origin === "incoming") acceptedIncoming.add(record);
          continue;
        }

        // Contradictory reported fees require the same explicit choice as a
        // quantity/price conflict. Keep them intact when merging a decided batch.
        const feeConflicts = automaticPair.filter(left => automaticPair.some(right =>
          reportedFeesDisagree(left.execution, right.execution),
        ));
        if (feeConflicts.length > 0) {
          const feeRepresentatives = [...groupBy(feeConflicts, record => new Decimal(record.execution.fee).toString()).values()]
            .map(group => selectRepresentative(group, record => sourceMultiplicity.get(record.sourceInstanceId) ?? 0));
          const retained = new Set(feeRepresentatives);
          for (const record of feeRepresentatives) {
            unmatched[record.origin].push(record);
            if (record.origin === "incoming") acceptedIncoming.add(record);
          }
          for (const skipped of automaticPair.filter(record => !retained.has(record))) {
            const kept = feeRepresentatives.find(record => skipped.execution.source.feeStatus === "reported" &&
              !reportedFeesDisagree(record.execution, skipped.execution)) ?? selectRepresentative(feeRepresentatives);
            duplicates.push({ kept: kept.execution, skipped: skipped.execution });
            if (kept.origin === "incoming" && skipped.origin === "current") automaticReplacementIds.add(skipped.execution.id);
          }
          continue;
        }

        const kept = selectRepresentative(
          automaticPair,
          ({ sourceInstanceId }) =>
            sourceMultiplicity.get(sourceInstanceId) ?? 0,
        );
        if (kept.origin === "incoming") acceptedIncoming.add(kept);
        for (const skipped of automaticPair) {
          if (skipped === kept) continue;
          duplicates.push({ kept: kept.execution, skipped: skipped.execution });
          if (kept.origin === "incoming" && skipped.origin === "current") {
            automaticReplacementIds.add(skipped.execution.id);
          }
        }
      }
    }
    unmatchedByCandidate.set(candidateKey, unmatched);
  }

  const conflicts: ExecutionConflict[] = [];
  for (const [candidateKey, unmatched] of [...unmatchedByCandidate].sort(
    ([left], [right]) => left.localeCompare(right),
  )) {
    const conflictingIncoming = unmatched.incoming.filter((candidate) =>
      unmatched.current.some(
        (existing) =>
          existing.sourceVerified &&
          candidate.sourceVerified &&
          existing.instantVerified &&
          candidate.instantVerified &&
          existing.coreVerified &&
          candidate.coreVerified &&
          existing.sourceInstanceId !== candidate.sourceInstanceId &&
          (existing.coreKey !== candidate.coreKey || reportedFeesDisagree(existing.execution, candidate.execution)),
      ),
    );
    if (conflictingIncoming.length === 0) continue;
    const conflictingExisting = unmatched.current.filter((existing) =>
      conflictingIncoming.some(
        (candidate) =>
          existing.sourceVerified &&
          candidate.sourceVerified &&
          existing.instantVerified &&
          candidate.instantVerified &&
          existing.coreVerified &&
          candidate.coreVerified &&
          existing.sourceInstanceId !== candidate.sourceInstanceId &&
          (existing.coreKey !== candidate.coreKey || reportedFeesDisagree(existing.execution, candidate.execution)),
      ),
    );
    for (const conflict of conflictingIncoming) {
      acceptedIncoming.delete(conflict);
    }
    conflicts.push({
      id: `conflict:${candidateKey}`,
      candidateKey,
      existing: conflictingExisting
        .map(({ execution }) => execution)
        .sort(compareExecutions),
      incoming: conflictingIncoming
        .map(({ execution }) => execution)
        .sort(compareExecutions),
    });
  }

  return {
    acceptedIncoming: [...acceptedIncoming]
      .map(({ execution }) => execution)
      .sort(compareExecutions),
    automaticReplacementIds: [...automaticReplacementIds].sort(),
    duplicates: duplicates.sort(
      (left, right) =>
        compareExecutions(left.skipped, right.skipped) ||
        compareExecutions(left.kept, right.kept),
    ),
    conflicts,
  };
}

export function applyReconciliationDecisions(
  current: readonly TradeExecution[],
  reconciliation: ExecutionReconciliation,
  decisions: ReadonlyMap<string, ReconciliationDecision>,
): {
  currentAfterReplacements: TradeExecution[];
  incomingToMerge: TradeExecution[];
} {
  const removalIds = new Set(reconciliation.automaticReplacementIds);
  const incomingToMerge = [...reconciliation.acceptedIncoming];

  for (const conflict of reconciliation.conflicts) {
    const decision = decisions.get(conflict.id);
    if (!decision) {
      throw new Error(`Reconciliation decision required for ${conflict.id}`);
    }
    if (decision === "keep-existing") continue;
    incomingToMerge.push(...conflict.incoming);
    if (decision === "use-incoming") {
      for (const existing of conflict.existing) removalIds.add(existing.id);
    }
  }

  return {
    currentAfterReplacements: current
      .filter(({ id }) => !removalIds.has(id))
      .sort(compareExecutions),
    incomingToMerge: incomingToMerge.sort(compareExecutions),
  };
}
