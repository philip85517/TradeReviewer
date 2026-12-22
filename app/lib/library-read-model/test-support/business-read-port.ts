import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import Decimal from "decimal.js";
import { buildBusinessPracticeModels, type Raw, type Model } from "../business-practice-builder";
import {
  LibraryReadError,
  type LibraryReadPort,
  type PairPage,
  type ReadContext,
} from "../../simulation-library/contracts";
import { summarizePracticeAmounts } from "../practice-amounts";
const known = <T>(value: T) => ({ state: "known" as const, value });
const unknown = (reasonCode = "unavailable", reason = "缺少可靠数据") => ({
  state: "unknown" as const,
  reasonCode,
  reason,
});
const hash = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const money = (amount: Decimal.Value, currency = "CNY") =>
  known({ amount: new Decimal(amount).toString(), currency });
const validDate = (v: string) =>
  !v ||
  (/^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v);
const validateDates = (from: string, to: string) => {
  if (
    !validDate(from) ||
    !validDate(to) ||
    !!from !== !!to ||
    (from && to && from > to)
  )
    invalid();
};
const invalid = () => {
  throw new LibraryReadError("contract", "请求或数据无效", false);
};
const expired = () => {
  throw new LibraryReadError("version-expired", "快照已过期", false);
};
export function createBusinessReadPort(db: DatabaseSync): LibraryReadPort {
  let cache:
    | {
        version: number;
        snapshot: string;
        models: Model[];
      }
    | undefined;
  function load(context: ReadContext, attempt = 0) {
    context.signal.throwIfAborted();
    const version = Number(
      Object.values(db.prepare("PRAGMA data_version").get()!)[0],
    );
    if (!cache || cache.version !== version) {
      db.exec("BEGIN");
      let transaction = true;
      try {
        const rows = db
          .prepare(
            `SELECT e.*,i.symbol,i.name,i.market FROM executions e JOIN instruments i ON i.id=e.instrument_id WHERE e.trade_nature='simulation' AND e.simulation_run_id IS NOT NULL ORDER BY e.simulation_run_id,e.account,e.instrument_id,e.executed_at,e.id`,
          )
          .all() as unknown as Raw[];

        const batches = db
          .prepare(
            "SELECT id,record_count,reconciliation_json FROM import_batches",
          )
          .all() as unknown as {
          id: string;
          record_count: number;
          reconciliation_json: string;
        }[];
        const snapshot = hash([rows, batches]);
        const models = buildBusinessPracticeModels(rows, batches);
        db.exec("COMMIT");
        transaction = false;
        const after = Number(
          Object.values(db.prepare("PRAGMA data_version").get()!)[0],
        );
        if (after !== version) {
          if (attempt >= 1) return expired();
          return load(context, attempt + 1);
        }
        cache = { version, snapshot, models };
      } catch (error) {
        if (transaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    if (context.snapshotVersion && context.snapshotVersion !== cache.snapshot)
      expired();
    return cache;
  }
  function target(
    models: Model[],
    key: {
      practiceId: string;
      revisionId?: string;
      practiceVersion?: string;
    },
  ) {
    const m = models.find((x) => x.row.key.practiceId === key.practiceId);
    if (!m) throw new LibraryReadError("not-found", "未找到", false);
    if (
      (key.revisionId && key.revisionId !== m.row.key.revisionId) ||
      (key.practiceVersion && key.practiceVersion !== m.row.key.practiceVersion)
    )
      expired();
    return m;
  }
  function page(m: Model, index: number, snapshotVersion: string): PairPage {
    if (!Number.isSafeInteger(index) || index < 1) return invalid();
    const totalCount = m.pairs.length,
      pageCount = Math.max(1, Math.ceil(totalCount / 6)),
      pageIndex = Math.min(index, pageCount);
    return {
      key: m.row.key,
      snapshotVersion,
      pageIndex,
      pageCount,
      totalCount,
      rows: m.pairs.slice((pageIndex - 1) * 6, pageIndex * 6),
      completeness:
        m.row.pairCount.state === "known"
          ? known("complete")
          : unknown("unsupported", "成交配对不完整"),
    };
  }
  return {
    async readOptions(_input, c) {
      validateDates(_input.from, _input.to);
      const { models, snapshot } = load(c);
      const dates = models.map((m) => m.row.practiceDate).sort();
      return {
        snapshotVersion: snapshot,
        defaultScope: {
          from: dates[0] ?? "",
          to: dates.at(-1) ?? "",
          market: "all",
          accountId: "all",
          search: "",
        },
        markets: [...new Set(models.map((m) => m.row.instrument.market))].map(
          (id) => ({
            id,
            label:
              ({ "CN-SH": "沪市", "CN-SZ": "深市" } as Record<string, string>)[
                id
              ] ?? id,
          }),
        ),
        accounts: [
          ...new Map(
            models.map((m) => [m.row.account.id, m.row.account]),
          ).values(),
        ].map((a) => ({ id: a.id, label: a.label })),
      };
    },
    async readPracticePage(q, c) {
      validateDates(q.from, q.to);
      const { models, snapshot } = load(c);
      if (
        q.pageSize !== 6 ||
        !Number.isSafeInteger(q.pageIndex) ||
        q.pageIndex < 1
      )
        return invalid();
      const search = q.search.trim().toLowerCase();
      const matching = models
        .filter(
          ({ row: r }) =>
            (!q.from || r.practiceDate >= q.from) &&
            (!q.to || r.practiceDate <= q.to) &&
            (q.market === "all" || r.instrument.market === q.market) &&
            (q.accountId === "all" || r.account.id === q.accountId) &&
            (!search ||
              [
                r.instrument.id,
                r.instrument.name,
                r.instrument.symbol,
                r.account.label,
              ]
                .join(" ")
                .toLowerCase()
                .includes(search)),
        )
        .sort(
          (a, b) =>
            (q.sort === "date-asc" ? 1 : -1) *
            a.row.practiceDate.localeCompare(b.row.practiceDate),
        );
      const totalCount = matching.length,
        pageCount = Math.max(1, Math.ceil(totalCount / 6)),
        pageIndex = Math.min(q.pageIndex, pageCount);
      const summary = summarizePracticeAmounts(
        matching.map(({ row: r }) =>
          r.net.state === "known"
            ? {
                net_amount: r.net.value.amount,
                net_currency: r.net.value.currency,
              }
            : { net_amount: null, net_currency: null },
        ),
      );
      return {
        query: { ...q, search: q.search.trim(), pageIndex },
        rows: matching
          .slice((pageIndex - 1) * 6, pageIndex * 6)
          .map((m) => m.row),
        pageCount,
        totalCount,
        ...summary,
        snapshotVersion: snapshot,
      };
    },
    async readPracticeDetail(key, c) {
      const { models, snapshot } = load(c);
      const m = target(models, key);
      return {
        practice: m.row,
        snapshotVersion: snapshot,
        source: { name: m.source, format: "TradingView CSV" },
        financial: {
          realizedGross: m.gross,
          unrealizedGross:
            m.row.pairCount.state === "known"
              ? money(
                  0,
                  m.row.net.state === "known"
                    ? m.row.net.value.currency
                    : "CNY",
                )
              : unknown(),
          totalFees: m.fees,
          practiceNet: m.row.net,
          closedNet: m.row.net,
          closedFees: m.fees,
          retainedOpenFees:
            m.row.pairCount.state === "known"
              ? money(
                  0,
                  m.row.net.state === "known"
                    ? m.row.net.value.currency
                    : "CNY",
                )
              : unknown(),
          returnRate: m.row.returnRate,
        },
        capital: {
          value: unknown("missing-capital", "缺少本金"),
          origin: "default",
          version: "unknown",
        },
        endValuation:
          m.row.pairCount.state === "known"
            ? unknown("no-open-position", "无未平仓持仓，无需估值")
            : unknown(),
        pairs: page(m, 1, snapshot),
        actions: [
          {
            id: "import",
            label: "导入",
            available: false,
            reasonCode: "read-only",
            reason: "当前阶段尚未接入导入",
          },
          {
            id: "save-capital",
            label: "保存资本",
            available: false,
            reasonCode: "read-only",
            reason: "当前阶段尚未接入保存",
          },
          {
            id: "replay",
            label: "回放",
            available: false,
            reasonCode: "read-only",
            reason: "当前阶段尚未接入回放",
          },
        ],
      };
    },
    async readPairPage(key, p, c) {
      const { models, snapshot } = load(c);
      if (p.pageSize !== 6) return invalid();
      return page(target(models, key), p.pageIndex, snapshot);
    },
  };
}
