import Decimal from "decimal.js";

import { canonicalRecord } from "../trade-revisions";
import { isMonthlyEvidenceScope, isMonthlyStatement } from "../../import/monthly-statement";
import { tradeNatureOf, type TradeExecution } from "../../trades/types";
import type { AccountCorrection } from "./row-mappers";
import type { ImportHistoryEntry } from "../import-history";

function withoutMonthlyEvidence(entry: ImportHistoryEntry): ImportHistoryEntry {
  const metadata = { ...entry };
  delete metadata.monthly;
  return metadata;
}

function parseRevisionRequest(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A legacy scoped supplement was persisted before MonthlyEvidenceScope existed.
 * Recover its target only from the revision request written in the same batch;
 * an unproven batch must not become document-wide evidence during bootstrap.
 */
export function projectImportHistoryMonthly(
  entry: ImportHistoryEntry,
  revisionRequestJson: unknown,
): ImportHistoryEntry {
  if (entry.monthly === undefined) return entry;
  if (!isMonthlyStatement(entry.monthly)) return withoutMonthlyEvidence(entry);

  const isLegacyScopedSupplement = entry.id.startsWith("supplement:") && entry.instrumentCount === 1;
  if (!isLegacyScopedSupplement) return entry;

  const request = parseRevisionRequest(revisionRequestJson);
  const importHistory = request?.importHistory;
  if (!request || request.id !== entry.id || !importHistory || typeof importHistory !== "object" || Array.isArray(importHistory)) {
    return withoutMonthlyEvidence(entry);
  }
  const auditHistory = importHistory as Record<string, unknown>;
  if (auditHistory.id !== entry.id || auditHistory.instrumentCount !== 1) {
    return withoutMonthlyEvidence(entry);
  }
  const instrumentId = request.instrumentId;
  const accountId = request.accountId;
  const derivedScope = { instrumentId, accountId };
  if (!isMonthlyEvidenceScope(derivedScope)) return withoutMonthlyEvidence(entry);

  const auditMonthly = auditHistory.monthly;
  if (!isMonthlyStatement(auditMonthly)) return withoutMonthlyEvidence(entry);
  if (
    auditMonthly.documentId !== entry.monthly.documentId ||
    auditMonthly.accountId !== accountId ||
    (entry.monthly.accountId !== undefined && entry.monthly.accountId !== accountId)
  ) {
    return withoutMonthlyEvidence(entry);
  }

  if (entry.monthly.evidenceScope !== undefined) {
    return isMonthlyEvidenceScope(entry.monthly.evidenceScope) &&
      entry.monthly.evidenceScope.instrumentId === instrumentId &&
      entry.monthly.evidenceScope.accountId === accountId
      ? entry
      : withoutMonthlyEvidence(entry);
  }

  return {
    ...entry,
    monthly: { ...entry.monthly, evidenceScope: derivedScope },
  };
}

function executionCorrectionIdentity(execution: TradeExecution): string {
  const decimal = (value: string) => {
    try {
      const normalized = new Decimal(value);
      return normalized.isFinite() ? normalized.toString() : `invalid:${value}`;
    } catch {
      return `invalid:${value}`;
    }
  };
  return canonicalRecord({
    instrumentId: execution.instrument.id,
    side: execution.side,
    executedAt: execution.executedAt,
    quantity: decimal(execution.quantity),
    price: decimal(execution.price),
  });
}

function executionSourceDocument(execution: TradeExecution): string | undefined {
  const platform = execution.source.platform.trim();
  const fingerprint = execution.source.fileFingerprint?.trim();
  if (platform && fingerprint) return `fingerprint:${platform}|${fingerprint}`;
  const fileName = execution.source.fileName?.trim();
  if (platform && fileName) return `file:${platform}|${fileName}`;
  return undefined;
}

function executionSourceOrderReference(execution: TradeExecution): string | undefined {
  return execution.source.executionGroup?.orderReference?.trim() || undefined;
}

function sameTrustedSourceProvenance(
  existing: TradeExecution,
  incoming: TradeExecution,
): boolean {
  if (
    existing.source.platform.trim() !== incoming.source.platform.trim() ||
    existing.instrument.currency.trim().toUpperCase() !== incoming.instrument.currency.trim().toUpperCase() ||
    tradeNatureOf(existing) !== tradeNatureOf(incoming)
  ) return false;
  const nature = tradeNatureOf(existing);
  if (nature === "simulation" && existing.source.simulationRunId !== incoming.source.simulationRunId) return false;

  const existingDocument = executionSourceDocument(existing);
  const incomingDocument = executionSourceDocument(incoming);
  if (!existingDocument || existingDocument !== incomingDocument) return false;

  const provenanceChecks: boolean[] = [];
  const existingRowFingerprint = existing.source.statementRowFingerprint?.trim();
  const incomingRowFingerprint = incoming.source.statementRowFingerprint?.trim();
  if (existingRowFingerprint && incomingRowFingerprint) {
    provenanceChecks.push(existingRowFingerprint === incomingRowFingerprint);
  }
  if (typeof existing.source.page === "number" && typeof incoming.source.page === "number") {
    provenanceChecks.push(
      Number.isFinite(existing.source.page) &&
      Number.isFinite(incoming.source.page) &&
      existing.source.page === incoming.source.page &&
      existing.source.row === incoming.source.row,
    );
  }
  if (
    typeof existing.source.sourceOrder === "number" &&
    typeof incoming.source.sourceOrder === "number"
  ) {
    provenanceChecks.push(
      Number.isFinite(existing.source.sourceOrder) &&
      Number.isFinite(incoming.source.sourceOrder) &&
      existing.source.sourceOrder === incoming.source.sourceOrder,
    );
  }
  const existingOrderReference = executionSourceOrderReference(existing);
  const incomingOrderReference = executionSourceOrderReference(incoming);
  if (existingOrderReference && incomingOrderReference) {
    provenanceChecks.push(existingOrderReference === incomingOrderReference);
  }
  if (provenanceChecks.length === 0) {
    provenanceChecks.push(
      Number.isFinite(existing.source.row) &&
      Number.isFinite(incoming.source.row) &&
      existing.source.row === incoming.source.row,
    );
  }
  return provenanceChecks.length > 0 && provenanceChecks.every(Boolean);
}

/** A source clock review may remove a previously inferred instant without changing a fill. */
function sameReviewedPrintedExecution(existing: TradeExecution, incoming: TradeExecution): boolean {
  const before=existing.source, after=incoming.source;
  if(before.platform!=='futu'||after.platform!=='futu'||before.templateId!=='F4'||after.templateId!=='F4'||
    before.timeEvidence!=='inferred'||after.timeEvidence!=='document'||after.timePrecision!=='date-only'||
    !before.fileFingerprint||before.fileFingerprint!==after.fileFingerprint||
    !Number.isInteger(before.page)||before.page!==after.page||before.row!==after.row||
    !before.sourceTimestampText||before.sourceTimestampText!==after.sourceTimestampText||
    !/^\d{4}[/-]\d{2}[/-]\d{2} \d{2}:\d{2}:\d{2}$/.test(after.sourceTimestampText)||
    incoming.executedAt!==after.sourceTimestampText.slice(0,10).replaceAll('/','-'))return false;
  if(existing.fee!==incoming.fee||existing.instrument.market!==incoming.instrument.market||existing.instrument.symbol!==incoming.instrument.symbol)return false;
  for(const field of ['grossAmount','cashChange','settlementDate'] as const) {
    if(before[field]===undefined||before[field]!==after[field])return false;
  }
  return executionCorrectionIdentity({...existing,executedAt:incoming.executedAt})===executionCorrectionIdentity(incoming);
}

export function canCarryAccountCorrection(
  existing: TradeExecution,
  incoming: TradeExecution,
  correction: AccountCorrection,
): boolean {
  return (
    (incoming.accountId === correction.originalAccountId ||
      incoming.accountId === correction.canonicalAccountId) &&
    (executionCorrectionIdentity(existing) === executionCorrectionIdentity(incoming) || sameReviewedPrintedExecution(existing,incoming)) &&
    sameTrustedSourceProvenance(existing, incoming)
  );
}

export function replacementConflict(): never {
  throw new Error("Execution replacement identity conflict");
}

// A preview holds the compared rows, not the entire account. Instrument names
// may be resolved in the meantime and are not part of the original fill.
export function importSnapshot(execution: TradeExecution) {
  const { id, symbol, market, currency } = execution.instrument;
  return canonicalRecord({ ...execution, instrument: { id, symbol, market, currency } });
}

export function continueExecution(previous: TradeExecution, next: TradeExecution, monthly: boolean): TradeExecution {
  const before = previous.source;
  const after = next.source;
  const reviewedClock = sameReviewedPrintedExecution(previous, next);
  if (previous.accountId !== next.accountId ||
      previous.instrument.market !== next.instrument.market ||
      previous.instrument.symbol !== next.instrument.symbol ||
      previous.instrument.currency !== next.instrument.currency ||
      tradeNatureOf(previous) !== tradeNatureOf(next) ||
      (!reviewedClock && executionCorrectionIdentity(previous) !== executionCorrectionIdentity(next))) {
    replacementConflict();
  }
  // A filename may be supplied later. Renaming it requires the same document.
  if (before.fileName && after.fileName && before.fileName !== after.fileName &&
      (!before.fileFingerprint || before.fileFingerprint !== after.fileFingerprint)) replacementConflict();
  for (const key of [
    "platform", "fileFingerprint", "statementRowFingerprint", "sheet", "page", "row",
    "sourceOrder", "statementMonth", "simulationRunId", "simulationRole", "sourceTimestampText",
    "settlementDate", "grossAmount", "cashChange", "reportedPrice", "settlement", "executionGroup", "fragments",
  ] as const) {
    if (before[key] !== undefined && after[key] !== undefined &&
        canonicalRecord(before[key]) !== canonicalRecord(after[key])) replacementConflict();
  }
  const oldTrade = before.sourceTradeId ?? before.simulationTradeId;
  const newTrade = after.sourceTradeId ?? after.simulationTradeId;
  if (oldTrade && newTrade && oldTrade !== newTrade) replacementConflict();
  if (before.feeStatus === "reported" && after.feeStatus && after.feeStatus !== "reported") replacementConflict();
  if (previous.fee !== next.fee) {
    let oldFee: Decimal, newFee: Decimal;
    try {
      oldFee = new Decimal(previous.fee);
      newFee = new Decimal(next.fee);
    } catch { return replacementConflict(); }
    const feeUpgrade = oldFee.isZero() && before.feeStatus !== "reported" &&
      (after.feeStatus === "reported" || (!before.feeStatus && !after.feeStatus));
    if (!newFee.isFinite() || (!oldFee.eq(newFee) && !feeUpgrade)) replacementConflict();
  }

  const source = { ...before };
  // The monthly overlay is authoritative for removals as well as additions.
  if (monthly) {
    delete source.openingPosition;
    delete source.statementPositions;
    delete source.positionEvents;
    delete source.historyIncomplete;
  }
  if (reviewedClock) {
    delete source.sourceTimezone;
    delete source.timeCandidates;
    delete source.timeInferenceReason;
    delete source.timeConfidence;
  }
  Object.assign(source, after);
  if (before.fileName) source.fileName = before.fileName;
  if (before.batchId) source.batchId = before.batchId;
  return { ...next, source, accountLabel: next.accountLabel || previous.accountLabel };
}
