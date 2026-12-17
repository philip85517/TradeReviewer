import type { DatabaseSync } from "node:sqlite";
import { LIBRARY_ACCOUNT_DIRECTORY_SQL } from "../../../db/library-scope-schema";
import { resolvedTradeNatureFromSource, resolvedTradeNatureOf } from "../trades/nature-resolution";
import type { TradeExecution, TradeNature } from "../trades/types";

type Source = TradeExecution["source"];
type DirectoryRow = {
  id: string;
  label: string;
  trade_nature: TradeNature | null;
  trading_nature: Source["tradingNature"] | null;
  platform: string | null;
  input_kind: Source["inputKind"] | null;
  format_rule_id: string | null;
  file_fingerprint: string | null;
  simulation_evidence: number;
  verified_ipo_execution_id: string | null;
};

function directoryNature(row: DirectoryRow): TradeNature {
  return resolvedTradeNatureFromSource({
    tradeNature: row.trade_nature ?? undefined,
    tradingNature: row.trading_nature ?? undefined,
    platform: row.platform ?? "unknown",
    inputKind: row.input_kind ?? undefined,
    formatRuleId: row.format_rule_id ?? undefined,
    fileFingerprint: row.file_fingerprint ?? undefined,
  }, Boolean(row.simulation_evidence));
}

// Only a manual IPO can need the original statement event, date and quantity.
// Fetch those rows together, without loading other instruments' trade histories.
function ipoNatures(db: DatabaseSync, ids: string[]): Map<string, TradeNature> {
  const result = new Map<string, TradeNature>();
  if (!ids.length) return result;
  const rows = db.prepare(`
    SELECT e.id,e.instrument_id,e.account,e.side,e.executed_at,e.quantity,e.price,e.fee,
           e.evidence_json,e.trade_nature,e.simulation_run_id,i.symbol,i.name,i.market,i.currency
    FROM executions e JOIN instruments i ON i.id=e.instrument_id
    WHERE e.id IN (SELECT value FROM json_each(?))
  `).all(JSON.stringify(ids));
  for (const row of rows) {
    const { source } = JSON.parse(String(row.evidence_json)) as { source: Source };
    if (source.tradeNature === undefined && row.trade_nature !== null) source.tradeNature = row.trade_nature as TradeNature;
    if (source.simulationRunId === undefined && row.simulation_run_id !== null) source.simulationRunId = String(row.simulation_run_id);
    const id = String(row.id);
    result.set(id, resolvedTradeNatureOf({
      id, source, accountId: String(row.account), accountLabel: "",
      instrument: { id: String(row.instrument_id), symbol: String(row.symbol), name: String(row.name),
        market: String(row.market), currency: String(row.currency) },
      side: row.side as TradeExecution["side"], executedAt: String(row.executed_at),
      quantity: String(row.quantity), price: String(row.price), fee: String(row.fee ?? ""),
    }));
  }
  return result;
}

type Account = { id: string; label: string; natures: TradeNature[] };

export function readLibraryAccountDirectory(db: DatabaseSync): Account[] {
  const rows = db.prepare(LIBRARY_ACCOUNT_DIRECTORY_SQL).all() as DirectoryRow[];
  const special = ipoNatures(db, rows.flatMap(row => row.verified_ipo_execution_id ? [row.verified_ipo_execution_id] : []));
  const directory = new Map<string, Account>();
  for (const row of rows) {
    const account: Account = directory.get(row.id) ?? { id: row.id, label: row.label, natures: [] };
    if (!account.label) account.label = row.label;
    const nature = row.verified_ipo_execution_id ? special.get(row.verified_ipo_execution_id) ?? "unknown" : directoryNature(row);
    if (!account.natures.includes(nature)) account.natures.push(nature);
    directory.set(row.id, account);
  }
  for (const account of directory.values()) account.label ||= "未命名账户";
  return [...directory.values()];
}

export function hasResolvedLiveAccount(db: DatabaseSync): boolean {
  return readLibraryAccountDirectory(db).some(account => account.natures.includes("live"));
}
