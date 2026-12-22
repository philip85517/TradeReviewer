import Decimal from "decimal.js";

import {
  canonicalInstrumentId,
  canonicalInstrumentSymbol,
  instrumentDisplayName,
} from "../instruments/display-name";
import { practiceDateFromFileName } from "../trades/practice-file-date";
import {
  TRADINGVIEW_CANONICAL_ACCOUNT_ID,
  TRADINGVIEW_CANONICAL_ACCOUNT_LABEL,
} from "../trades/tradingview-account-identity";
import type {
  TradeExecution,
  TradeSide,
  TradingViewSourceReport,
} from "../trades/types";
import type { ImportDiagnostic } from "./import-result";
import type {
  DetectionResult,
  ImportExclusion,
  ParsedInstrumentCandidate,
  StatementParseResult,
  TradingViewSimulationContext,
} from "./contracts";

const REQUIRED_HEADERS = [
  "交易编号",
  "类型",
  "日期和时间",
  "信号",
  "价格 CNY",
  "大小（数量）",
  "大小（价值）",
  "净损益 CNY",
  "回报 %",
  "有利波动 CNY",
  "有利波动 %",
  "不利波动 CNY",
  "不利波动 %",
  "累计损益 CNY",
  "累计损益 %",
  "持续时间（K线）",
] as const;

type TradingViewRow = Record<string, string | number | null | undefined>;
type RowWithNumber = { row: TradingViewRow; sourceRow: number };
type PairedRows = { id: string; entry?: RowWithNumber; exit?: RowWithNumber };

function csvRecords(input: ArrayBuffer | Uint8Array): string[][] {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const source = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let atFieldStart = true;

  const pushField = () => {
    record.push(field);
    field = "";
    atFieldStart = true;
  };
  const pushRecord = () => {
    pushField();
    if (!(record.length === 1 && record[0] === "" && records.length === 0)) {
      records.push(record);
    }
    record = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
    } else if (character === ",") {
      pushField();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      pushRecord();
    } else {
      field += character;
      atFieldStart = false;
    }
  }
  if (field.length > 0 || record.length > 0 || source.endsWith(",")) pushRecord();
  return records;
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function parseNumber(value: unknown, allowBlank = false) {
  const normalized = text(value).replaceAll(",", "");
  if (!normalized && allowBlank) return "0";
  if (!normalized) throw new Error("missing numeric value");
  return new Decimal(normalized).toString();
}

function positiveNumber(value: unknown) {
  const parsed = new Decimal(parseNumber(value));
  if (!parsed.isFinite() || parsed.lte(0)) throw new Error("value must be positive");
  return parsed.toString();
}

function nonNegativeNumber(value: unknown) {
  const parsed = new Decimal(parseNumber(value, true));
  if (!parsed.isFinite() || parsed.isNegative()) throw new Error("value must be non-negative");
  return parsed.toString();
}

function integer(value: unknown) {
  const parsed = new Decimal(parseNumber(value));
  if (!parsed.isInteger() || parsed.isNegative()) throw new Error("value must be a non-negative integer");
  return parsed.toNumber();
}

function parseDate(value: unknown) {
  const source = text(value);
  const match = source.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error("date must use YYYY-MM-DD");
  const iso = `${source}T00:00:00.000+08:00`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) throw new Error("invalid date");
  return parsed.toISOString();
}

function csvRows(input: ArrayBuffer | Uint8Array): TradingViewRow[] {
  const [headers = [], ...rows] = csvRecords(input);
  return rows.map((values) =>
    headers.reduce<TradingViewRow>((row, header, index) => {
      if (header) row[header] = values[index] ?? "";
      return row;
    }, {}),
  );
}

function headerValues(input: ArrayBuffer | Uint8Array) {
  return (csvRecords(input)[0] ?? []).map(text);
}

export function detectTradingViewSimulationCsv(
  input: ArrayBuffer | Uint8Array,
): DetectionResult {
  try {
    const headers = new Set(headerValues(input));
    const missingHeaders = REQUIRED_HEADERS.filter((header) => !headers.has(header));
    if (missingHeaders.length > 0) {
      return {
        matched: false,
        confidence: headers.size > 0 ? 0.25 : 0,
        diagnostics:
          headers.size > 0
            ? [{
                severity: "error",
                code: "invalid-tradingview-csv",
                message: `TradingView 模拟交易 CSV 缺少必要列：${missingHeaders.join("、")}`,
              }]
            : undefined,
      };
    }
    return { matched: true, confidence: 1 };
  } catch {
    return { matched: false, confidence: 0 };
  }
}

