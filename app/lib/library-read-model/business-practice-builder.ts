import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { canonicalInstrumentId } from "../instruments/display-name";
import { practiceDateFromFileName } from "../trades/practice-file-date";
import type { PracticeDetail, PracticeKey, PracticeRow, PairPage } from "../simulation-library/contracts";
const known = <T>(value: T) => ({ state: "known" as const, value });
const unknown = (reasonCode = "unavailable", reason = "缺少可靠数据") => ({ state: "unknown" as const, reasonCode, reason });
const hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
// Only plain SQLite rows and evidence strings: preserve their JSON bytes/order.
// Objects with index-sensitive toJSON or side effects are outside this input contract.
const hashArray = (values: readonly (Raw | string)[]) => {
  if (values.length <= 128) return hash(values);
  const digest = createHash("sha256");
  digest.update("[");
  for (let i = 0; i < values.length; i += 128) {
    if (i) digest.update(",");
    const json = JSON.stringify(values.slice(i, i + 128));
    digest.update(json.slice(1, -1));
  }
  return digest.update("]").digest("hex");
};
const money = (amount: Decimal.Value, currency = "CNY") => known({ amount: new Decimal(amount).toString(), currency });

export function practiceTradeId({ sourceTradeId, simulationTradeId }: Record<string, unknown>): string | undefined {
  // Current IDs are opaque. Older evidence uses digit strings. A present
  // but invalid ID must never silently fall back to the other field.
  const id = sourceTradeId === undefined ? simulationTradeId : sourceTradeId;
  if (typeof id !== "string" || !id || id !== id.trim()) return undefined;
  if (simulationTradeId !== undefined && (simulationTradeId !== id || !/^\d+$/.test(id))) return undefined;
  return id;
}

export type Raw = {
  id: string;
  simulation_run_id: string;
  account: string | null;
  instrument_id: string;
  side: string;
  executed_at: string;
  quantity: string;
  price: string;
  fee: string;
  currency: string;
  evidence_json: string;
  created_at: string;
  symbol: string;
  name: string;
  market: string;
};
export type Model = {
  row: PracticeRow;
  /** Immutable date parsed from the current source; omitted from projection JSON. */
  sourcePracticeDate?: string;
  pairs: PairPage["rows"];
  gross: ReturnType<typeof money> | ReturnType<typeof unknown>;
  fees: ReturnType<typeof money> | ReturnType<typeof unknown>;
  openFees: ReturnType<typeof money> | ReturnType<typeof unknown>;
  source: string;
  /** Unmatched entries retained for the historical terminal valuation. */
  openEntries?: Raw[];
  /** Historical terminal valuation for an unmatched entry, when captured. */
  endTradingDate?: string;
  endValuation?: PracticeDetail["endValuation"];
  unrealizedGross?: PracticeDetail["financial"]["unrealizedGross"];
  /** Filled by the capital projection after the trade model is built. */
  capital?: PracticeDetail["capital"];
};
function validFill(fill: Raw): boolean {
  const quantity = new Decimal(fill.quantity);
  const price = new Decimal(fill.price);
  const fee = new Decimal(fill.fee);
  return (fill.side === "buy" || fill.side === "sell") &&
    quantity.isFinite() && quantity.gt(0) && price.isFinite() && price.gt(0) &&
    fee.isFinite() && fee.gte(0) && Number.isFinite(Date.parse(fill.executed_at));
}

