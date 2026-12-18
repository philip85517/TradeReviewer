import { putMarketBadge, readMarketBadges } from "./live-market-badges";
import { liveBody, liveIndexRevision, matchingLiveDetail, matchingLiveDirectory, matchingLiveResult, readHoldingQuotes, readLiveFillPage } from "./live-index-store";
import type { LiveDetail } from "../trades/live-directory";
import { buildRecallEvidenceEpisodes } from '../recall/evidence-episodes';
import { RecallEvidenceIndex } from '../recall/evidence-index';
import { carryGiftAcquisitionEvidence } from "../trades/gift-acquisition-evidence";
import "server-only";

import Decimal from "decimal.js";
import { Temporal } from "@js-temporal/polyfill";
import { canonicalRecord, type TradeRevision, type TradeRevisionRequest, type TradeRevisionResult, type TradeRevisionDeltaResult } from "./trade-revisions";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { SQLITE_MIGRATIONS } from "../../../db/sqlite-schema";
import { withSqliteTransaction } from "../../../db/sqlite";
import { normalizeDrawing, validateDrawing } from "../chart/drawings";
import { belongsToMonthlyDocument } from "../import/statement-identity";
import { compareExecutions, executionCandidateKey, reconcileExecutions, sortExecutions } from "../import/execution-reconciliation";
import type { TagSuggestionRecord } from "../insights/types";
import { createEmptyEpisodeReviewRecord } from "../reviews/review-metrics";
import type { CoverageSegment, DailyCandleRecord, IntervalCoverageSegment, MarketCandleRecord, NativeMarketInterval } from "../market/contracts";
import { summarizeRecallDocument } from "../recall/summary";
import { listRecallReviewSummaries } from "../recall/server-repository";
import { validateRecallDocument } from "../recall/document";
import type { RecallDocument } from "../recall/types";
import type { EpisodeReviewRecord } from "../reviews/types";
import {
  isReviewSummaryNote,
  reviewSummarySettingKey,
  type ReviewSummaryNote,
} from "../reviews/review-summary";
import { tradeNatureOf, type TradeExecution } from "../trades/types";
import type { ChartSettings } from "./chart-settings";
import { validReviewExtensions } from "../reviews/review-metrics";
import type { ImportHistoryEntry } from "./import-history";
import { isMonthlyEvidenceScope, isMonthlyStatement } from "../import/monthly-statement";
import { canonicalInstrumentId, instrumentDisplayName } from "../instruments/display-name";
import {
  validateResolvedInstrument,
  mergeExchange,
  validateExchange,
  validateLocalizedNameLookup,
  validateLocalizedInstrumentName,
  type LocalizedInstrumentName,
  type ResolvedInstrument,
} from "../instruments/metadata-contracts";
import type { MarketDataJob } from "./market-data-jobs";
import type { EpisodeReviewState } from "./review-storage";
import { readLibraryAccountDirectory } from "./library-account-directory";
import { buildTradeEpisodes } from "../trades/episodes";
import { bridgeRecallCompletions, type RecallCompletionProjection } from "./recall-completion-bridge";
import type {
  BrowserStatePayload,
  CoverageRecord,
  ExecutionMergeReport,
  MergeTradeDataInput,
  MigrationReport,
  ProviderSymbolRecord,
  SqliteStatus,
  StorageBootstrap,
  LiveDirectoryBootstrap,
  LibraryScope,
  LibraryScopeBootstrap,
  StoredInstrument,
} from "./sqlite-contracts";

type Row = Record<string, unknown>;
type IntervalCoverageRecord = IntervalCoverageSegment & {
  instrumentId: string;
  adjustmentMode?: "raw";
};
type IntervalCoverageInput = IntervalCoverageSegment & {
  instrumentId?: string;
  adjustmentMode?: "raw";
};
type NormalizedIntervalCoverageRecord = IntervalCoverageRecord & {
  adjustmentMode: "raw";
};
type MarketDataCommitInput = {
  instrumentId: string;
  candles: DailyCandleRecord[];
  coverage: CoverageSegment[];
  providerSymbol?: { provider: string; symbol: string };
};
type IntervalMarketDataCommitInput = {
  instrumentId: string;
  interval: "15m" | "1h" | "1D";
  candles: MarketCandleRecord[];
  coverage: IntervalCoverageSegment[];
  providerSymbol?: { provider: string; symbol: string };
};
type MigrationCounts = Pick<MigrationReport, "inserted" | "duplicate" | "conflict">;

const MARKET_DATA_STATUSES = new Set([
  "not-requested", "syncing", "complete", "latest-available", "partial", "stale",
  "source-rate-limited", "source-forbidden", "source-unavailable",
  "invalid-response", "storage-error", "needs-provider", "ready", "error",
]);
const COVERAGE_STATUSES = new Set([
  "not-requested", "syncing", "complete", "latest-available", "partial", "stale",
  "source-rate-limited", "source-forbidden", "source-unavailable",
  "invalid-response", "storage-error",
]);

function marketCurrency(market: string): string {
  if (market === "HK") return "HKD";
  if (market === "CN-SH" || market === "CN-SZ") return "CNY";
  return "USD";
}

function resolvedAtTimestamp(value: string | undefined): number | undefined {
  if (typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function newestByResolvedAt<T extends { resolvedAt: string }>(
  candidates: readonly (T | undefined)[],
): T | undefined {
  let newest: T | undefined;
  let newestTimestamp: number | undefined;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const timestamp = resolvedAtTimestamp(candidate.resolvedAt);
    if (timestamp === undefined) continue;
    if (newest === undefined || newestTimestamp === undefined || timestamp >= newestTimestamp) {
      newest = candidate;
      newestTimestamp = timestamp;
    }
  }
  return newest;
}

function storedLocalizedName(value: unknown): LocalizedInstrumentName | undefined {
  try {
    return validateLocalizedInstrumentName(value);
  } catch {
    return undefined;
  }
}

function storedMetadata(value: unknown): ResolvedInstrument | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Partial<ResolvedInstrument>;
  if (typeof candidate.market !== "string" || typeof candidate.symbol !== "string") return undefined;
  try {
    return validateResolvedInstrument(value, {
      market: candidate.market,
      symbol: candidate.symbol,
    });
  } catch {
    return undefined;
  }
}

function storedLookup(value: unknown): ResolvedInstrument["localizedNameLookup"] {
  try { return validateLocalizedNameLookup(value); } catch { return undefined; }
}

function storedExchange(value: unknown): ResolvedInstrument["exchange"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  try { return validateExchange((value as Record<string, unknown>).exchange); }
  catch { return undefined; }
}

function asString(value: unknown, field: string) {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  return value;
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value as Record<string, unknown>;
}

function assertStringFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  label: string,
): void {
  for (const field of fields) asString(record[field], label);
}

function assertOptionalStringFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  label: string,
): void {
  for (const field of fields) {
    if (record[field] !== undefined) asString(record[field], label);
  }
}

function parseJson<T>(value: unknown, field: string): T {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  try { return JSON.parse(value) as T; } catch { throw new Error(`Invalid ${field}`); }
}

function withoutMonthlyEvidence(entry: ImportHistoryEntry): ImportHistoryEntry {
  const { monthly: _monthly, ...metadata } = entry;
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
function projectImportHistoryMonthly(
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

function json(value: unknown, field: string) {
  try {
    assertJsonSafe(value, field);
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error(`Invalid ${field}`);
    return serialized;
  } catch { throw new Error(`Invalid ${field}`); }
}

function assertJsonSafe(value: unknown, field: string, seen = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return;
    throw new Error(`Invalid ${field}`);
  }
  if (typeof value !== "object" || value === undefined) throw new Error(`Invalid ${field}`);
  if (seen.has(value)) throw new Error(`Invalid ${field}`);
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item) => assertJsonSafe(item, field, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error(`Invalid ${field}`);
    Object.values(value).forEach((item) => assertJsonSafe(item, field, seen));
  }
  seen.delete(value);
}

