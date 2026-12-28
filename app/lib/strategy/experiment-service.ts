import "server-only";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import Decimal from "decimal.js";
import { withSqliteTransaction } from "../../../db/sqlite";
import { ApiBadRequestError, ApiConflictError } from "../http";
import { packageKinds } from "../contracts/strategy-catalog";
import type { Allocation, Coverage, Draft, Experiment, Preview } from "../contracts/strategy-experiments";
import { sampleInstant, sampleWindow } from "../contracts/strategy-window";
import { readCatalog, resolveMethod } from "./catalog-store";
import { inheritReplaySeen, replaySummary, replaySeen } from "./replay-service";
import { experimentGapSample, experimentSample } from "./experiment-sample";
import { inspectHistory, previewSnapshot, lockSnapshot } from "./research-snapshot";
import { initializeRuns, previewMethod, readResearch } from "./research-service";

type Receipt = { signature: string; preview: Preview; ids: string[] };
function check(condition: unknown, message = "实验参数无效"): asserts condition {
  if (!condition) throw new ApiBadRequestError(message);
}
function conflict(): never {
  throw new ApiConflictError("实验版本冲突，请返回列表重新读取，确认已有记录。");
}
function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function validDraft(value: unknown): asserts value is Draft {
  const d = value as Draft;
  check(
    d &&
      typeof d.id === "string" &&
      /^[a-f0-9-]{36}$/.test(d.id) &&
      Number.isSafeInteger(d.revision) &&
      d.revision >= 0,
  );
  check(
    d.copiedFrom === undefined ||
      (typeof d.copiedFrom === "string" && /^[a-f0-9-]{36}$/.test(d.copiedFrom) && d.id !== d.copiedFrom),
  );
  check(!("exclude" in d || "excluded" in d || "coverage" in d), "不能指定排除标的");
  check(
    d.coverageToken === undefined ||
      (typeof d.coverageToken === "string" && /^[a-f0-9]{64}$/.test(d.coverageToken)),
    "覆盖确认无效",
  );
  check(d.timeZone === undefined || d.timeZone === "Asia/Shanghai" || d.timeZone === "UTC", "不支持该时区");
  check([1, 2, 3, 4].includes(d.step) && ["1w", "1m", "3m", "6m", "12m"].includes(d.term));
  check(
    typeof d.blind === "boolean" &&
      typeof d.allowPartial === "boolean" &&
      Array.isArray(d.groups) &&
      d.groups.length <= 32,
  );
  check(
    [d.name, d.date, d.time, d.market, d.universe, d.query].every(
      (x) => typeof x === "string" && x.length <= 256,
    ) && d.name.length <= 80,
  );
  const seen = new Set<string>();
  for (const g of d.groups) {
    check(
      g &&
        typeof g.id === "string" &&
        /^[a-z0-9-]{1,80}$/.test(g.id) &&
        Number.isSafeInteger(g.version) &&
        g.version > 0,
    );
    check([g.cash, g.tax, g.fee, g.slippage].every((x) => typeof x === "string" && x.length <= 64));
    const key = g.id + "@" + g.version;
    check(!seen.has(key), "请勿重复选择同一策略版本");
    seen.add(key);
  }
}
function settings(g: Allocation) {
  check(/^\d{1,14}(?:\.\d{1,8})?$/.test(g.cash) && new Decimal(g.cash).gt(0), "请输入有效本金");
  check(
    [g.fee, g.tax, g.slippage].every((x) => /^\d{1,2}(?:\.\d{1,8})?$/.test(x)) &&
      new Decimal(g.fee).plus(g.tax).lt(100),
    "费率、卖出税率与滑点必须明确填写，费税合计小于 100%",
  );
  const rate = (v: string) => new Decimal(v).div(100).toFixed();
  return {
    strategy: "catalog:" + g.id + "@" + g.version,
    cash: g.cash,
    model: {
      version: "sample-v1",
      amountPrecision: 40,
      market: "CN-SH",
      currency: "CNY",
      feeRate: rate(g.fee),
      sellTaxRate: rate(g.tax),
      slippage: rate(g.slippage),
    } as const,
  };
}
function sampleInputs(d: Draft) {
  check(
    d.market === "CN-SH" && (d.universe === "sample" || d.universe === "sample-gaps"),
    "真实数据缺少授权和发布时间证据，仅支持沪市合成样本",
  );
  try {
    sampleWindow(d);
  } catch {
    throw new ApiBadRequestError("数据不足，起点须有两日预热和至少一个后续完整交易日");
  }
  const request = { t0: sampleInstant(d), term: d.term, allowPartial: d.allowPartial, warmup: 2 };
  return { source: d.universe === "sample-gaps" ? experimentGapSample : experimentSample, request };
}

