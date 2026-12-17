import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { canonicalInstrumentId } from "../instruments/display-name";
import { practiceDateFromFileName } from "../trades/practice-file-date";
import { LibraryReadError, type PracticeKey, type PracticeRow, type PairPage } from "../library-preview/contracts";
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
  account: string;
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
  pairs: PairPage["rows"];
  gross: ReturnType<typeof money> | ReturnType<typeof unknown>;
  fees: ReturnType<typeof money> | ReturnType<typeof unknown>;
  source: string;
};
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
              source ||= s.fileName || "";
              label ||= evidence.accountLabel || r.account;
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
            fees = new Decimal(0);
          const pairs: PairPage["rows"][number][] = [];
          for (const [pairId, p] of entries) {
            try {
              if (
                !p.entry ||
                !p.exit ||
                !(
                  ["buy", "sell"].includes(p.entry.side) &&
                  ["buy", "sell"].includes(p.exit.side) &&
                  p.entry.side !== p.exit.side
                ) ||
                !new Decimal(p.entry.quantity).eq(p.exit.quantity) ||
                new Decimal(p.entry.quantity).lte(0) ||
                new Decimal(p.entry.price).lte(0) ||
                new Decimal(p.exit.price).lte(0) ||
                new Decimal(p.entry.fee).lt(0) ||
                new Decimal(p.exit.fee).lt(0) ||
                !Number.isFinite(Date.parse(p.entry.executed_at)) ||
                !Number.isFinite(Date.parse(p.exit.executed_at)) ||
                Date.parse(p.exit.executed_at) < Date.parse(p.entry.executed_at)
              ) {
                valid = false;
                continue;
              }
              const g = new Decimal(p.exit.price)
                .minus(p.entry.price)
                .mul(p.entry.quantity)
                .mul(p.entry.side === "buy" ? 1 : -1);
              const f = new Decimal(p.entry.fee).plus(p.exit.fee);
              gross = gross.plus(g);
              fees = fees.plus(f);
              pairs.push({
                pairId,
                key,
                openedAt: p.entry.executed_at,
                closedAt: p.exit.executed_at,
                ...(dateOnly.has(p.entry) && { openedAtDateOnly: true as const }),
                ...(dateOnly.has(p.exit) && { closedAtDateOnly: true as const }),
                quantity: p.entry.quantity,
                net: money(g.minus(f), first.currency),
              });
            } catch {
              valid = false;
            }
          }
          if (entries.size * 2 !== group.length) valid = false;
          pairs.sort(
            (a, b) =>
              a.openedAt.localeCompare(b.openedAt) ||
              a.pairId.localeCompare(b.pairId),
          );
          const matchingBatches =
            batchMap.get(JSON.stringify([first.simulation_run_id, source])) ??
            [];
          const date = practiceDateFromFileName(source);
          if (!date)
            throw new LibraryReadError(
              "contract",
              `来源文件日期无效: ${source || first.simulation_run_id}`,
              false,
            );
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
            pairCount: valid
              ? known(pairs.length)
              : unknown("unsupported", "成交配对不完整"),
            openQuantity: valid
              ? known("0")
              : unknown("unsupported", "成交配对不完整"),
            net: valid
              ? money(gross.minus(fees), first.currency)
              : unknown("unsupported", "成交配对不完整"),
            returnRate: unknown("missing-capital", "缺少本金"),
          };
          models.push({
            row,
            pairs: valid ? pairs : [],
            gross: valid
              ? money(gross, first.currency)
              : unknown("unsupported", "成交配对不完整"),
            fees: valid
              ? money(fees, first.currency)
              : unknown("unsupported", "成交配对不完整"),
            source,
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