function sameJson(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

type AccountCorrection = {
  originalAccountId: string;
  canonicalAccountId: string;
  reason: string;
  [key: string]: unknown;
};

type StoredExecutionEvidence = Record<string, unknown> & {
  accountCorrection?: AccountCorrection;
};

function validateAccountCorrection(value: unknown): AccountCorrection {
  const correction = asRecord(value, "account correction");
  assertStringFields(
    correction,
    ["originalAccountId", "canonicalAccountId", "reason"],
    "account correction",
  );
  const originalAccountId = correction.originalAccountId;
  const canonicalAccountId = correction.canonicalAccountId;
  const reason = correction.reason;
  if (
    typeof originalAccountId !== "string" ||
    typeof canonicalAccountId !== "string" ||
    typeof reason !== "string" ||
    !originalAccountId.trim() ||
    !canonicalAccountId.trim() ||
    !reason.trim() ||
    originalAccountId === canonicalAccountId
  ) {
    throw new Error("Invalid account correction");
  }
  assertJsonSafe(correction, "account correction");
  return correction as AccountCorrection;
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

function canCarryAccountCorrection(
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

function replacementConflict(): never {
  throw new Error("Execution replacement identity conflict");
}

// A preview holds the compared rows, not the entire account. Instrument names
// may be resolved in the meantime and are not part of the original fill.
function importSnapshot(execution: TradeExecution) {
  const { id, symbol, market, currency } = execution.instrument;
  return canonicalRecord({ ...execution, instrument: { id, symbol, market, currency } });
}

function continueExecution(previous: TradeExecution, next: TradeExecution, monthly: boolean): TradeExecution {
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

function validateInstrument(value: unknown): asserts value is StoredInstrument {
  const instrument = asRecord(value, "instrument");
  assertStringFields(
    instrument,
    ["id", "symbol", "name", "market", "currency"],
    "instrument",
  );
  if (instrument.localizedName !== undefined) {
    validateLocalizedInstrumentName(instrument.localizedName);
  }
  if (instrument.metadata !== undefined) {
    const metadata = asRecord(instrument.metadata, "instrument metadata");
    assertStringFields(metadata, ["market", "symbol", "name", "assetType", "source", "confidence", "resolvedAt"], "instrument metadata");
    if (metadata.market !== instrument.market || metadata.symbol !== instrument.symbol) {
      throw new Error("Invalid instrument metadata");
    }
    if (metadata.localizedName !== undefined) {
      validateLocalizedInstrumentName(metadata.localizedName);
    }
    validateExchange(metadata.exchange);
    assertJsonSafe(metadata, "instrument metadata");
  }
}

function isValidNumericEvidence(value: unknown): value is string {
  return typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
}

function validateSimulationReport(value: unknown) {
  const report = asRecord(value, "simulation report");
  if (Object.keys(report).length === 0 || Object.values(report).some(entry => !isValidNumericEvidence(entry))) {
    throw new Error("Invalid simulation report");
  }
}

function validateTradingViewSourceReport(value: unknown) {
  const report = asRecord(value, "TradingView source report");
  const numericFields = [
    "netPnl",
    "returnPercent",
    "favorableExcursion",
    "favorableExcursionPercent",
    "adverseExcursion",
    "adverseExcursionPercent",
    "cumulativePnl",
    "cumulativeReturnPercent",
  ] as const;
  const expectedFields = [...numericFields, "durationBars"];
  if (Object.keys(report).length !== expectedFields.length || Object.keys(report).some(field => !expectedFields.includes(field as typeof expectedFields[number]))) {
    throw new Error("Invalid TradingView source report");
  }
  assertStringFields(report, numericFields, "TradingView source report");
  if (numericFields.some(field => !isValidNumericEvidence(report[field]))
    || typeof report.durationBars !== "number" || !Number.isInteger(report.durationBars) || report.durationBars < 0) {
    throw new Error("Invalid TradingView source report");
  }
}

function validateSimulationEvidence(source: TradeExecution["source"]) {
  const hasSimulationEvidence = source.tradingNature === "simulated"
    || source.tradeNature === "simulation"
    || source.simulationRunId !== undefined
    || source.simulationTradeId !== undefined
    || source.sourceTradeId !== undefined
    || source.simulationRole !== undefined
    || source.simulationSignal !== undefined
    || source.simulationReport !== undefined
    || source.sourceReport !== undefined;
  if (!hasSimulationEvidence) return;

  const legacyTradeId = source.simulationTradeId;
  const sourceTradeId = source.sourceTradeId;
  const tradeId = sourceTradeId ?? legacyTradeId;
  const rolelessCurrentParserRow = source.tradeNature === "simulation"
    && source.tradingNature === undefined
    && source.simulationRole === undefined
    && sourceTradeId !== undefined
    && legacyTradeId === undefined
    && source.simulationReport === undefined;
  if (rolelessCurrentParserRow) {
    if (source.platform !== "tradingview"
      || typeof sourceTradeId !== "string" || !sourceTradeId.trim() || sourceTradeId !== sourceTradeId.trim()
      || typeof source.simulationRunId !== "string" || !source.simulationRunId.trim()
      || source.timePrecision !== "date-only" || source.sourceTimezone !== "Asia/Shanghai"
      || (source.simulationSignal !== undefined && typeof source.simulationSignal !== "string")) {
      throw new Error("Invalid simulation evidence");
    }
    if (source.sourceReport !== undefined) validateTradingViewSourceReport(source.sourceReport);
    return;
  }

  if (source.platform !== "tradingview"
    || (source.tradeNature !== "simulation" && source.tradingNature !== "simulated")
    || (source.tradeNature !== undefined && source.tradeNature !== "simulation")
    || (source.tradingNature !== undefined && source.tradingNature !== "simulated")
    || typeof source.simulationRunId !== "string" || !source.simulationRunId.trim()
    || typeof tradeId !== "string" || !tradeId.trim()
    || (legacyTradeId !== undefined && !/^\d+$/.test(legacyTradeId))
    || (legacyTradeId !== undefined && legacyTradeId !== tradeId)
    || (sourceTradeId !== undefined && sourceTradeId !== tradeId)
    || !["entry", "exit"].includes(source.simulationRole ?? "")
    || source.timePrecision !== "date-only" || source.sourceTimezone !== "Asia/Shanghai") {
    throw new Error("Invalid simulation evidence");
  }
  if (source.simulationSignal !== undefined && typeof source.simulationSignal !== "string") {
    throw new Error("Invalid simulation signal");
  }
  if (source.simulationReport !== undefined) {
    if (source.simulationRole !== "exit" || source.sourceReport !== undefined) throw new Error("Invalid simulation report");
    validateSimulationReport(source.simulationReport);
  }
  if (source.sourceReport !== undefined) {
    if ((source.simulationRole !== undefined && source.simulationRole !== "exit") || source.simulationReport !== undefined) throw new Error("Invalid TradingView source report");
    validateTradingViewSourceReport(source.sourceReport);
  }
}

function validateExecution(value: unknown): asserts value is TradeExecution {
  const item = asRecord(value, "execution") as Partial<TradeExecution>;
  assertStringFields(
    item as Record<string, unknown>,
    ["id", "accountId", "accountLabel", "executedAt", "quantity", "price", "fee"],
    "execution",
  );
  if (item.side !== "buy" && item.side !== "sell") throw new Error("Invalid execution");
  validateInstrument(item.instrument);
  if (!item.source || typeof item.source !== "object" || typeof item.source.platform !== "string" || typeof item.source.row !== "number") throw new Error("Invalid execution");
  const source = item.source;
  if (source.settlement !== undefined) {
    const settlement = asRecord(source.settlement, "cash settlement");
    assertStringFields(settlement,["currency","quantity","grossAmount","netAmount"],"cash settlement");
    const validDecimal = (value: unknown) => typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
    if (![settlement.quantity,settlement.grossAmount,settlement.netAmount].every(validDecimal)
      || Number(settlement.quantity) <= 0 || Number(settlement.grossAmount) <= 0) throw new Error("Invalid cash settlement");
    const fees=asRecord(settlement.fees,"settlement fees");
    if (Object.values(fees).some(value=>!validDecimal(value)||Number(value)<0)) throw new Error("Invalid settlement fees");
  }
  if (source.tradingNature !== undefined && !["simulated", "live", "unknown"].includes(source.tradingNature)) throw new Error("Invalid trading nature");
  validateSimulationEvidence(source);
  validateTradeScope(source.tradeNature ?? (source.tradingNature === "simulated" ? "simulation" : source.tradingNature), source.simulationRunId, "simulation execution");
}

function validateTradeScope(
  nature: unknown,
  simulationRunId: unknown,
  field: string,
) {
  if (nature !== undefined && nature !== "live" && nature !== "simulation" && nature !== "unknown") {
    throw new Error(`Invalid ${field}`);
  }
  if (simulationRunId !== undefined && (typeof simulationRunId !== "string" || !simulationRunId.trim())) {
    throw new Error(`Invalid ${field}`);
  }
  if (nature === "simulation" && (typeof simulationRunId !== "string" || !simulationRunId.trim())) {
    throw new Error(`Invalid ${field}`);
  }
  if (nature !== "simulation" && simulationRunId !== undefined) {
    throw new Error(`Invalid ${field}`);
  }
}

function validateReview(value: unknown): asserts value is EpisodeReviewRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid review");
  const item = value as Partial<EpisodeReviewRecord>;
  if (item.version !== 1 || typeof item.episodeId !== "string" || typeof item.instrumentId !== "string" || typeof item.updatedAt !== "string" || !item.plan || !item.review || !Array.isArray(item.confirmedTagIds)) throw new Error("Invalid review");
  for (const field of ["thesis", "expectedPath", "invalidationCondition", "targetRange", "plannedRiskAmount"] as const) asString(item.plan[field], "review plan");
  for (const field of ["riskManagement", "psychology", "reusableRule"] as const) asString(item.review[field], "review");
  if (typeof item.review.completed !== "boolean" || item.confirmedTagIds.some((tag) => typeof tag !== "string")) throw new Error("Invalid review");
  if (!validReviewExtensions(item.review)) throw new Error("Invalid review extensions");
  json(item, "review");
}

function validateReviewState(value: unknown): asserts value is EpisodeReviewState {
  if (!value || typeof value !== "object") throw new Error("Invalid review state");
  const state = value as EpisodeReviewState;
  if (state.version !== 2 || typeof state.episodeId !== "string" || typeof state.replayCursor !== "string" || !["15m", "1h", "4h", "1D", "1W"].includes(state.timeframe) || (state.activePanelTab !== "stats" && state.activePanelTab !== "notes") || !Array.isArray(state.drawings)) throw new Error("Invalid review state");
  for (const drawing of state.drawings) {
    if (!drawing || typeof drawing.id !== "string" || drawing.version !== 2 || drawing.episodeId !== state.episodeId || typeof drawing.name !== "string" || !Array.isArray(drawing.anchors) || !drawing.style || typeof drawing.style.color !== "string" || typeof drawing.style.lineWidth !== "number" || typeof drawing.style.opacity !== "number" || typeof drawing.zIndex !== "number" || typeof drawing.hidden !== "boolean" || typeof drawing.locked !== "boolean" || typeof drawing.createdAtCursor !== "string" || (drawing.visibleOn !== "all" && (!Array.isArray(drawing.visibleOn) || drawing.visibleOn.some((timeframe) => !["15m", "1h", "4h", "1D", "1W"].includes(timeframe)))) || !["pre-trade", "during-replay", "post-review"].includes(drawing.stage)) throw new Error("Invalid review drawing");
    try { validateDrawing(normalizeDrawing(drawing, state.episodeId, state.replayCursor, drawing.zIndex)); } catch { throw new Error("Invalid review drawing"); }
  }
}

function validateTagSuggestion(value: unknown): asserts value is TagSuggestionRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid tag suggestion");
  const item = value as Partial<TagSuggestionRecord>;
  if (item.version !== 1 || typeof item.id !== "string" || typeof item.episodeId !== "string" || typeof item.instrumentId !== "string" || typeof item.tagId !== "string" || !Array.isArray(item.evidence)) throw new Error("Invalid tag suggestion");
}

function validateImportHistory(value: unknown): asserts value is ImportHistoryEntry {
  const entry = asRecord(value, "import history");
  if (entry.monthly !== undefined && !isMonthlyStatement(entry.monthly)) throw new Error("Invalid monthly statement evidence");
  assertStringFields(entry, ["id", "fileName", "sourceLabel", "importedAt"], "import history");
  if (entry.tradingNature !== undefined && !["live","simulated","unknown"].includes(String(entry.tradingNature))) throw new Error("Invalid import trading nature");
  if (entry.tradingNature === "simulated" && (typeof entry.simulationRunId !== "string" || !entry.simulationRunId)) throw new Error("Invalid simulation import history");

  for (const field of [
    "tradeCount", "instrumentCount", "excludedInstrumentCount", "excludedRecordCount",
    "duplicateTradeCount", "unresolvedInstrumentCount", "captureCount", "conflictTradeCount",
  ]) {
    const count = entry[field];
    if (count !== undefined && (typeof count !== "number" || !Number.isFinite(count) || count < 0)) {
      throw new Error("Invalid import history");
    }
  }
  validateTradeScope(entry.tradeNature ?? (entry.tradingNature === "simulated" ? "simulation" : entry.tradingNature), entry.simulationRunId, "import history");
}

function isStoredMarketDataErrorDetail(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const error = value as { code?: unknown; message?: unknown };
  return typeof error.code === "string" &&
    error.code.length > 0 &&
    typeof error.message === "string" &&
    error.message.length > 0;
}

function validateJobInterval(value: unknown): void {
  const interval = asRecord(value, "market data job");
  if (
    interval.interval !== "15m" &&
    interval.interval !== "1h" &&
    interval.interval !== "1D"
  ) {
    throw new Error("Invalid market data job");
  }
  if (typeof interval.status !== "string" || !MARKET_DATA_STATUSES.has(interval.status)) {
    throw new Error("Invalid market data job");
  }
  assertOptionalStringFields(
    interval,
    ["message", "coverageStart", "coverageEnd"],
    "market data job",
  );
  if (interval.error !== undefined && !isStoredMarketDataErrorDetail(interval.error)) {
    throw new Error("Invalid market data job");
  }
}

function validateJob(value: unknown): asserts value is MarketDataJob {
  const job = asRecord(value, "market data job");
  assertStringFields(
    job,
    ["instrumentId", "symbol", "market", "requestedAt", "status"],
    "market data job",
  );
  if (!MARKET_DATA_STATUSES.has(job.status as string) || !Array.isArray(job.intervals)) {
    throw new Error("Invalid market data job");
  }
  if (job.error !== undefined && !isStoredMarketDataErrorDetail(job.error)) {
    throw new Error("Invalid market data job");
  }
  job.intervals.forEach(validateJobInterval);
}

function validateDailyCandle(value: unknown): asserts value is DailyCandleRecord {
  assertStringFields(
    asRecord(value, "daily candle"),
    [
      "instrumentId", "tradingDate", "open", "high", "low", "close", "volume",
      "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt",
    ],
    "daily candle",
  );
}

function validateMarketCandle(value: unknown): asserts value is MarketCandleRecord {
  assertStringFields(
    asRecord(value, "market candle"),
    [
      "instrumentId", "interval", "timestamp", "open", "high", "low", "close",
      "volume", "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt",
    ],
    "market candle",
  );
}

function validateCoverage(value: unknown): asserts value is CoverageRecord {
  const coverage = asRecord(value, "coverage");
  if (typeof coverage.instrumentId !== "string" || coverage.adjustmentMode !== "raw") {
    throw new Error("Invalid coverage");
  }
  assertOptionalStringFields(coverage, ["startDate", "endDate"], "coverage");
  if (coverage.segments !== undefined) {
    if (!Array.isArray(coverage.segments)) throw new Error("Invalid coverage");
    for (const segment of coverage.segments) {
      const item = asRecord(segment, "coverage segment");
      if (
        typeof item.startDate !== "string"
        || typeof item.endDate !== "string"
        || typeof item.status !== "string"
        || !COVERAGE_STATUSES.has(item.status)
        || !Array.isArray(item.missingTradingDates)
        || item.missingTradingDates.some((date) => typeof date !== "string")
      ) throw new Error("Invalid coverage");
      assertOptionalStringFields(item, ["actualEndDate", "provider", "fetchedAt", "reason"], "coverage segment");
    }
    assertJsonSafe(coverage.segments, "coverage");
  }
}

function normalizeIntervalCoverage(value: IntervalCoverageRecord): NormalizedIntervalCoverageRecord {
  return { ...value, adjustmentMode: value.adjustmentMode ?? "raw" };
}

function intervalCoverageKey(value: IntervalCoverageSegment) {
  return JSON.stringify({
    interval: value.interval,
    requestedStart: value.requestedStart,
    requestedEnd: value.requestedEnd,
    actualStart: value.actualStart,
    actualEnd: value.actualEnd,
    status: value.status,
    provider: value.provider,
    fetchedAt: value.fetchedAt,
    reason: value.reason,
  });
}

function validateIntervalCoverage(value: unknown): asserts value is IntervalCoverageRecord {
  const coverage = asRecord(value, "interval coverage");
  if (
    typeof coverage.instrumentId !== "string"
    || !["15m", "1h", "1D"].includes(coverage.interval as string)
    || typeof coverage.requestedStart !== "string"
    || typeof coverage.requestedEnd !== "string"
    || typeof coverage.status !== "string"
    || !COVERAGE_STATUSES.has(coverage.status)
    || (coverage.adjustmentMode !== undefined && coverage.adjustmentMode !== "raw")
  ) {
    throw new Error("Invalid interval coverage");
  }
  assertOptionalStringFields(
    coverage,
    ["actualStart", "actualEnd", "provider", "fetchedAt", "reason"],
    "interval coverage",
  );
}

function validateProviderSymbol(value: unknown): asserts value is ProviderSymbolRecord {
  const providerSymbol = asRecord(value, "provider symbol");
  assertStringFields(
    providerSymbol,
    ["instrumentId", "provider", "providerSymbol"],
    "provider symbol",
  );
  if (
    providerSymbol.metadata !== undefined
    && (!providerSymbol.metadata
      || typeof providerSymbol.metadata !== "object"
      || Array.isArray(providerSymbol.metadata))
  ) {
    throw new Error("Invalid provider symbol");
  }
  if (providerSymbol.metadata !== undefined) {
    assertJsonSafe(providerSymbol.metadata, "provider metadata");
  }
}

function validateJsonCollection(
  value: unknown,
  field: string,
  validate: (item: unknown) => void,
): void {
  if (!Array.isArray(value)) throw new Error(`Invalid ${field}`);
  value.forEach(validate);
  assertJsonSafe(value, field);
}

function validateBrowserState(payload: BrowserStatePayload): void {
  if (
    !payload
    || payload.version !== 1
    || typeof payload.sourceClientId !== "string"
    || !payload.sourceClientId
    || typeof payload.sourceFingerprint !== "string"
    || !payload.sourceFingerprint
  ) {
    throw new Error("Invalid browser state");
  }

  asRecord(payload.settings, "settings");
  assertJsonSafe(payload.settings, "settings");
  validateJsonCollection(payload.instruments, "instruments", validateInstrument);
  validateJsonCollection(payload.executions, "executions", validateExecution);
  validateJsonCollection(payload.importHistory, "import history", validateImportHistory);
  validateJsonCollection(payload.reviews, "reviews", validateReview);
  validateJsonCollection(payload.reviewStates, "review states", validateReviewState);
  validateJsonCollection(payload.tagSuggestions, "tag suggestions", validateTagSuggestion);
  validateJsonCollection(payload.marketDataJobs, "market data jobs", validateJob);
  validateJsonCollection(payload.dailyCandles, "daily candles", validateDailyCandle);
  validateJsonCollection(payload.marketCandles, "market candles", validateMarketCandle);
  validateJsonCollection(payload.coverage, "coverage", validateCoverage);
  validateJsonCollection(payload.intervalCoverage, "interval coverage", validateIntervalCoverage);
  validateJsonCollection(payload.providerSymbols, "provider symbols", validateProviderSymbol);
}

function classifyMigrationRecord(
  counts: MigrationCounts,
  existing: unknown,
  incoming: unknown,
): void {
  if (existing === undefined) counts.inserted += 1;
  else if (sameJson(existing, incoming)) counts.duplicate += 1;
  else counts.conflict += 1;
}

function addExecutionCounts(counts: MigrationCounts, execution: ExecutionMergeReport): void {
  counts.inserted += execution.inserted;
  counts.duplicate += execution.duplicate;
  counts.conflict += execution.conflict;
}

function migrationReport(row: Row): MigrationReport {
  const counts = parseJson<MigrationReport>(row.counts_json, "migration counts");
  return { ...counts, sourceFingerprint: asString(row.source_fingerprint, "migration fingerprint"), validationDigest: typeof row.validation_digest === "string" ? row.validation_digest : "" };
}

function mapInstrumentRow(row: Row): StoredInstrument {
  const metadata = row.metadata_json
    ? parseJson<StoredInstrument["metadata"]>(row.metadata_json, "instrument metadata")
    : undefined;
  const localizedName = row.localized_name_json
    ? parseJson<StoredInstrument["localizedName"]>(row.localized_name_json, "localized instrument name")
    : metadata?.localizedName;
  return {
    id: asString(row.id, "instrument id"),
    symbol: asString(row.symbol, "symbol"),
    name: asString(row.name, "name"),
    market: asString(row.market, "market"),
    currency: asString(row.currency, "currency"),
    ...(localizedName ? { localizedName } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

function mapExecutionInstrument(row: Row): TradeExecution["instrument"] {
  const { metadata: _metadata, ...instrument } = mapInstrumentRow(row);
  return instrument;
}

function mapExecutionRow(row: Row): TradeExecution {
  return readExecutionRow(row);
}

function readExecutionRow(row: Row, evidenceById?: Map<string, StoredExecutionEvidence>): TradeExecution {
  const evidence = row.evidence_json
    ? parseJson<StoredExecutionEvidence & { source: TradeExecution["source"]; accountLabel: string }>(
      row.evidence_json,
      "execution evidence",
    )
    : undefined;
  if (evidenceById && evidence !== undefined) {
    asRecord(evidence, "execution evidence");
    if (evidence.accountCorrection !== undefined &&
        validateAccountCorrection(evidence.accountCorrection).canonicalAccountId !== row.account) {
      throw new Error("Invalid stored account correction");
    }
    evidenceById.set(asString(row.id, "execution id"), evidence);
  }
  const source: TradeExecution["source"] = evidence?.source ?? {
    platform: "unknown",
    row: 0,
  };
  if (typeof row.trade_nature === "string" && source.tradeNature === undefined) {
    source.tradeNature = row.trade_nature as TradeExecution["source"]["tradeNature"];
  }
  if (typeof row.simulation_run_id === "string" && source.simulationRunId === undefined) {
    source.simulationRunId = row.simulation_run_id;
  }
  const instrument = mapExecutionInstrument({
    id: row.instrument_id,
    symbol: row.symbol,
    name: row.name,
    market: row.market,
    currency: row.currency,
    metadata_json: row.metadata_json,
    localized_name_json: row.localized_name_json,
  });
  return {
    id: asString(row.id, "execution id"),
    source,
    accountId: String(row.account ?? ""),
    accountLabel: evidence?.accountLabel ?? "",
    instrument,
    side: asString(row.side, "side") as TradeExecution["side"],
    executedAt: asString(row.executed_at, "executed at"),
    quantity: asString(row.quantity, "quantity"),
    price: asString(row.price, "price"),
    fee: typeof row.fee === "string" ? row.fee : "",
  };
}

function withoutLocalizedInstrumentName(execution: TradeExecution): TradeExecution {
  const { localizedName: _localizedName, ...instrument } = execution.instrument;
  return { ...execution, instrument };
}

function revisionComparableRequest(input: TradeRevisionRequest): TradeRevisionRequest {
  return {
    ...input,
    changes: input.changes.map((change) => ({
      before: change.before
        ? withoutLocalizedInstrumentName(change.before)
        : null,
      after: change.after
        ? withoutLocalizedInstrumentName(change.after)
        : null,
    })),
    ...(input.expectedScope
      ? {
          expectedScope: input.expectedScope.map(withoutLocalizedInstrumentName),
        }
      : {}),
  };
}

function executionForRevisionWrite(
  execution: TradeExecution,
  current: TradeExecution | undefined,
): TradeExecution {
  const { localizedName: _snapshotLocalizedName, ...instrument } = execution.instrument;
  const currentLocalizedName = current?.instrument.localizedName;
  return {
    ...execution,
    instrument: {
      ...instrument,
      ...(currentLocalizedName
        ? { localizedName: currentLocalizedName }
        : {}),
    },
  };
}

function mapReviewStateRow(row: Row): EpisodeReviewState {
  const cursor = parseJson<Omit<EpisodeReviewState, "version" | "episodeId" | "drawings">>(
    row.cursor_json,
    "review cursor",
  );
  return {
    version: 2,
    episodeId: asString(row.episode_id, "episode id"),
    ...cursor,
    drawings: parseJson<EpisodeReviewState["drawings"]>(row.drawings_json, "review drawings"),
  };
}

function mapDailyCandleRow(row: Row): DailyCandleRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    tradingDate: asString(row.date, "date"),
    open: asString(row.open, "open"),
    high: asString(row.high, "high"),
    low: asString(row.low, "low"),
    close: asString(row.close, "close"),
    volume: typeof row.volume === "string" ? row.volume : "",
    currency: asString(row.currency, "currency"),
    provider: asString(row.provider, "provider") as DailyCandleRecord["provider"],
    providerSymbol: asString(row.provider_symbol, "provider symbol"),
    adjustmentMode: asString(row.adjustment_mode, "adjustment mode") as "raw",
    fetchedAt: asString(row.fetched_at, "fetched at"),
  };
}

function mapMarketCandleRow(row: Row): MarketCandleRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    interval: asString(row.interval, "interval") as MarketCandleRecord["interval"],
    timestamp: asString(row.timestamp, "timestamp"),
    ...(typeof row.knowledge_at === "string" ? { knowledgeAt: row.knowledge_at } : {}),
    open: asString(row.open, "open"),
    high: asString(row.high, "high"),
    low: asString(row.low, "low"),
    close: asString(row.close, "close"),
    volume: typeof row.volume === "string" ? row.volume : "",
    currency: asString(row.currency, "currency"),
    provider: asString(row.provider, "provider") as MarketCandleRecord["provider"],
    providerSymbol: asString(row.provider_symbol, "provider symbol"),
    adjustmentMode: asString(row.adjustment_mode, "adjustment mode") as "raw",
    fetchedAt: asString(row.fetched_at, "fetched at"),
  };
}

function mapCoverageRow(row: Row): CoverageRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    adjustmentMode: asString(row.adjustment_mode, "adjustment mode") as "raw",
    ...(typeof row.start_date === "string" ? { startDate: row.start_date } : {}),
    ...(typeof row.end_date === "string" ? { endDate: row.end_date } : {}),
    ...(typeof row.details_json === "string" ? { segments: parseJson<CoverageSegment[]>(row.details_json, "coverage") } : {}),
  };
}