function inspectCoverage(d: Draft, { source, request }: ReturnType<typeof sampleInputs>): Coverage {
  // Inspect warmup even when the user has not yet allowed a shorter horizon.
  const history = inspectHistory(source, { ...request, allowPartial: true });
  const start = history.quality.warmupStart;
  const end = history.window.start;
  const missing = new Set(history.gaps.map((gap) => gap.id));
  const eligible = history.eligible.filter((id) => !missing.has(id));
  check(start && eligible.length, "没有可评估的标的，请更换样本或起点");
  const gaps = history.gaps.map(({ id, reason }) => ({
    id,
    reason: reason === "missing complete warmup" ? "缺少完整的两日预热日线" : "历史数据不可评估",
  }));
  const token = digest([
    d.id,
    d.market,
    d.universe,
    source.source,
    source.version,
    source.calendarVersion,
    request.t0,
    request.term,
    history.window,
    start,
    eligible,
    history.gaps,
  ]);
  check(
    d.coverageToken === undefined || (gaps.length && d.coverageToken === token),
    "覆盖确认已失效，请重新核对样本",
  );
  return { token, start, end, eligible, gaps };
}

function acceptedInputs(d: Draft) {
  const inputs = sampleInputs(d);
  // Keep the original sample request and snapshot byte-for-byte compatible.
  if (d.universe === "sample") {
    check(d.coverageToken === undefined, "覆盖确认已失效，请重新核对样本");
    return { ...inputs, coverage: undefined };
  }
  const coverage = inspectCoverage(d, inputs);
  if (!coverage.gaps.length) return { ...inputs, coverage: undefined };
  check(d.coverageToken !== undefined, "请核对覆盖缺口并明确选择按剩余集合运行");
  const exclude = [...new Set(coverage.gaps.map((gap) => gap.id))];
  return { source: inputs.source, request: { ...inputs.request, exclude }, coverage };
}

function prepare(db: DatabaseSync, d: Draft) {
  const { source, request, coverage } = acceptedInputs(d);
  check(d.name.trim() && d.groups.length, "请填写实验名并选择策略");
  const result = (() => {
    try {
      return previewSnapshot(source, request);
    } catch {
      throw new ApiBadRequestError("数据覆盖不足，请调整区间或明确允许部分区间");
    }
  })();
  const { id, snapshot } = result;
  const visible = snapshot.view(request.t0, 2);
  const catalog = readCatalog(db);
  const allocations = d.groups.map(settings);
  const groups = allocations.map((group) => {
    const method = resolveMethod(db, group.strategy);
    for (const kind of packageKinds) {
      const pkg = catalog.packages.find((p) => p.id === method.slots[kind].id);
      check(pkg && !pkg.archived, method.name + " 的策略包已归档或不可用，请重新选择并预览");
    }
    const plan = (() => {
      try {
        return previewMethod(snapshot, group, method).plan;
      } catch {
        throw new ApiBadRequestError(method.name + " 策略执行失败，请检查版本与规则");
      }
    })();
    let invested = new Decimal(0);
    const rows = plan.candidates.map((c) => {
      const [prior, last] = visible[c.instrumentId].series;
      const quantity = plan.targets?.find((t) => t.instrumentId === c.instrumentId)?.quantity ?? 0;
      const amount = new Decimal(last.close).times(quantity);
      invested = invested.plus(amount);
      const decision = c.rank
        ? quantity
          ? "入选，计划下一可交易开盘尝试成交"
          : "通过筛选，排名未入选"
        : c.reason;
      const gain = new Decimal(last.close).div(prior.close).minus(1).times(100).toFixed(2);
      const reason =
        decision +
        " · 前收 " +
        prior.close +
        "，最低 " +
        last.low +
        "，日涨幅 " +
        gain +
        "%" +
        (c.rank ? "，第 " + c.rank + " 名" : "");
      return {
        symbol: c.instrumentId,
        reason,
        quantity,
        close: last.close,
        publicAt: last.date + "T15:00:00+08:00",
        weight: amount.div(group.cash).times(100).toFixed(4),
      };
    });
    check(
      invested
        .times(new Decimal(1).plus(group.model.feeRate))
        .times(new Decimal(1).plus(group.model.slippage))
        .lte(group.cash),
      method.name + " 本金不足以按起点收盘估算完成目标，请调整本金或股数",
    );
    const message = invested.gt(0)
      ? "按起点收盘价估算，尚未成交"
      : rows.some((row) => row.reason.startsWith("买入未触发"))
        ? "无买入信号，保留现金"
        : "无候选，保留现金";
    return {
      method,
      rows,
      cashWeight: new Decimal(1).minus(invested.div(group.cash)).times(100).toFixed(4),
      message,
    };
  });
  const fingerprint = digest([{ ...d, step: 2 }, id, groups, allocations.map((g) => g.model)]);
  return {
    preview: { fingerprint, snapshot: id, window: snapshot.window, groups, ...(coverage && { coverage }) },
    source,
    request,
    allocations,
  };
}

