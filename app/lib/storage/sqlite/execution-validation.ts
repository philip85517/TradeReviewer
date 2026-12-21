import { isMonthlyStatement } from "../../import/monthly-statement";
import type { TradeExecution } from "../../trades/types";
import type { ImportHistoryEntry } from "../import-history";
import type { TradeRevisionRequest } from "../trade-revisions";
import { validateInstrument } from "./instrument-repo";
import { asRecord, assertStringFields } from "./values";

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

export function validateExecution(value: unknown): asserts value is TradeExecution {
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


export function validateImportHistory(value: unknown): asserts value is ImportHistoryEntry {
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


export function withoutLocalizedInstrumentName(execution: TradeExecution): TradeExecution {
  const instrument = { ...execution.instrument };
  delete instrument.localizedName;
  return { ...execution, instrument };
}

export function revisionComparableRequest(input: TradeRevisionRequest): TradeRevisionRequest {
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

export function executionForRevisionWrite(
  execution: TradeExecution,
  current: TradeExecution | undefined,
): TradeExecution {
  const instrument = { ...execution.instrument };
  delete instrument.localizedName;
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