function mapIntervalCoverageRow(row: Row): NormalizedIntervalCoverageRecord[] {
  const instrumentId = asString(row.instrument_id, "instrument id");
  const adjustmentMode = asString(row.adjustment_mode, "adjustment mode") as "raw";
  const parsed = parseJson<unknown>(row.details_json, "interval coverage");
  const segments = Array.isArray(parsed) ? parsed : [parsed];
  return segments.map((segment) => ({
    ...segment as IntervalCoverageSegment,
    instrumentId,
    adjustmentMode,
  }));
}

function mapProviderSymbolRow(row: Row): ProviderSymbolRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    provider: asString(row.provider, "provider"),
    providerSymbol: asString(row.provider_symbol, "provider symbol"),
    ...(row.metadata_json
      ? { metadata: parseJson<Record<string, unknown>>(row.metadata_json, "provider metadata") }
      : {}),
  };
}

export class InvalidLibraryScopeError extends Error {
  constructor() { super("Invalid library scope"); this.name = "InvalidLibraryScopeError"; }
}

export class SqliteStore {
  constructor(private readonly database: DatabaseSync) {}

  getStatus(): SqliteStatus {
    const counts: Record<string, number> = {};
    for (const table of ["instruments", "executions", "import_batches", "reviews", "tag_suggestions", "market_data_jobs", "daily_candles", "market_candles"]) {
      counts[table] = Number((this.database.prepare(`select count(*) as count from ${table}`).get() as Row).count);
    }
    return { schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0, migration: this.getLatestMigration(), counts };
  }

  private pageFields(bridge?: ReadonlyMap<string, string>) {
    return {
      schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0,
      migration: this.getLatestMigration(),
      instruments: this.getInstruments(),
      reviews: this.getReviews(bridge),
      reviewStates: this.getReviewStates(),
      tagSuggestions: this.getTagSuggestions(),
      marketDataJobs: this.getMarketDataJobs(),
      settings: this.getSettings(),
    };
  }