const instrumentHeaders = ["交易品种", "标的", "证券代码", "股票代码", "品种", "Symbol", "symbol", "ticker"];
const accountHeaders = ["账户", "账户名称", "Account", "account"];

function headerContextValues(
  input: ArrayBuffer | Uint8Array,
  names: readonly string[],
): Array<{ value: string; row: number }> {
  const [headers = [], ...rows] = csvRecords(input);
  const indexes = headers.map(text).map((header, index) => names.includes(header) ? index : -1).filter(index => index >= 0);
  return rows.flatMap((values, index) => indexes
    .map(column => ({ value: text(values[column]), row: index + 2 }))
    .filter(item => item.value));
}

function contextSymbol(value: string): string {
  const match = value.toUpperCase().match(/(?:SSE|SHSE|SZSE|SZE|SZ)?[-_ ]?(\d{6})/);
  return match?.[1] ?? value.trim().toUpperCase();
}

function contextFromFileName(fileName: string): TradingViewSimulationContext | undefined {
  const match = fileName.toUpperCase().match(/(?:^|[_-])(SSE|SHSE|SZSE|SZE|SZ)[_-](\d{6})(?:[_-]|\.|$)/);
  if (!match) return undefined;
  return {
    market: match[1] === "SSE" || match[1] === "SHSE" ? "CN-SH" : "CN-SZ",
    symbol: match[2],
  };
}

function sourceTradeId(row: TradingViewRow) {
  const id = text(row["交易编号"]);
  if (!id) throw new Error("trade ID is empty");
  return id;
}

function role(row: TradingViewRow): "entry" | "exit" {
  const type = text(row["类型"]);
  if (type.includes("进场")) return "entry";
  if (type.includes("出场")) return "exit";
  throw new Error("row type is neither entry nor exit");
}

function side(row: TradingViewRow): TradeSide {
  const type = text(row["类型"]);
  if (type.includes("多头进场") || type.includes("空头出场")) return "buy";
  if (type.includes("多头出场") || type.includes("空头进场")) return "sell";
  throw new Error("row direction is not supported");
}

function report(row: TradingViewRow): TradingViewSourceReport {
  return {
    netPnl: parseNumber(row["净损益 CNY"]),
    returnPercent: parseNumber(row["回报 %"]),
    favorableExcursion: parseNumber(row["有利波动 CNY"]),
    favorableExcursionPercent: parseNumber(row["有利波动 %"]),
    adverseExcursion: parseNumber(row["不利波动 CNY"]),
    adverseExcursionPercent: parseNumber(row["不利波动 %"]),
    cumulativePnl: parseNumber(row["累计损益 CNY"]),
    cumulativeReturnPercent: parseNumber(row["累计损益 %"]),
    durationBars: integer(row["持续时间（K线）"]),
  };
}

function sameReport(left: TradingViewSourceReport, right: TradingViewSourceReport) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function candidate(context: TradingViewSimulationContext): ParsedInstrumentCandidate {
  const symbol = canonicalInstrumentSymbol(context.symbol, context.market);
  return {
    market: context.market,
    symbol,
    sourceName: instrumentDisplayName(symbol, context.market),
    sourceAssetType: "unknown",
  };
}

function diagnostic(
  code: string,
  message: string,
  sourceRow?: number,
  sourceTradeId?: string,
): ImportDiagnostic {
  return {
    severity: "warning",
    code,
    message,
    ...(sourceRow !== undefined ? { row: sourceRow } : {}),
    ...(sourceTradeId ? { instrumentSymbol: sourceTradeId } : {}),
  };
}

function exclusion(sourceTradeId: string): ImportExclusion {
  return {
    category: "invalid-row",
    label: `TradingView 交易编号 ${sourceTradeId} 配对无效`,
    count: 1,
  };
}

function execution(
  paired: PairedRows,
  row: RowWithNumber,
  simulationRole: "entry" | "exit",
  context: TradingViewSimulationContext,
  fileName: string,
  sourceFileId: string,
  sourceReport: TradingViewSourceReport | undefined,
  fee: string,
): TradeExecution {
  const symbol = canonicalInstrumentSymbol(context.symbol, context.market);
  const instrumentId = canonicalInstrumentId(symbol, context.market);
  const sourceId = `${sourceFileId}:${context.market}:${symbol}:${paired.id}:${row.sourceRow}`;
  return {
    id: `tradingview:${sourceId}`,
    source: {
      platform: "tradingview",
      row: row.sourceRow,
      fileName,
      fileFingerprint: sourceFileId,
      sourceTimestampText: text(row.row["日期和时间"]),
      sourceTimezone: "Asia/Shanghai",
      timePrecision: "date-only",
      inputKind: "tradingview",
      tradeNature: "simulation",
      simulationRunId: `tradingview:${sourceFileId}:${context.market}:${symbol}`,
      sourceTradeId: paired.id,
      simulationRole,
      ...(sourceReport ? { sourceReport } : {}),
    },
    accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
    accountLabel: TRADINGVIEW_CANONICAL_ACCOUNT_LABEL,
    instrument: {
      id: instrumentId,
      symbol,
      name: instrumentDisplayName(symbol, context.market),
      market: context.market,
      currency: "CNY",
    },
    side: side(row.row),
    executedAt: parseDate(row.row["日期和时间"]),
    quantity: positiveNumber(row.row["大小（数量）"]),
    price: positiveNumber(row.row["价格 CNY"]),
    fee,
  };
}