export type Batch = { id: string; record_count: number; reconciliation_json: string };
export function buildBusinessPracticeModels(rows: Raw[], batches: Batch[]): Model[] {
        const batchMap = new Map<
          string,
          {
            id: string;
            record_count: number;
            value: Record<string, unknown>;
          }[]
        >();
        for (const b of batches) {
          try {
            const value = JSON.parse(b.reconciliation_json);
            const k = JSON.stringify([value.simulationRunId, value.fileName]);
            const list = batchMap.get(k) ?? [];
            list.push({ id: b.id, record_count: b.record_count, value });
            batchMap.set(k, list);
          } catch {}
        }
        const groups = new Map<string, Raw[]>();
        for (const r of rows) {
          const id = JSON.stringify([
            r.simulation_run_id,
            r.account,
            r.instrument_id,
          ]);
          const group = groups.get(id) ?? [];
          group.push(r);
          groups.set(id, group);
        }
        const models: Model[] = [];
        for (const [id, group] of groups) {
          const first = group[0];
          // A null/empty account is an isolated historical record, not a
          // usable library scope.  Do not let it become the literal account
          // "null" (which used to poison every list/statistics request).
          if (!first || !first.account?.trim()) continue;
          let valid = true;
          // Precision belongs to the fill, not the timestamp. Keep raw rows
          // intact for version hashes and replay's exact timestamp lookup.
          const dateOnly = new Set<Raw>();
          const entries = new Map<
            string,
            {
              entry?: Raw;
              exit?: Raw;
            }
          >();
          let source = "",
            label = "";
          for (const r of group) {
            try {
              const evidence = JSON.parse(r.evidence_json);
              const s = evidence.source;
              if (s.timePrecision === "date-only") dateOnly.add(r);
              const tradeId = practiceTradeId(s);
              source ||= typeof s.fileName === "string" ? s.fileName : "";
              label ||= (typeof evidence.accountLabel === "string" && evidence.accountLabel.trim()) || r.account;
              if (
                r.instrument_id !== canonicalInstrumentId(r.symbol, r.market) ||
                s.platform !== "tradingview" ||
                s.simulationRunId !== r.simulation_run_id ||
                !tradeId ||
                !["entry", "exit"].includes(s.simulationRole) ||
                r.currency !== first.currency ||
                (source && s.fileName !== source)
              ) {
                valid = false;
                continue;
              }
              const pair = entries.get(tradeId) ?? {};
              if (pair[s.simulationRole as "entry" | "exit"]) valid = false;
              pair[s.simulationRole as "entry" | "exit"] = r;
              entries.set(tradeId, pair);
            } catch {
              valid = false;
            }
          }
          const key: PracticeKey = {
            practiceId: Buffer.from(id).toString("base64url"),
            revisionId: hashArray(group.map((r) => r.evidence_json)),
            practiceVersion: hashArray(group),
          };
          let gross = new Decimal(0),
            fees = new Decimal(0),
            openQuantity = new Decimal(0),
            openFees = new Decimal(0);
          const openEntries: Raw[] = [];
          const pairs: PairPage["rows"][number][] = [];
          for (const [pairId, p] of entries) {
            try {
              const { entry, exit } = p;
              if (!entry || !validFill(entry)) {
                valid = false;
                continue;
              }
              if (!exit) {
                openQuantity = openQuantity.plus(entry.quantity);
                openFees = openFees.plus(entry.fee);
                openEntries.push(entry);
                continue;
              }
              if (!validFill(exit) || entry.side === exit.side ||
                  !new Decimal(entry.quantity).eq(exit.quantity) ||
                  Date.parse(exit.executed_at) < Date.parse(entry.executed_at)) {
                valid = false;
                continue;
              }
              const g = new Decimal(exit.price)
                .minus(entry.price)
                .mul(entry.quantity)
                .mul(entry.side === "buy" ? 1 : -1);
              const f = new Decimal(entry.fee).plus(exit.fee);
              gross = gross.plus(g);
              fees = fees.plus(f);
              pairs.push({
                pairId,
                key,
                openedAt: entry.executed_at,
                closedAt: exit.executed_at,
                ...(dateOnly.has(entry) && { openedAtDateOnly: true as const }),
                ...(dateOnly.has(exit) && { closedAtDateOnly: true as const }),
                quantity: entry.quantity,
                net: money(g.minus(f), first.currency),
              });
            } catch {
              valid = false;
            }
          }
          // Rows with malformed evidence are not a partial open position. A
          // partial model is only the conservative, useful case of otherwise
          // valid data with one or more unmatched entries.
          const complete = valid && openQuantity.isZero() && entries.size * 2 === group.length;
          const partial = valid && openQuantity.gt(0);
          pairs.sort(
            (a, b) =>
              a.openedAt.localeCompare(b.openedAt) ||
              a.pairId.localeCompare(b.pairId),
          );
          const matchingBatches =
            batchMap.get(JSON.stringify([first.simulation_run_id, source])) ??
            [];
          const date = practiceDateFromFileName(source);
          // Source dates are part of the simulation's identity.  Never infer
          // a practice day from import time (or execution time): isolate this
          // group so valid practices still publish and paginate normally.
          if (!date) continue;
          const row: PracticeRow = {
            key,
            instrument: {
              id: first.instrument_id,
              symbol: first.symbol,
              name: first.name,
              market: first.market,
            },
            account: { id: first.account, label },
            sequence: models.length + 1,
            practiceDate: date,
            practiceDateSource: "来源文件名",
            historicalFrom: group[0].executed_at,
            historicalTo: group[group.length - 1].executed_at,
            ...(dateOnly.has(first) && { historicalFromDateOnly: true as const }),
            ...(dateOnly.has(group[group.length - 1]) && { historicalToDateOnly: true as const }),
            importedAt:
              matchingBatches.length === 1 &&
              matchingBatches[0].id === matchingBatches[0].value.id &&
              matchingBatches[0].record_count === group.length &&
              matchingBatches[0].value.tradeCount === group.length &&
              matchingBatches[0].value.instrumentCount === 1 &&
              typeof matchingBatches[0].value.importedAt === "string"
                ? matchingBatches[0].value.importedAt
                : "",
            displayTimezone: "Asia/Shanghai",
            executionCount: group.length,
            pairCount: complete || partial
              ? known(pairs.length)
              : unknown("unsupported", "成交配对不完整"),
            openQuantity: complete || partial
              ? known(openQuantity.toString())
              : unknown("unsupported", "成交配对不完整"),
            net: complete
              ? money(gross.minus(fees), first.currency)
              : partial
                ? unknown("open-position", "存在未平仓成交，练习总净盈亏待估值")
              : unknown("unsupported", "成交配对不完整"),
            returnRate: unknown("missing-capital", "缺少本金"),
          };
          models.push({
            row,
            pairs: valid ? pairs : [],
            gross: complete || partial
              ? money(gross, first.currency)
              : unknown("unsupported", "成交配对不完整"),
            fees: complete || partial
              ? money(fees, first.currency)
              : unknown("unsupported", "成交配对不完整"),
            openFees: complete || partial
              ? money(openFees, first.currency)
              : unknown("unsupported", "成交配对不完整"),
            source,
            ...(partial ? { openEntries } : {}),
          });
        }
        models.sort(
          (a, b) =>
            a.row.account.id.localeCompare(b.row.account.id) ||
            a.row.instrument.id.localeCompare(b.row.instrument.id) ||
            a.row.practiceDate.localeCompare(b.row.practiceDate) ||
            a.row.key.practiceId.localeCompare(b.row.key.practiceId),
        );
        let previous = "",
          sequence = 0;
        for (const model of models) {
          const k = JSON.stringify([
            model.row.account.id,
            model.row.instrument.id,
            model.row.practiceDate,
          ]);
          sequence = k === previous ? sequence + 1 : 1;
          model.row.sequence = sequence;
          previous = k;
        }
  return models;
}