  private bootstrapFields(bridge?: ReadonlyMap<string, string>) {
    return {
      recallEvidenceTokens: new RecallEvidenceIndex(this.database).tokens(),
      ...this.pageFields(bridge),
    };
  }

  /** The directory and detail share the workspace's live quotes, FX and market
   * status. Bind only identity, reviews and saved drafts to the publication. */
  private directorySnapshot() {
    const revision = liveIndexRevision(this.database);
    const row = matchingLiveDirectory(this.database, revision);
    if (!row) return null;
    const fields = {
      instruments: this.getInstruments(),
      reviews: this.getReviews(new Map<string, string>(JSON.parse(row.bridge))),
      recallSummaries: listRecallReviewSummaries(this.database),
    };
    const liveDirectoryRevision = createHash("sha256").update(row.digest)
      .update(JSON.stringify(fields)).digest("hex");
    return { row, fields, liveDirectoryRevision };
  }

  getLiveDirectory(): LiveDirectoryBootstrap | null {
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.directorySnapshot();
      if (!snapshot) return null;
      const { row, fields, liveDirectoryRevision } = snapshot;
      const fillPage = readLiveFillPage(row.body, 1);
      if (!fillPage) return null;
      // Directory badges use status only. Never write these summaries back to
      // storage. Management and retry paths always load the full bootstrap.
      const marketDataJobs = readMarketBadges(this.database);
      return { ...fields, liveIndexRevision: row.revision, liveDirectoryRevision,
        ...readHoldingQuotes(this.database, { seal: row.digest }),
        schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0,
        migration: this.getLatestMigration(),
        reviewStates: this.getReviewStates(),
        tagSuggestions: this.getTagSuggestions(),
        marketDataJobs,
        settings: this.getSettings(),
        liveDirectory: { ...JSON.parse(row.body.slice(0, row.body.indexOf("\n"))), fillPage } };
    }).facts;
  }

  getLiveFillPage(page: number, revision: string) {
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.directorySnapshot();
      if (!snapshot || snapshot.liveDirectoryRevision !== revision) return null;
      return readLiveFillPage(snapshot.row.body, page);
    }).facts;
  }

  matchesLiveDirectoryRevision(revision: string): boolean {
    return new RecallEvidenceIndex(this.database).capture(() =>
      this.directorySnapshot()?.liveDirectoryRevision === revision
    ).facts;
  }

  getLiveDetail(instrumentId: string, revision: string): LiveDetail | null {
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.directorySnapshot();
      if (!snapshot || snapshot.liveDirectoryRevision !== revision) return null;
      const body = matchingLiveDetail(this.database, snapshot.row, instrumentId);
      return body === null ? null : JSON.parse(body) as LiveDetail;
    }).facts;
  }

  getBootstrap(): StorageBootstrap {
    return new RecallEvidenceIndex(this.database).capture(() => ({
      executions: this.getExecutions(),
      importHistory: this.getImportHistory(),
      ...this.bootstrapFields(),
    })).facts;
  }

  /** The integrity-checked fragment was serialized and validated by our own worker.
   * Skip parsing and encoding all executions on each HTTP hit. */
  getBootstrapJson(effective = false): string {
    return new RecallEvidenceIndex(this.database).capture(() => {
      let liveIndexRevisionValue: string | undefined;
      let cached;
      try {
        liveIndexRevisionValue = liveIndexRevision(this.database);
        const row = matchingLiveResult(this.database, liveIndexRevisionValue);
        if (row) cached = {
          bridge: JSON.parse(row.bridge), body: liveBody(row.body, effective),
          holdingQuoteRevision: readHoldingQuotes(this.database, { revision: row.revision })?.holdingQuoteRevision,
        };
      } catch { /* A missing/broken index never hides the authoritative source. */ }
      const version = { liveIndexRevision: liveIndexRevisionValue };
      if (!cached) return JSON.stringify({ ...this.getBootstrap(), ...version });
      const fields = this.bootstrapFields(new Map<string, string>(cached.bridge));
      return JSON.stringify({ ...fields, ...version, holdingQuoteRevision: cached.holdingQuoteRevision })
        .slice(0, -1) + "," + cached.body.slice(1);
    }).facts;
  }

  /** Complete single-account/security source history in one SQLite read snapshot. */
  getLibraryScope(scope: LibraryScope): LibraryScopeBootstrap {
    if (!scope || typeof scope.accountId !== "string" || !scope.accountId.trim() || scope.accountId !== scope.accountId.trim() || scope.accountId.length > 500 || scope.accountId === "all" || typeof scope.instrumentId !== "string" || scope.instrumentId.length > 200 || !isMonthlyEvidenceScope(scope))
      throw new InvalidLibraryScopeError();
    const ownedTransaction = !this.database.isTransaction;
    if (ownedTransaction)
      this.database.exec("BEGIN");
    try {
      const instruments = this.getInstrumentMetadata([scope.instrumentId]);
      const separator = scope.instrumentId.indexOf(":");
      const market = scope.instrumentId.slice(0, separator), symbol = scope.instrumentId.slice(separator + 1);
      const instrument = instruments[0] ?? {
        id: scope.instrumentId, market, symbol, name: instrumentDisplayName(symbol, market), currency: marketCurrency(market)
      };
      const rows = this.database.prepare("select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id=e.instrument_id where e.account=? and e.instrument_id=?").all(scope.accountId, scope.instrumentId) as Row[];
      const executions = rows.map(mapExecutionRow).sort(compareExecutions);
      // Keep complete account documents: empty months and cash/IPO reversal chains
      // are evidence too. Never narrow their headers into invented scoped imports.
      const imports = this.database.prepare(`
    select b.reconciliation_json, r.request_json as revision_request_json
    from import_batches b left join trade_revisions r on r.id=b.id
    where b.id in (select import_batch_id from executions where account=? and instrument_id=?)
     or b.source_fingerprint in (select json_extract(evidence_json,'$.source.fileFingerprint') from executions where account=? and instrument_id=?)
     or json_extract(b.reconciliation_json,'$.monthly.accountId')=?
     or exists(select 1 from json_each(b.reconciliation_json,'$.monthly.positions') p where json_extract(p.value,'$.accountId')=?)
     or exists(select 1 from json_each(b.reconciliation_json,'$.monthly.events') e where json_extract(e.value,'$.accountId')=?)
     or exists(select 1 from json_each(b.reconciliation_json,'$.monthly.zeroStockEvidence') z where json_extract(z.value,'$.accountId')=?)
     or json_extract(r.request_json,'$.accountId')=?
    order by b.imported_at desc,b.id
   `).all(scope.accountId, scope.instrumentId, scope.accountId, scope.instrumentId, ...Array(5).fill(scope.accountId)) as Row[];
      const importHistory = imports.map(row => projectImportHistoryMonthly(parseJson<ImportHistoryEntry>(row.reconciliation_json, "import history"), row.revision_request_json));
      const matching = (v: {
        accountId: string;
        symbol?: string;
        market?: string;
      }) => v.accountId === scope.accountId && v.symbol !== undefined && v.market !== undefined && canonicalInstrumentId(v.symbol, v.market) === scope.instrumentId;
      if (!executions.length && !importHistory.some(h => h.monthly && ([...h.monthly.positions, ...h.monthly.events].some(matching) || h.monthly.evidenceScope?.accountId === scope.accountId && h.monthly.evidenceScope.instrumentId === scope.instrumentId)))
        throw new InvalidLibraryScopeError();
      if (!instruments.length)
        instruments.push(instrument);
      // Monthly inventory/IPO evidence can change an opening episode identity.
      // Read both current effective IDs and original IDs, preserving existing
      // drafts and legacy reviews without broadening into other securities.
      const episodes = buildTradeEpisodes(executions);
      const globalEvidence = buildRecallEvidenceEpisodes({
        executions: this.getExecutions().filter(e => e.source.platform !== "demo"),
        importHistory: this.getImportHistory(),
      });
      const effectiveExecutions = globalEvidence.effectiveExecutions.filter(e => e.accountId === scope.accountId && e.instrument.id === scope.instrumentId);
      const evidenceEpisodes = globalEvidence.episodes.filter(e => e.accountId === scope.accountId && e.instrument.id === scope.instrumentId);
      const scopedEpisodeIds = [...new Set([...episodes.map(e => e.id), ...evidenceEpisodes.map(e => e.id)])];
      const episodeIds = JSON.stringify(scopedEpisodeIds);
      const legacy = this.getLegacyReviews(scopedEpisodeIds);
      const recallRows = this.database.prepare("select episode_id,draft_json,updated_at from recall_documents where episode_id in (select value from json_each(?)) order by updated_at desc,episode_id").all(episodeIds) as Row[];
      const completions = this.getFormalRecallCompletions(scopedEpisodeIds);
      const reviews = bridgeRecallCompletions(legacy, completions, new Map([...episodes, ...evidenceEpisodes].map(e => [e.id, e.instrument.id])));
      const reviewStates = (this.database.prepare("select episode_id,cursor_json,drawings_json from reviews where episode_id in (select value from json_each(?)) and cursor_json is not null order by episode_id").all(episodeIds) as Row[]).map(mapReviewStateRow);
      const tagSuggestions = (this.database.prepare("select evidence_json from tag_suggestions where episode_id in (select value from json_each(?)) order by id").all(episodeIds) as Row[]).map(row => parseJson<TagSuggestionRecord>(row.evidence_json, "tag suggestion"));
      const marketDataJobs = (this.database.prepare("select progress_json from market_data_jobs where instrument_id=? order by id").all(scope.instrumentId) as Row[]).map(row => parseJson<MarketDataJob>(row.progress_json, "market data job"));
      const recallSummaries = recallRows.map(row => {
        const document = parseJson<RecallDocument>(row.draft_json, "draft recall document");
        validateRecallDocument(document);
        if (typeof row.updated_at === 'string')
          document.updatedAt = row.updated_at;
        return summarizeRecallDocument(document);
      });
      // Only compact identity/source columns cross this directory boundary;
      // verified IPO contracts alone trigger a bounded row-evidence lookup.
      const accountDirectory = readLibraryAccountDirectory(this.database);
      if (!accountDirectory.some(entry => entry.id === scope.accountId))
        accountDirectory.push({ id: scope.accountId, label: scope.accountId, natures: ['unknown'] });
      accountDirectory.sort((a, b) => a.id.localeCompare(b.id));
      const accountAliases = (this.database.prepare(`select a.operation_id,a.alias_kind,a.old_id,a.new_id from tradingview_account_migration_aliases a join tradingview_account_migration_operations o on o.operation_id=a.operation_id where a.alias_kind='account' and o.operation_kind='commit' and o.status='committed' order by a.operation_id,a.old_id`).all() as Row[]).map(row => ({
        operationId: String(row.operation_id), kind: 'account' as const, oldId: String(row.old_id), newId: String(row.new_id)
      }));
      const bootstrap: StorageBootstrap = {
        schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0, migration: this.getLatestMigration(), executions, importHistory, instruments, reviews, reviewStates, tagSuggestions, marketDataJobs, settings: this.getSettings(), recallEvidenceTokens: [new RecallEvidenceIndex(this.database).token({ account: scope.accountId, instrument: scope.instrumentId })]
      };
      const payload = {
        scope: {
          accountId: scope.accountId, instrumentId: scope.instrumentId
        }, bootstrap, effectiveExecutions, evidenceEpisodes, accountDirectory, accountAliases, recallSummaries
      };
      const result = {
        ...payload, revision: createHash('sha256').update(canonicalRecord(payload)).digest('hex')
      };
      if (ownedTransaction)
        this.database.exec("COMMIT");
      return result;
    }
    catch (error) {
      if (ownedTransaction && this.database.isTransaction)
        this.database.exec("ROLLBACK");
      throw error;
    }
  }
  getInstruments(): StoredInstrument[] {
    const rows = this.database
      .prepare("select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments order by id")
      .all() as Row[];
    return rows.map(mapInstrumentRow);
  }

  getInstrumentMetadata(instrumentIds: readonly string[]): StoredInstrument[] {
    const uniqueIds = [...new Set(instrumentIds)];
    if (uniqueIds.length === 0) return [];
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.database
      .prepare(`select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments where id in (${placeholders}) order by id`)
      .all(...uniqueIds) as Row[];
    return rows.map(mapInstrumentRow);
  }

  putInstrumentMetadata(record: ResolvedInstrument): void {
    const normalized = validateResolvedInstrument(record, {
      market: record.market,
      symbol: record.symbol,
    });
    const instrumentId = canonicalInstrumentId(normalized.symbol, normalized.market);
    withSqliteTransaction(this.database, () => {
      this.putInstrument({
        id: instrumentId,
        market: normalized.market,
        symbol: normalized.symbol,
        name: normalized.name,
        currency: marketCurrency(normalized.market),
        metadata: normalized,
      }, "metadata");
    });
  }

  getRecallEvidenceFacts() {
    if (this.database.isTransaction) throw new Error("Evidence facts require an independent read transaction");
    return new RecallEvidenceIndex(this.database).capture(() => ({ executions: this.getExecutions().filter(e => e.source.platform !== "demo"), importHistory: this.getImportHistory() }));
  }

  /** The instrument projection used by execution reads, once per traded instrument. */
  getExecutionInstruments(): TradeExecution["instrument"][] {
    const rows = this.database.prepare(`
      select id, symbol, name, market, currency, metadata_json, localized_name_json
      from instruments where id in (select instrument_id from executions) order by id
    `).all() as Row[];
    return rows.map(mapExecutionInstrument);
  }

  getExecutions(): TradeExecution[] {
    return this.readExecutions();
  }

  private readExecutions(evidenceById?: Map<string, StoredExecutionEvidence>): TradeExecution[] {
    const rows = this.database.prepare("select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id").all() as Row[];
    return sortExecutions(rows.map(row => readExecutionRow(row, evidenceById)));
  }

  getImportHistory(): ImportHistoryEntry[] {
    return (this.database.prepare(`
      select b.reconciliation_json, r.request_json as revision_request_json
      from import_batches b
      left join trade_revisions r on r.id = b.id
      order by b.imported_at desc, b.id
    `).all() as Row[]).map((row) =>
      projectImportHistoryMonthly(
        parseJson<ImportHistoryEntry>(row.reconciliation_json, "import history"),
        row.revision_request_json,
      ),
    );
  }

  private getLegacyReviews(episodeIds?: readonly string[]): EpisodeReviewRecord[] {
    return (this.database.prepare(`select review_json from reviews where review_json is not null ${episodeIds ? "and episode_id in (select value from json_each(?))" : ""} order by episode_id`).all(...(episodeIds ? [JSON.stringify(episodeIds)] : [])) as Row[])
      .map((row) => parseJson<EpisodeReviewRecord>(row.review_json, "review"));
  }

  private getLegacyReview(episodeId: string): EpisodeReviewRecord | undefined {
    const row = this.database.prepare("select review_json from reviews where episode_id = ?").get(episodeId) as Row | undefined;
    return row?.review_json ? parseJson<EpisodeReviewRecord>(row.review_json, "review") : undefined;
  }

  private getFormalRecallCompletions(episodeIds?: readonly string[]): RecallCompletionProjection[] {
    const rows = this.database
      .prepare(`select episode_id, finalized_json from recall_documents where finalized_json is not null ${episodeIds ? "and episode_id in (select value from json_each(?))" : ""} order by episode_id`)
      .all(...(episodeIds ? [JSON.stringify(episodeIds)] : [])) as Row[];
    return rows.flatMap((row) => {
      const finalized = parseJson<Record<string, unknown>>(row.finalized_json, "finalized recall document");
      if (finalized.status !== "completed" || typeof finalized.completedAt !== "string") return [];
      return [{
        episodeId: asString(row.episode_id, "recall episode id"),
        updatedAt:
          typeof finalized.updatedAt === "string"
            ? finalized.updatedAt
            : finalized.completedAt,
      }];
    });
  }

  getReviews(bridge?: ReadonlyMap<string, string>): EpisodeReviewRecord[] {
    const legacy = this.getLegacyReviews();
    const completions = this.getFormalRecallCompletions();
    if (completions.length === 0) return legacy;
    const instrumentIdsByEpisode = bridge ?? new Map(
      buildTradeEpisodes(this.getExecutions()).map((episode) => [episode.id, episode.instrument.id] as const),
    );
    return bridgeRecallCompletions(legacy, completions, instrumentIdsByEpisode);
  }

  getReview(episodeId: string): EpisodeReviewRecord | undefined {
    return this.getReviews().find((record) => record.episodeId === episodeId);
  }
  getReviewStates(): EpisodeReviewState[] {
    const rows = this.database
      .prepare("select episode_id, cursor_json, drawings_json from reviews where cursor_json is not null order by episode_id")
      .all() as Row[];
    return rows.map(mapReviewStateRow);
  }
  getTagSuggestions(): TagSuggestionRecord[] { return (this.database.prepare("select evidence_json from tag_suggestions order by id").all() as Row[]).map((row) => parseJson<TagSuggestionRecord>(row.evidence_json, "tag suggestion")); }
  getMarketDataJobs(): MarketDataJob[] { return (this.database.prepare("select progress_json from market_data_jobs order by id").all() as Row[]).map((row) => parseJson<MarketDataJob>(row.progress_json, "market data job")); }
  getSettings(): Record<string, unknown> { return Object.fromEntries((this.database.prepare("select key, value_json from app_settings order by key").all() as Row[]).map((row) => [asString(row.key, "setting key"), parseJson(row.value_json, "setting value")])); }
  getReviewSummary(
    scopeId: string,
    rangeId: string,
  ): ReviewSummaryNote | undefined {
    const key = reviewSummarySettingKey(scopeId, rangeId);
    const row = this.database
      .prepare("select value_json from app_settings where key = ?")
      .get(key) as Row | undefined;
    if (!row) return undefined;
    const value = parseJson<unknown>(row.value_json, "review summary");
    if (!isReviewSummaryNote(value)) throw new Error("Invalid review summary");
    return value;
  }
  getDailyCandles(instrumentId?: string, start?: string, end?: string): DailyCandleRecord[] {
    const clauses = [instrumentId ? "instrument_id = ?" : "", start ? "date >= ?" : "", end ? "date <= ?" : ""].filter(Boolean);
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = this.database
      .prepare(`select * from daily_candles ${where} order by instrument_id, date`)
      .all(...[instrumentId, start, end].filter((value): value is string => Boolean(value))) as Row[];
    return rows.map(mapDailyCandleRow);
  }

  getMarketCandles(
    instrumentId?: string,
    interval?: MarketCandleRecord["interval"],
    start?: string,
    end?: string,
  ): MarketCandleRecord[] {
    const clauses = [
      instrumentId ? "instrument_id = ?" : "",
      interval ? "interval = ?" : "",
      start ? "timestamp >= ?" : "",
      end ? "timestamp <= ?" : "",
    ].filter(Boolean);
    const values = [instrumentId, interval, start, end].filter((value): value is string => Boolean(value));
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = this.database
      .prepare(`select * from market_candles ${where} order by instrument_id, interval, timestamp`)
      .all(...values) as Row[];
    return rows.map(mapMarketCandleRow);
  }

  getCoverage(): CoverageRecord[] {
    const rows = this.database
      .prepare("select instrument_id, adjustment_mode, start_date, end_date, details_json from coverage order by instrument_id")
      .all() as Row[];
    return rows.map(mapCoverageRow);
  }

  getCoverageSegments(instrumentId: string): CoverageSegment[] {
    const row = this.database.prepare("select details_json, start_date, end_date from coverage where instrument_id = ? and adjustment_mode = 'raw'").get(instrumentId) as Row | undefined;
    if (!row) return [];
    if (row.details_json) return parseJson<CoverageSegment[]>(row.details_json, "coverage");
    return typeof row.start_date === "string" && typeof row.end_date === "string" ? [{ startDate: row.start_date, endDate: row.end_date, status: "complete", missingTradingDates: [] }] : [];
  }

  getCandles(instrumentId: string, interval: NativeMarketInterval, start: string, end: string): MarketCandleRecord[] {
    const generic = this.getMarketCandles(instrumentId, interval, start, end);
    if (interval !== "1D") return generic;
    const byTimestamp = new Map(generic.map((candle) => [candle.timestamp, candle]));
    for (const candle of this.getDailyCandles(instrumentId, start.slice(0, 10), end.slice(0, 10))) {
      const timestamp = `${candle.tradingDate}T00:00:00.000Z`;
      if (timestamp >= start && timestamp <= end && !byTimestamp.has(timestamp)) byTimestamp.set(timestamp, { ...candle, interval: "1D", timestamp });
    }
    return [...byTimestamp.values()].sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  }

  getIntervalCoverage(instrumentId?: string, interval?: MarketCandleRecord["interval"]): NormalizedIntervalCoverageRecord[] {
    const clauses = [instrumentId !== undefined ? "instrument_id = ?" : "", interval !== undefined ? "interval = ?" : ""].filter(Boolean);
    const values = [instrumentId, interval].filter((value): value is string => value !== undefined);
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = this.database
      .prepare(`select * from interval_coverage ${where} order by instrument_id, interval`)
      .all(...values) as Row[];
    return rows.flatMap(mapIntervalCoverageRow);
  }

  getProviderSymbols(): ProviderSymbolRecord[] {
    const rows = this.database
      .prepare("select * from provider_symbols order by instrument_id, provider")
      .all() as Row[];
    return rows.map(mapProviderSymbolRow);
  }

  getProviderSymbol(instrumentId: string, provider: string): string | undefined {
    const row = this.database.prepare(
      "select provider_symbol from provider_symbols where instrument_id = ? and provider = ?",
    ).get(instrumentId, provider) as Row | undefined;
    return typeof row?.provider_symbol === "string" ? row.provider_symbol : undefined;
  }

  mergeExecutions(incoming: readonly TradeExecution[]): ExecutionMergeReport {
    return withSqliteTransaction(this.database, () => this.mergeExecutionsInTransaction(incoming));
  }

  mergeTradeData(input: MergeTradeDataInput): ExecutionMergeReport {
    if (!input || !Array.isArray(input.executions)
      || (input.instruments !== undefined && !Array.isArray(input.instruments))
      || (input.importHistory !== undefined && !Array.isArray(input.importHistory))) {
      throw new Error("Invalid trade merge");
    }
    input.instruments?.forEach(validateInstrument);
    input.importHistory?.forEach(validateImportHistory);
    if (input.replaceExecutionIds !== undefined && (!Array.isArray(input.replaceExecutionIds) || input.replaceExecutionIds.some((id) => typeof id !== "string" || !id))) throw new Error("Invalid execution replacements");
    if (input.expectedReplacements !== undefined && !Array.isArray(input.expectedReplacements)) throw new Error("Invalid replacement snapshot");
    input.expectedReplacements?.forEach(validateExecution);
    return withSqliteTransaction(this.database, () => {
      const result = this.mergeExecutionsInTransaction(input.executions, input);
      for (const entry of input.importHistory ?? []) this.putImportHistory(entry);
      return result;
    });
  }

  getTradeRevisions(instrumentId: string): TradeRevision[] {
    return (this.database.prepare("select revision_json from trade_revisions where instrument_id = ? order by recorded_at desc, rowid desc").all(instrumentId) as Row[]).map((row) => parseJson<TradeRevision>(row.revision_json, "trade revision"));
  }

  reviseTrades(value: unknown): TradeRevisionResult {
    return this.reviseTradesWith(value, (revision) => ({ executions: this.getExecutions(), revision }));
  }

  reviseTradesDelta(value: unknown): TradeRevisionDeltaResult {
    return this.reviseTradesWith(value, (revision, ids) => {
      const select = "select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id";
      const rows = this.database.prepare(`${select} where e.id in (select value from json_each(?))`).all(JSON.stringify([...ids])) as Row[];
      const upserts = sortExecutions(rows.map(mapExecutionRow));
      const found = new Set(upserts.map((execution) => execution.id));
      return { revision, upserts, removedIds: [...ids].filter((id) => !found.has(id)) };
    });
  }

  private reviseTradesWith<T>(value: unknown, build: (revision: TradeRevision, ids: Set<string>) => T): T {
    const input = value as TradeRevisionRequest;
    if (!input || typeof input !== "object" || typeof input.id !== "string" || !input.id || input.id.length > 200 || typeof input.instrumentId !== "string" || !input.instrumentId || typeof input.accountId !== "string" || !input.accountId || typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 2000 || !Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > 500) throw new Error("Invalid trade revision");
    json(input, "trade revision");
    if (input.importHistory) {
      validateImportHistory(input.importHistory);
      if (input.importHistory.instrumentCount !== 1 || !input.expectedScope) throw new Error("Invalid supplement batch");
    }
    const ids = new Set<string>();
    for (const change of input.changes) {
      if (!change || typeof change !== "object" || !("before" in change) || !("after" in change) || (!change.before && !change.after)) throw new Error("Invalid trade change");
      for (const record of [change.before, change.after]) {
        if (record === null) continue;
        validateExecution(record);
        if (record.instrument.id !== input.instrumentId || record.accountId !== input.accountId) throw new Error("Invalid trade scope");
      }
      if (change.after) {
        try {
          Temporal.Instant.from(change.after.executedAt);
          for (const field of ["quantity", "price", "fee"] as const) {
            const value = new Decimal(change.after[field]);
            if (!value.isFinite() || (field === "fee" ? value.lt(0) : value.lte(0))) throw new Error();
          }
        } catch { throw new Error("Invalid trade values"); }
      }
      const id = (change.before ?? change.after)!.id;
      if (ids.has(id) || (change.before && change.after && change.before.id !== change.after.id)) throw new Error("Invalid trade identity");
      ids.add(id);
    }
    return withSqliteTransaction(this.database, () => {
      const requestJson = canonicalRecord(revisionComparableRequest(input));
      const existing = this.database.prepare("select request_json, revision_json from trade_revisions where id = ?").get(input.id) as Row | undefined;
      if (existing) {
        if (existing.request_json !== requestJson) throw new Error("Trade revision conflict");
        return build(parseJson<TradeRevision>(existing.revision_json, "revision"), ids);
      }
      const executionSelect = "select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id = e.instrument_id";
      const targetRows = this.database.prepare(`${executionSelect} where e.id in (select value from json_each(?))`).all(JSON.stringify([...ids])) as Row[];
      const createdAt = new Map(targetRows.map(row => [String(row.id), String(row.created_at)]));
      const currentEvidence = new Map<string, StoredExecutionEvidence>();
      const current = new Map(targetRows.map(row => {
        const execution = readExecutionRow(row, currentEvidence);
        return [execution.id, execution];
      }));
      const instrument = this.getInstrumentMetadata([input.instrumentId])[0];
      if (!instrument) throw new Error("Invalid trade instrument");
      for (const change of input.changes) {
        if (change.after && (["symbol", "market", "currency"] as const).some(key => change.after!.instrument[key] !== instrument[key])) throw new Error("Invalid trade instrument");
      }
      if (input.expectedScope !== undefined) {
        if (!Array.isArray(input.expectedScope)) throw new Error("Invalid scope snapshot");
        const actual = (this.database.prepare(`${executionSelect} where e.instrument_id = ? and e.account = ?`).all(input.instrumentId, input.accountId) as Row[]).map(mapExecutionRow);
        const ordered = (records: TradeExecution[]) => records.slice().sort((a,b)=>a.id.localeCompare(b.id));
        if (canonicalRecord(ordered(actual).map(withoutLocalizedInstrumentName)) !== canonicalRecord(ordered(input.expectedScope).map(withoutLocalizedInstrumentName))) throw new Error("Trade revision conflict");
      }
      if (!this.database.prepare("select 1 from executions where instrument_id = ? and account = ? limit 1").get(input.instrumentId, input.accountId) && !this.getTradeRevisions(input.instrumentId).some((revision) => revision.accountId === input.accountId)) throw new Error("Invalid trade account");
      for (const change of input.changes) {
        const id = (change.before ?? change.after)!.id;
        const original = current.get(id);
        if (change.before ? !original || canonicalRecord(withoutLocalizedInstrumentName(original)) !== canonicalRecord(withoutLocalizedInstrumentName(change.before)) : Boolean(original)) throw new Error("Trade revision conflict");
      }
      const revision: TradeRevision = { ...input, recordedAt: new Date().toISOString() };
      for (const change of input.changes) {
        if (change.before) this.database.prepare("delete from executions where id = ?").run(change.before.id);
        if (change.after) {
          const currentExecution = change.before
            ? current.get(change.before.id)
            : undefined;
          this.writeExecution(
            executionForRevisionWrite(change.after, currentExecution),
            currentExecution ? currentEvidence.get(currentExecution.id) : undefined,
            currentExecution ? createdAt.get(currentExecution.id) : undefined,
          );
        }
      }
      if (input.importHistory) this.putImportHistory(input.importHistory);
      this.database.prepare("insert into trade_revisions(id, instrument_id, account_id, request_json, revision_json, recorded_at) values (?, ?, ?, ?, ?, ?)").run(input.id, input.instrumentId, input.accountId, requestJson, json(revision, "trade revision"), revision.recordedAt);
      return build(revision, ids);
    });
  }

  putReview(record: EpisodeReviewRecord): boolean {
    validateReview(record);
    return withSqliteTransaction(this.database, () => this.putReviewInTransaction(record));
  }

  putTagSuggestion(record: TagSuggestionRecord): void {
    validateTagSuggestion(record);
    withSqliteTransaction(this.database, () => this.putTagSuggestionInTransaction(record));
  }

  putSuggestionDecision(input: { suggestion: TagSuggestionRecord; review: EpisodeReviewRecord }): boolean {
    validateTagSuggestion(input.suggestion);
    validateReview(input.review);
    if (input.suggestion.episodeId !== input.review.episodeId || input.suggestion.instrumentId !== input.review.instrumentId) throw new Error("Invalid suggestion decision");
    return withSqliteTransaction(this.database, () => {
      if (!this.putReviewInTransaction(input.review)) return false;
      this.putTagSuggestionInTransaction(input.suggestion);
      return true;
    });
  }

  putReviewState(state: EpisodeReviewState): void {
    validateReviewState(state);
    withSqliteTransaction(this.database, () => this.putReviewStateInTransaction(state));
  }

  commitMarketData(result: MarketDataCommitInput): void {
    if (!result || typeof result.instrumentId !== "string" || !Array.isArray(result.candles) || !Array.isArray(result.coverage) || (result.providerSymbol !== undefined && (typeof result.providerSymbol.provider !== "string" || typeof result.providerSymbol.symbol !== "string"))) throw new Error("Invalid market data");
    result.candles.forEach((candle) => { validateDailyCandle(candle); if (candle.instrumentId !== result.instrumentId) throw new Error("Invalid market data"); });
    result.coverage.forEach((segment) => { if (!segment || typeof segment.startDate !== "string" || typeof segment.endDate !== "string" || !COVERAGE_STATUSES.has(segment.status) || !Array.isArray(segment.missingTradingDates) || segment.missingTradingDates.some((date) => typeof date !== "string")) throw new Error("Invalid coverage"); });
    withSqliteTransaction(this.database, () => {
      result.candles.forEach((candle) => this.putDailyCandle(candle));
      this.putCoverageSegments(result.instrumentId, result.coverage);
      if (result.providerSymbol) this.putProviderSymbol({ instrumentId: result.instrumentId, provider: result.providerSymbol.provider, providerSymbol: result.providerSymbol.symbol }, { skipConflictingAlias: true });
    });
  }

  commitIntervalMarketData(result: IntervalMarketDataCommitInput): void {
    if (!result || typeof result.instrumentId !== "string" || !["15m", "1h", "1D"].includes(result.interval) || !Array.isArray(result.candles) || !Array.isArray(result.coverage)) throw new Error("Invalid market data");
    result.candles.forEach((candle) => { validateMarketCandle(candle); if (candle.instrumentId !== result.instrumentId || candle.interval !== result.interval) throw new Error("Invalid market data"); }); result.coverage.forEach((coverage) => { if (coverage.interval !== result.interval) throw new Error("Invalid market data"); validateIntervalCoverage({ ...coverage, instrumentId: result.instrumentId }); });
    withSqliteTransaction(this.database, () => { result.candles.forEach((candle) => this.putMarketCandle(candle)); this.putIntervalCoverageSegments(result.instrumentId, result.interval, result.coverage); if (result.providerSymbol) this.putProviderSymbol({ instrumentId: result.instrumentId, provider: result.providerSymbol.provider, providerSymbol: result.providerSymbol.symbol }, { skipConflictingAlias: true }); });
  }

  putMarketData(input: { dailyCandles?: DailyCandleRecord[]; marketCandles?: MarketCandleRecord[]; coverage?: CoverageRecord[]; intervalCoverage?: IntervalCoverageRecord[]; providerSymbols?: ProviderSymbolRecord[] }): void {
    if (!input || typeof input !== "object") throw new Error("Invalid market data");
    input.dailyCandles?.forEach(validateDailyCandle);
    input.marketCandles?.forEach(validateMarketCandle);
    input.coverage?.forEach(validateCoverage);
    input.intervalCoverage?.forEach(validateIntervalCoverage);
    input.providerSymbols?.forEach(validateProviderSymbol);
    withSqliteTransaction(this.database, () => {
      for (const candle of input.dailyCandles ?? []) this.putDailyCandle(candle);
      for (const candle of input.marketCandles ?? []) this.putMarketCandle(candle);
      for (const entry of input.coverage ?? []) this.putCoverage(entry);
      for (const entry of input.intervalCoverage ?? []) this.putIntervalCoverage(entry);
      for (const entry of input.providerSymbols ?? []) this.putProviderSymbol(entry);
    });
  }

  putSettings(settings: ChartSettings | Record<string, unknown>): void {
    withSqliteTransaction(this.database, () => {
      for (const [key, value] of Object.entries(settings)) this.putSetting(key, value);
    });
  }

  putReviewSummary(record: ReviewSummaryNote): boolean {
    if (!isReviewSummaryNote(record)) throw new Error("Invalid review summary");
    const current = this.getReviewSummary(record.scopeId, record.rangeId);
    if (
      current &&
      Date.parse(current.updatedAt) > Date.parse(record.updatedAt)
    ) {
      return false;
    }
    this.putSetting(
      reviewSummarySettingKey(record.scopeId, record.rangeId),
      record,
    );
    return true;
  }

  putMarketDataJob(job: MarketDataJob): void {
    validateJob(job);
    withSqliteTransaction(this.database, () => this.putMarketDataJobRecord(job));
  }

  mergeBrowserState(payload: BrowserStatePayload): MigrationReport {
    validateBrowserState(payload);
    const existing = this.database.prepare("select * from data_migrations where source_fingerprint = ?").get(payload.sourceFingerprint) as Row | undefined;
    if (existing) {
      const prior = migrationReport(existing);
      return { ...prior, inserted: 0, duplicate: prior.inserted + prior.duplicate };
    }
    const report = withSqliteTransaction(this.database, () => {
      const counts: MigrationCounts = { inserted: 0, duplicate: 0, conflict: 0 };
      for (const instrument of payload.instruments) {
        classifyMigrationRecord(
          counts,
          this.getInstruments().find((item) => item.id === instrument.id),
          instrument,
        );
        this.putInstrument(instrument);
      }
      const execution = this.mergeExecutionsInTransaction(payload.executions);
      addExecutionCounts(counts, execution);
      for (const entry of payload.importHistory) {
        classifyMigrationRecord(
          counts,
          this.getImportHistory().find((item) => item.id === entry.id),
          entry,
        );
        this.putImportHistory(entry);
      }
      for (const review of payload.reviews) {
        const before = this.getLegacyReview(review.episodeId);
        if (before && Date.parse(before.updatedAt) > Date.parse(review.updatedAt)) {
          counts.conflict += 1;
        } else {
          classifyMigrationRecord(counts, before, review);
          this.putReviewInTransaction(review);
        }
      }
      for (const state of payload.reviewStates) {
        classifyMigrationRecord(
          counts,
          this.getReviewStates().find((item) => item.episodeId === state.episodeId),
          state,
        );
        this.putReviewStateInTransaction(state);
      }
      for (const suggestion of payload.tagSuggestions) {
        classifyMigrationRecord(
          counts,
          this.getTagSuggestions().find((item) => item.id === suggestion.id),
          suggestion,
        );
        this.putTagSuggestionInTransaction(suggestion);
      }
      for (const job of payload.marketDataJobs) {
        classifyMigrationRecord(
          counts,
          this.getMarketDataJobs().find((item) => item.instrumentId === job.instrumentId),
          job,
        );
        this.putMarketDataJobRecord(job);
      }
      for (const candle of payload.dailyCandles) {
        classifyMigrationRecord(
          counts,
          this.getDailyCandles(candle.instrumentId).find(
            (item) => item.tradingDate === candle.tradingDate
              && item.adjustmentMode === candle.adjustmentMode,
          ),
          candle,
        );
        this.putDailyCandle(candle);
      }
      for (const candle of payload.marketCandles) {
        classifyMigrationRecord(
          counts,
          this.getMarketCandles(candle.instrumentId, candle.interval).find(
            (item) => item.timestamp === candle.timestamp
              && item.adjustmentMode === candle.adjustmentMode,
          ),
          candle,
        );
        this.putMarketCandle(candle);
      }
      for (const coverage of payload.coverage) {
        classifyMigrationRecord(
          counts,
          this.getCoverage().find(
            (item) => item.instrumentId === coverage.instrumentId
              && item.adjustmentMode === coverage.adjustmentMode,
          ),
          coverage,
        );
        this.putCoverage(coverage);
      }
      for (const rawCoverage of payload.intervalCoverage) {
        const coverage = normalizeIntervalCoverage(rawCoverage);
        classifyMigrationRecord(
          counts,
          this.getIntervalCoverage().find(
            (item) => item.instrumentId === coverage.instrumentId
              && item.interval === coverage.interval
              && item.adjustmentMode === coverage.adjustmentMode,
          ),
          coverage,
        );
        this.putIntervalCoverage(coverage);
      }
      for (const providerSymbol of payload.providerSymbols) {
        classifyMigrationRecord(
          counts,
          this.getProviderSymbols().find(
            (item) => item.instrumentId === providerSymbol.instrumentId
              && item.provider === providerSymbol.provider,
          ),
          providerSymbol,
        );
        this.putProviderSymbol(providerSymbol);
      }
      for (const [key, value] of Object.entries(payload.settings)) {
        classifyMigrationRecord(counts, this.getSettings()[key], value);
        this.putSetting(key, value);
      }
      const validationDigest = createHash("sha256").update(json(payload, "browser state")).digest("hex");
      const result: MigrationReport = {
        sourceFingerprint: payload.sourceFingerprint,
        ...counts,
        failed: 0,
        validationDigest,
      };
      this.database.prepare("insert into data_migrations (source_fingerprint, source_client_id, version, status, counts_json, validation_digest, completed_at) values (?, ?, ?, 'complete', ?, ?, current_timestamp)").run(payload.sourceFingerprint, payload.sourceClientId, payload.version, json(result, "migration counts"), validationDigest);
      return result;
    });
    return report;
  }

  private getLatestMigration(): MigrationReport | null {
    const row = this.database
      .prepare("select * from data_migrations where status = 'complete' order by completed_at desc, source_fingerprint desc limit 1")
      .get() as Row | undefined;
    return row ? migrationReport(row) : null;
  }

  private hasInstrument(id: string): boolean {
    return Boolean(this.database.prepare("select 1 from instruments where id = ?").get(id));
  }

  private putInstrument(
    instrument: StoredInstrument,
    origin: "trades" | "metadata" | "execution" = "trades",
  ): void {
    validateInstrument(instrument);
    let { name, currency, metadata, localizedName } = instrument;
    if (metadata || localizedName) {
      const row = this.database
        .prepare("select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments where id = ?")
        .get(instrument.id) as Row | undefined;
      const existing = row ? mapInstrumentRow(row) : undefined;
      const previous = existing?.metadata;
      const current = storedMetadata(previous);
      const keepCurrent = current && newestByResolvedAt([current, storedMetadata(metadata)]) === current;

      // A metadata refresh must not rename the original instrument from a trade.
      if (existing && (origin === "metadata" || keepCurrent)) {
        name = existing.name;
        currency = existing.currency;
      }

      // Each layer has its own clock. Both name projections must agree on readback.
      localizedName = newestByResolvedAt([
        storedLocalizedName(existing?.localizedName),
        storedLocalizedName(previous?.localizedName),
        storedLocalizedName(localizedName),
        storedLocalizedName(metadata?.localizedName),
      ]);
      const base = keepCurrent ? previous : metadata ?? previous;
      if (base) {
        const exchange = mergeExchange(storedExchange(previous), validateExchange(metadata?.exchange));
        const priorLookup = storedLookup(previous?.localizedNameLookup);
        const nextLookup = storedLookup(metadata?.localizedNameLookup);
        let lookup = priorLookup?.source === base.source ? priorLookup : undefined;
        if (nextLookup?.source === base.source && (!lookup || Date.parse(nextLookup.checkedAt) >= Date.parse(lookup.checkedAt))) {
          lookup = nextLookup;
        }
        metadata = { ...base, exchange, localizedName, localizedNameLookup: lookup };
        if (!exchange) delete metadata.exchange;
        if (!localizedName) delete metadata.localizedName;
        if (!lookup) delete metadata.localizedNameLookup;
      }
    }
    // A bare execution may create an instrument, but must not overwrite resolved
    // data saved earlier in this import. An explicit name-only update is valid.
    const referenceOnly = origin === "execution" && !metadata && !localizedName;
    this.database.prepare(`
      insert into instruments (id, symbol, name, market, currency, metadata_json, localized_name_json, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, current_timestamp)
      on conflict(id) do update set
        symbol = excluded.symbol,
        name = excluded.name,
        market = excluded.market,
        currency = excluded.currency,
        metadata_json = coalesce(excluded.metadata_json, instruments.metadata_json),
        localized_name_json = coalesce(excluded.localized_name_json, instruments.localized_name_json),
        updated_at = excluded.updated_at
      where instruments.metadata_json is null or ? = 0
    `).run(
      instrument.id,
      instrument.symbol,
      name,
      instrument.market,
      currency,
      metadata ? json(metadata, "instrument metadata") : null,
      localizedName
        ? json(localizedName, "localized instrument name")
        : null,
      Number(referenceOnly),
    );
  }

  private ensureInstrumentId(id: string): void {
    if (!this.hasInstrument(id)) throw new Error(`Unknown instrument: ${id}`);
  }

  private mergeExecutionsInTransaction(
    incoming: readonly TradeExecution[],
    options: Omit<MergeTradeDataInput, "executions"> = {},
  ): ExecutionMergeReport {
    incoming.forEach(validateExecution);
    const evidenceById = new Map<string, StoredExecutionEvidence>();
    const original = this.readExecutions(evidenceById);
    const originalById = new Map(original.map(row => [row.id, row]));
    const explicit = new Set(options.replaceExecutionIds);
    if (options.expectedReplacements) {
      const pending = new Set(explicit);
      for (const expected of options.expectedReplacements) {
        const stored = originalById.get(expected.id);
        if (!pending.delete(expected.id) || !stored || importSnapshot(stored) !== importSnapshot(expected)) replacementConflict();
      }
      if (pending.size) replacementConflict();
    }
    // Exclude decided rows from reconciliation, but keep the originals in
    // SQLite until every retained, replaced and removed id has been checked.
    const current = original.filter(row => !explicit.has(row.id));
    const transferred = new Map<string, StoredExecutionEvidence>();
    const preserveCorrection = (id: string, candidates: readonly TradeExecution[]) => {
      const existing = originalById.get(id);
      if (!existing) replacementConflict();
      const evidence = evidenceById.get(id);
      const correction = evidence?.accountCorrection;
      if (!correction) return;
      const matches = candidates.filter(row => canCarryAccountCorrection(existing, row, correction));
      if (matches.length !== 1 || (matches[0].id !== id && originalById.has(matches[0].id)) ||
          (transferred.has(matches[0].id) && transferred.get(matches[0].id) !== evidence)) {
        throw new Error("Account correction replacement identity conflict");
      }
      transferred.set(matches[0].id, evidence);
    };
    for (const id of explicit) preserveCorrection(id, incoming);
    const incomingById = new Map<string, TradeExecution>();
    const preparedIncoming = incoming.map(row => {
      const existing = originalById.get(row.id);
      const prior = incomingById.get(row.id);
      if (prior && (explicit.has(row.id) || importSnapshot(prior) !== importSnapshot(row))) replacementConflict();
      incomingById.set(row.id, row);
      const correction = (transferred.get(row.id) ?? evidenceById.get(row.id))?.accountCorrection;
      if (!correction) return row;
      if (existing && !canCarryAccountCorrection(existing, row, correction)) {
        throw new Error(row.accountId === correction.canonicalAccountId
          ? "Account correction identity conflict" : "Account correction replacement identity conflict");
      }
      return { ...row, accountId: correction.canonicalAccountId };
    });
    const simulationContexts=new Map<string,string>();
    for(const execution of [...current,...preparedIncoming]) {
      if(execution.source.platform!=="tradingview") continue;
      const fingerprint=execution.source.fileFingerprint;
      if (!fingerprint) {
        if (execution.source.tradingNature === "simulated") throw new Error("Invalid simulation fingerprint");
        continue;
      }
      const previous=simulationContexts.get(fingerprint);
      if(previous && previous!==execution.instrument.id) throw new Error("Simulation context conflict");
      simulationContexts.set(fingerprint,execution.instrument.id);
    }
    const reconciliation = reconcileExecutions(current, preparedIncoming);
    const monthly = options.importHistory?.flatMap(entry => entry.monthly ? [entry.monthly] : []) ?? [];
    const acceptedIncoming = reconciliation.acceptedIncoming.map(row => {
      const previous = originalById.get(row.id);
      return previous ? continueExecution(previous, row, monthly.length > 0) : row;
    });
    const acceptedIds = new Set(acceptedIncoming.map(row => row.id));
    for (const id of reconciliation.automaticReplacementIds) preserveCorrection(id, acceptedIncoming);
    for (const id of transferred.keys()) {
      if (!acceptedIds.has(id)) throw new Error("Account correction replacement identity conflict");
    }
    const removals = new Set([...explicit, ...reconciliation.automaticReplacementIds]);
    for (const id of acceptedIds) removals.delete(id);
    if (removals.size) {
      const scope = (row: TradeExecution) => canonicalRecord([row.accountId, tradeNatureOf(row), executionCandidateKey(row)]);
      const replacements = new Set(acceptedIncoming.map(scope));
      for (const id of removals) {
        const existing = originalById.get(id)!;
        const withdrawn = monthly.some(document =>
          belongsToMonthlyDocument(existing, document) && document.accountId === existing.accountId);
        if (incomingById.has(id) || (!withdrawn && !replacements.has(scope(existing)))) replacementConflict();
        this.retireImportedExecution(existing, options.importHistory ?? []);
      }
    }
    for (const instrument of options.instruments ?? []) this.putInstrument(instrument);
    for (const row of acceptedIncoming) {
      const previous = originalById.get(row.id);
      if (previous && importSnapshot(previous) === importSnapshot(row)) continue;
      this.writeExecution(row, transferred.get(row.id) ?? evidenceById.get(row.id));
    }
    return {
      inserted: acceptedIncoming.filter(row => !originalById.has(row.id)).length,
      duplicate: reconciliation.duplicates.length,
      conflict: reconciliation.conflicts.length,
    };
  }

  // The new fill must not inherit the old creation time or source. Keep the
  // retired fill available to the existing, account-scoped revision reader.
  private retireImportedExecution(before: TradeExecution, history: ImportHistoryEntry[]): void {
    const original = this.database.prepare("delete from executions where id = ? returning *").get(before.id);
    if (!original) replacementConflict();
    const revision: TradeRevision = {
      id: "import-replacement:" + randomUUID(),
      instrumentId: before.instrument.id,
      accountId: before.accountId,
      reason: "导入替换，原成交已移出当前记录",
      changes: [{ before, after: null }],
      recordedAt: new Date().toISOString(),
    };
    // Raw audit fields stay private to storage, outside the public revision.
    const request = { kind: "import-replacement", batchIds: history.map(entry => entry.id), original };
    this.database.prepare(`
      insert into trade_revisions(id, instrument_id, account_id, request_json, revision_json, recorded_at)
      values (?, ?, ?, ?, ?, ?)
    `).run(revision.id, revision.instrumentId, revision.accountId, json(request, "import replacement"),
      json(revision, "trade revision"), revision.recordedAt);
  }

  private writeExecution(
    execution: TradeExecution,
    preservedEvidence?: StoredExecutionEvidence,
    preservedCreatedAt?: string,
  ): void {
    const persistedAccountId = preservedEvidence?.accountCorrection?.canonicalAccountId ?? execution.accountId;
    this.putInstrument(execution.instrument, "execution");
    const batchId = execution.source.batchId;
    if (batchId) {
      const importBatch = {
        id: batchId,
        fileName: execution.source.fileName ?? "",
        sourceLabel: execution.source.platform,
        importedAt: execution.executedAt,
        tradeCount: 0,
        instrumentCount: 0,
        excludedInstrumentCount: 0,
      };
      this.database.prepare(`
        insert into import_batches (id, imported_at, reconciliation_json)
        values (?, ?, ?)
        on conflict(id) do nothing
      `).run(batchId, execution.executedAt, json(importBatch, "import batch"));
    }

    const evidence = json(
      {
        ...(preservedEvidence ?? {}),
        source: execution.source,
        accountLabel: execution.accountLabel,
      },
      "execution evidence",
    );
    this.database.prepare(`
      insert into executions (
        id, import_batch_id, instrument_id, account, side, executed_at,
        quantity, price, fee, currency, trade_nature, simulation_run_id,
        evidence_json, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, coalesce(?, current_timestamp), current_timestamp)
      on conflict(id) do update set
        import_batch_id = excluded.import_batch_id,
        instrument_id = excluded.instrument_id,
        account = excluded.account,
        side = excluded.side,
        executed_at = excluded.executed_at,
        quantity = excluded.quantity,
        price = excluded.price,
        fee = excluded.fee,
        currency = excluded.currency,
        trade_nature = excluded.trade_nature,
        simulation_run_id = excluded.simulation_run_id,
        evidence_json = excluded.evidence_json,
        updated_at = excluded.updated_at
    `).run(
      execution.id,
      batchId ?? null,
      execution.instrument.id,
      persistedAccountId,
      execution.side,
      execution.executedAt,
      execution.quantity,
      execution.price,
      execution.fee,
      execution.instrument.currency,
      execution.source.tradeNature ?? null,
      execution.source.simulationRunId ?? null,
      evidence,
      preservedCreatedAt ?? null,
    );
  }

  private putImportHistory(entry: ImportHistoryEntry): void {
    validateImportHistory(entry);
    if (entry.monthly) {
      // A same-ID upsert replaces the previous JSON, so selection-time carry
      // alone cannot preserve a user interpretation across this write path.
      const previous = this.database.prepare(`select b.reconciliation_json, r.request_json as revision_request_json
        from import_batches b left join trade_revisions r on r.id=b.id where b.id=?`).get(entry.id) as Row | undefined;
      const monthly = previous ? projectImportHistoryMonthly(parseJson<ImportHistoryEntry>(previous.reconciliation_json, "import history"),previous.revision_request_json).monthly : undefined;
      if (monthly) entry = {...entry,monthly:{...entry.monthly,events:carryGiftAcquisitionEvidence(entry.monthly.events,monthly.events)}};
    }
    this.database.prepare(`
      insert into import_batches (
        id, source_name, source_type, imported_at, record_count,
        trade_nature, simulation_run_id, reconciliation_json
      ) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        source_name = excluded.source_name,
        source_type = excluded.source_type,
        imported_at = excluded.imported_at,
        record_count = excluded.record_count,
        trade_nature = excluded.trade_nature,
        simulation_run_id = excluded.simulation_run_id,
        reconciliation_json = excluded.reconciliation_json
    `).run(
      entry.id,
      entry.fileName,
      entry.sourceKind ?? "statement",
      entry.importedAt,
      entry.tradeCount,
      entry.tradeNature ?? null,
      entry.simulationRunId ?? null,
      json(entry, "import history"),
    );
  }

  private putReviewInTransaction(record: EpisodeReviewRecord): boolean {
    validateReview(record);
    const current = this.getLegacyReview(record.episodeId);
    if (current && Date.parse(current.updatedAt) > Date.parse(record.updatedAt)) return false;
    this.ensureInstrumentId(record.instrumentId);
    this.database.prepare(`
      insert into reviews (
        episode_id, instrument_id, plan_json, review_json, revisions_json,
        confirmed_tags_json, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?)
      on conflict(episode_id) do update set
        instrument_id = excluded.instrument_id,
        plan_json = excluded.plan_json,
        review_json = excluded.review_json,
        revisions_json = excluded.revisions_json,
        confirmed_tags_json = excluded.confirmed_tags_json,
        updated_at = excluded.updated_at
    `).run(
      record.episodeId,
      record.instrumentId,
      json(record.plan, "review plan"),
      json(record, "review"),
      json(record.planRevisions ?? [], "review revisions"),
      json(record.confirmedTagIds, "review tags"),
      record.updatedAt,
    );
    return true;
  }

  private putReviewStateInTransaction(state: EpisodeReviewState): void {
    validateReviewState(state);
    const cursor = json(
      {
        replayCursor: state.replayCursor,
        timeframe: state.timeframe,
        activePanelTab: state.activePanelTab,
      },
      "review cursor",
    );
    this.database.prepare(`
      insert into reviews (episode_id, cursor_json, drawings_json, updated_at)
      values (?, ?, ?, current_timestamp)
      on conflict(episode_id) do update set
        cursor_json = excluded.cursor_json,
        drawings_json = excluded.drawings_json,
        updated_at = excluded.updated_at
    `).run(state.episodeId, cursor, json(state.drawings, "review drawings"));
  }

  private putTagSuggestionInTransaction(record: TagSuggestionRecord): void {
    validateTagSuggestion(record);
    this.ensureInstrumentId(record.instrumentId);
    if (!this.getLegacyReview(record.episodeId)) {
      this.putReviewInTransaction(createEmptyEpisodeReviewRecord(record.episodeId, record.instrumentId, record.suggestedAt));
    }
    this.database.prepare(`
      insert into tag_suggestions (
        id, episode_id, instrument_id, tag, status, evidence_json, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        status = excluded.status,
        evidence_json = excluded.evidence_json,
        updated_at = excluded.updated_at
    `).run(
      record.id,
      record.episodeId,
      record.instrumentId,
      record.tagId,
      record.status,
      json(record, "tag suggestion"),
      record.suggestedAt,
      record.decidedAt ?? record.suggestedAt,
    );
  }

  private putMarketDataJobRecord(job: MarketDataJob): void {
    validateJob(job);
    this.ensureInstrumentId(job.instrumentId);
    const progress = json(job, "market data job");
    this.database.prepare(`
      insert into market_data_jobs (id, instrument_id, provider, status, progress_json, error_json)
      values (?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        status = excluded.status,
        progress_json = excluded.progress_json,
        error_json = excluded.error_json,
        updated_at = current_timestamp
    `).run(
      job.instrumentId,
      job.instrumentId,
      "browser",
      job.status,
      progress,
      job.error ? json(job.error, "market data job error") : null,
    );
    putMarketBadge(this.database, job.instrumentId, progress);
  }

  private putDailyCandle(candle: DailyCandleRecord): void {
    validateDailyCandle(candle);
    this.ensureInstrumentId(candle.instrumentId);
    this.database.prepare(`
      insert into daily_candles (
        instrument_id, date, adjustment_mode, open, high, low, close,
        volume, provider, provider_symbol, currency, fetched_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(instrument_id, date, adjustment_mode) do update set
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        provider = excluded.provider,
        provider_symbol = excluded.provider_symbol,
        currency = excluded.currency,
        fetched_at = excluded.fetched_at
    `).run(
      candle.instrumentId,
      candle.tradingDate,
      candle.adjustmentMode,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.provider,
      candle.providerSymbol,
      candle.currency,
      candle.fetchedAt,
    );
  }

  private putMarketCandle(candle: MarketCandleRecord): void {
    validateMarketCandle(candle);
    this.ensureInstrumentId(candle.instrumentId);
    this.database.prepare(`
      insert into market_candles (
        instrument_id, interval, timestamp, adjustment_mode, open, high, low, close,
        volume, provider, provider_symbol, currency, fetched_at, knowledge_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(instrument_id, interval, timestamp, adjustment_mode) do update set
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        provider = excluded.provider,
        provider_symbol = excluded.provider_symbol,
        currency = excluded.currency,
        fetched_at = excluded.fetched_at,
        knowledge_at = excluded.knowledge_at
    `).run(
      candle.instrumentId,
      candle.interval,
      candle.timestamp,
      candle.adjustmentMode,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.provider,
      candle.providerSymbol,
      candle.currency,
      candle.fetchedAt,
      candle.knowledgeAt ?? null,
    );
  }

  private putCoverage(coverage: CoverageRecord): void {
    validateCoverage(coverage);
    this.ensureInstrumentId(coverage.instrumentId);
    this.database.prepare(`
      insert into coverage (instrument_id, adjustment_mode, start_date, end_date, details_json, updated_at)
      values (?, ?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, adjustment_mode) do update set
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      coverage.instrumentId,
      coverage.adjustmentMode,
      coverage.startDate ?? null,
      coverage.endDate ?? null,
      coverage.segments ? json(coverage.segments, "coverage") : null,
    );
  }

  private putCoverageSegments(instrumentId: string, segments: CoverageSegment[]): void {
    this.ensureInstrumentId(instrumentId);
    const startDate = segments.at(0)?.startDate ?? null;
    const endDate = segments.at(-1)?.endDate ?? null;
    this.database.prepare("insert into coverage (instrument_id, adjustment_mode, start_date, end_date, details_json, updated_at) values (?, 'raw', ?, ?, ?, current_timestamp) on conflict(instrument_id, adjustment_mode) do update set start_date = excluded.start_date, end_date = excluded.end_date, details_json = excluded.details_json, updated_at = excluded.updated_at").run(instrumentId, startDate, endDate, json(segments, "coverage"));
  }

  private putIntervalCoverage(coverage: IntervalCoverageRecord): void {
    validateIntervalCoverage(coverage);
    const normalized = normalizeIntervalCoverage(coverage);
    const existing = this.getIntervalCoverage().filter(
      (item) =>
        item.instrumentId === normalized.instrumentId
        && item.interval === normalized.interval
        && item.adjustmentMode === normalized.adjustmentMode,
    );
    const segments = [...existing, normalized].filter(
      (item, index, items) =>
        items.findIndex((candidate) => intervalCoverageKey(candidate) === intervalCoverageKey(item)) === index,
    );
    this.putIntervalCoverageSegments(normalized.instrumentId, normalized.interval, segments);
  }

  private putIntervalCoverageSegments(
    instrumentId: string,
    interval: IntervalCoverageSegment["interval"],
    coverage: IntervalCoverageInput[],
  ): void {
    this.ensureInstrumentId(instrumentId);
    const normalized = coverage.map((item) => normalizeIntervalCoverage({ ...item, instrumentId, interval }));
    const starts = normalized.map((item) => item.actualStart ?? item.requestedStart).sort();
    const ends = normalized.map((item) => item.actualEnd ?? item.requestedEnd).sort();
    this.database.prepare(`
      insert into interval_coverage (
        instrument_id, interval, adjustment_mode, start_timestamp,
        end_timestamp, details_json, updated_at
      ) values (?, ?, ?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, interval, adjustment_mode) do update set
        start_timestamp = excluded.start_timestamp,
        end_timestamp = excluded.end_timestamp,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      instrumentId,
      interval,
      "raw",
      starts[0] ?? null,
      ends.at(-1) ?? null,
      json(normalized, "interval coverage"),
    );
  }

  private putProviderSymbol(
    record: ProviderSymbolRecord,
    options: { skipConflictingAlias?: boolean } = {},
  ): void {
    validateProviderSymbol(record);
    this.ensureInstrumentId(record.instrumentId);
    // Provider symbols are an optional lookup cache. The market-data commit
    // methods may keep the first mapping when a historical instrument shares
    // an alias with its renamed successor (for example FB and META), while
    // migration and explicit browser-state writes remain strict by default.
    if (options.skipConflictingAlias) {
      const conflicting = this.database.prepare(
        `select instrument_id from provider_symbols
         where provider = ? and provider_symbol = ? and instrument_id <> ?
         limit 1`,
      ).get(record.provider, record.providerSymbol, record.instrumentId) as Row | undefined;
      if (conflicting) return;
    }
    this.database.prepare(`
      insert into provider_symbols (
        instrument_id, provider, provider_symbol, metadata_json, updated_at
      ) values (?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, provider) do update set
        provider_symbol = excluded.provider_symbol,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
    `).run(
      record.instrumentId,
      record.provider,
      record.providerSymbol,
      record.metadata ? json(record.metadata, "provider metadata") : null,
    );
  }

  private putSetting(key: string, value: unknown): void {
    this.database.prepare(`
      insert into app_settings (key, value_json, updated_at)
      values (?, ?, current_timestamp)
      on conflict(key) do update set
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `).run(key, json(value, "setting"));
  }
}

export function getSqliteStore(database: DatabaseSync) { return new SqliteStore(database); }