function blockedSimulation(diagnostics: ImportDiagnostic[]): StatementParseResult {
  return {
    broker: "tradingview",
    records: [],
    candidates: [],
    exclusions: [],
    diagnostics,
    blocked: true,
    tradeNature: "simulation",
  };
}

export function parseTradingViewSimulationCsv(
  input: ArrayBuffer | Uint8Array,
  options: {
    fileName: string;
    sourceFileId: string;
    context?: TradingViewSimulationContext;
  },
): StatementParseResult {
  const detection = detectTradingViewSimulationCsv(input);
  if (!detection.matched) return blockedSimulation(detection.diagnostics ?? []);

  if (!practiceDateFromFileName(options.fileName)) {
    return blockedSimulation([{
      severity: "error",
      code: "tradingview-invalid-practice-date",
      message: "文件名必须包含且只包含一个有效练习日期（YYYYMMDD 或 YYYY-MM-DD），请修改文件名后重试。",
    }]);
  }

  const context = options.context ?? contextFromFileName(options.fileName);
  if (!context) {
    return blockedSimulation([{
      severity: "error",
      code: "tradingview-missing-instrument-context",
      message: "文件名未包含 SSE/SZSE 与六位证券代码，请选择证券后重试",
    }]);
  }

  const contextDiagnostics: ImportDiagnostic[] = [];
  const symbols = headerContextValues(input, instrumentHeaders);
  const unexpectedSymbols = symbols.filter(item => contextSymbol(item.value) !== context.symbol);
  for (const item of unexpectedSymbols) {
    contextDiagnostics.push(diagnostic("mixed-tradingview-instrument", `第 ${item.row} 行标的 ${item.value} 与文件名标的不一致`, item.row, item.value));
  }
  const accounts = headerContextValues(input, accountHeaders);
  const accountValues = [...new Set(accounts.map(item => item.value.toUpperCase()))];
  if (accountValues.length > 1) {
    for (const item of accounts) contextDiagnostics.push(diagnostic("mixed-tradingview-account", `第 ${item.row} 行账户与文件中其他账户不一致`, item.row));
  }
  if (contextDiagnostics.length > 0) return blockedSimulation(contextDiagnostics);

  const rows = csvRows(input).map((row, index) => ({
    row,
    sourceRow: index + 2,
  }));
  const groups = new Map<string, PairedRows>();
  const diagnostics: ImportDiagnostic[] = [];
  const exclusions: ImportExclusion[] = [];
  let fatal = false;

  for (const current of rows) {
    let id: string;
    let currentRole: "entry" | "exit";
    try {
      id = sourceTradeId(current.row);
      currentRole = role(current.row);
      parseDate(current.row["日期和时间"]);
      positiveNumber(current.row["大小（数量）"]);
      positiveNumber(current.row["价格 CNY"]);
      nonNegativeNumber(current.row["手续费 CNY"]);
      report(current.row);
      side(current.row);
    } catch (error) {
      const message = error instanceof Error ? error.message : "字段无法识别";
      diagnostics.push(diagnostic("invalid-tradingview-row", `第 ${current.sourceRow} 行无法导入：${message}`, current.sourceRow));
      fatal = true;
      continue;
    }
    const pair = groups.get(id) ?? { id };
    if (pair[currentRole]) {
      diagnostics.push(diagnostic("duplicate-tradingview-role", `交易编号 ${id} 存在重复${currentRole === "entry" ? "进场" : "出场"}行`, current.sourceRow, id));
      fatal = true;
      continue;
    }
    pair[currentRole] = current;
    groups.set(id, pair);
  }

  const records: TradeExecution[] = [];
  const validPairs: Array<{ id: string; start: string; end: string; direction: TradeSide }> = [];
  for (const pair of groups.values()) {
    if (!pair.entry || !pair.exit) {
      const row = pair.entry ?? pair.exit;
      diagnostics.push(diagnostic("incomplete-tradingview-trade", `交易编号 ${pair.id} 缺少${pair.entry ? "出场" : "进场"}行`, row?.sourceRow, pair.id));
      // Keep an unmatched entry as an explicit open tail.  The projection
      // can then retain closed pairs and expose the remaining quantity while
      // leaving total/unrealized P&L unknown.  An orphan exit is not safe to
      // interpret as an open position and remains excluded.
      if (pair.entry) {
        try {
          records.push(execution(pair, pair.entry, "entry", context, options.fileName, options.sourceFileId, undefined, nonNegativeNumber(pair.entry.row["手续费 CNY"] ?? 0)));
        } catch {
          exclusions.push(exclusion(pair.id));
        }
      } else {
        exclusions.push(exclusion(pair.id));
        fatal = true;
      }
      continue;
    }
    try {
      const entryDate = parseDate(pair.entry.row["日期和时间"]);
      const exitDate = parseDate(pair.exit.row["日期和时间"]);
      if (exitDate < entryDate) throw new Error("出场日期早于进场日期");
      const entryReport = report(pair.entry.row);
      const exitReport = report(pair.exit.row);
      if (!sameReport(entryReport, exitReport)) throw new Error("配对报告指标不一致");
      const fee = nonNegativeNumber(pair.entry.row["手续费 CNY"] ?? 0);
      if (!new Decimal(fee).equals(nonNegativeNumber(pair.exit.row["手续费 CNY"] ?? 0))) throw new Error("配对手续费不一致");
      if (side(pair.entry.row) === side(pair.exit.row)) throw new Error("进出场方向不匹配");
      if (!new Decimal(positiveNumber(pair.entry.row["大小（数量）"])).equals(positiveNumber(pair.exit.row["大小（数量）"]))) throw new Error("配对数量不一致");
      validPairs.push({ id: pair.id, start: entryDate, end: exitDate, direction: side(pair.entry.row) });
      records.push(
        execution(pair, pair.entry, "entry", context, options.fileName, options.sourceFileId, undefined, "0"),
        execution(pair, pair.exit, "exit", context, options.fileName, options.sourceFileId, exitReport, fee),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "配对字段无法识别";
      diagnostics.push(diagnostic("invalid-tradingview-pair", `交易编号 ${pair.id} 无法导入：${message}`, pair.entry.sourceRow, pair.id));
      fatal = true;
      exclusions.push(exclusion(pair.id));
    }
  }

  const ambiguous = new Set<string>();
  for (let i = 0; i < validPairs.length; i++) {
    for (let j = i + 1; j < validPairs.length; j++) {
      const a = validPairs[i], b = validPairs[j];
      const overlapping = a.start <= b.end && b.start <= a.end;
      if (a.end === b.start || b.end === a.start || (overlapping && a.direction !== b.direction)) {
        ambiguous.add(a.id);
        ambiguous.add(b.id);
      }
    }
  }
  for (const id of ambiguous) {
    diagnostics.push(diagnostic("ambiguous-tradingview-order", `交易编号 ${id} 日期精度不足以确定同日顺序或存在相反持仓，请拆分或修正后重试`, groups.get(id)?.entry?.sourceRow, id));
    exclusions.push(exclusion(id));
    fatal = true;
  }
  // A malformed row/pair must never leave a partially importable batch.  Keep
  // the legal unmatched entry tail, but return no records for every other
  // diagnostic so callers cannot accidentally persist a partial file.
  if (fatal) return blockedSimulation(diagnostics);
  const acceptedRecords = records.filter(record => !ambiguous.has(record.source.sourceTradeId!));
  const roleOrder = (record: TradeExecution) => groups.get(record.source.sourceTradeId!)?.entry?.sourceRow === record.source.row ? 0 : 1;
  acceptedRecords.sort((left, right) =>
    left.executedAt.localeCompare(right.executedAt) ||
    (left.source.sourceTradeId ?? "").localeCompare(right.source.sourceTradeId ?? "", undefined, { numeric: true }) ||
    roleOrder(left) - roleOrder(right) ||
    left.source.row - right.source.row,
  );
  acceptedRecords.forEach((record, index) => { record.source.sourceOrder = index; });

  const parsedCandidate = candidate(context);
  return {
    broker: "tradingview",
    records: acceptedRecords,
    candidates: [parsedCandidate],
    exclusions,
    diagnostics,
    blocked: acceptedRecords.length === 0,
    tradeNature: "simulation",
    simulationRunId: acceptedRecords[0]?.source.simulationRunId,
  };
}