type Stored = { draft: string; receipt: string | null; updated_at: string; revision: number };
function hydrate(db: DatabaseSync, row: Stored): Experiment {
  const draft: Draft = { ...JSON.parse(row.draft), revision: row.revision };
  const entry: Experiment = { draft, updatedAt: row.updated_at, status: "草稿", runs: [] };
  const seen = replaySeen(db, draft.id);
  if (seen) entry.seen = seen;
  if (!row.receipt) return entry;
  const { ids, preview } = JSON.parse(row.receipt) as Receipt;
  entry.preview = preview;
  for (const id of ids) {
    try {
      const { book, date, revision } = readResearch(db, id);
      entry.runs.push({
        id,
        date,
        revision,
        cash: book.cash,
        netAsset: book.netAsset,
        holdings: Object.keys(book.holdings).length,
      });
    } catch {
      entry.status = "失败";
      entry.failure = "未能读取已保存的组合进度。请检查账本后重新打开，不会自动推进。";
      return entry;
    }
  }
  entry.status = entry.runs.every((r) => r.revision === 0)
    ? "未开始"
    : entry.runs.every((r) => r.revision === preview.window.dates.length)
      ? "完成"
      : "暂停";
  const summary = replaySummary(db, draft.id);
  if (summary) {
    const { group, view } = summary;
    const date = view === 0 ? preview.window.start : preview.window.dates[view - 1];
    if (date && view <= entry.runs[group]?.revision) entry.lastView = { group, date };
  }
  const failure = summary?.failure;
  if (failure) {
    entry.status = "失败";
    entry.failure = failure;
  }
  return entry;
}
export function listExperiments(db: DatabaseSync) {
  db.exec("begin");
  try {
    const rows = db.prepare("select * from strategy_experiments order by updated_at desc,rowid desc").all();
    return rows.map((row) => hydrate(db, row as Stored));
  } finally {
    db.exec("rollback");
  }
}

export function writeExperiment(db: DatabaseSync, input: unknown): Experiment | Preview | Coverage {
  check(input && typeof input === "object");
  check(!("exclude" in input || "excluded" in input), "不能指定排除标的");
  const { action, draft: d, fingerprint } = input as Record<string, unknown>;
  validDraft(d);
  if (action === "coverage") return inspectCoverage(d, sampleInputs(d));
  check(action === "save" || action === "preview" || action === "confirm");
  return withSqliteTransaction(db, () => {
    const previous = db.prepare("select * from strategy_experiments where id=?").get(d.id) as
      | Stored
      | undefined;
    if (previous && JSON.parse(previous.draft).copiedFrom !== d.copiedFrom) conflict();
    const signature = digest([d, fingerprint]);
    if (previous?.receipt) {
      if (action !== "confirm" || JSON.parse(previous.receipt).signature !== signature) conflict();
      return hydrate(db, previous);
    }
    if ((previous?.revision ?? 0) !== d.revision) conflict();
    let receipt: Receipt | null = null;
    if (action === "save" && d.coverageToken !== undefined) acceptedInputs(d);
    if (action !== "save") {
      const { preview, source, request, allocations } = prepare(db, d);
      if (action === "preview") return preview;
      check(d.step === 4 && preview.fingerprint === fingerprint, "预览已失效，请返回第二步重新预览");
      const locked = lockSnapshot(db, source, request);
      check(locked.id === preview.snapshot, "快照已变更，请重新预览");
      const ids = initializeRuns(db, d.id, locked.id, { groups: allocations });
      receipt = { signature, preview, ids };
    }
    const row = {
      draft: JSON.stringify(d),
      revision: d.revision + 1,
      receipt: receipt ? JSON.stringify(receipt) : null,
      updated_at: new Date().toISOString(),
    };
    db.prepare(
      previous
        ? "update strategy_experiments set draft=?,revision=?,receipt=?,updated_at=? where id=?"
        : "insert into strategy_experiments(draft,revision,receipt,updated_at,id) values(?,?,?,?,?)",
    ).run(row.draft, row.revision, row.receipt, row.updated_at, d.id);
    if (!previous && d.copiedFrom) inheritReplaySeen(db, d.copiedFrom, d.id);
    return hydrate(db, row);
  });
}
