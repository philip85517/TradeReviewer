import { reasons } from "./order-reasons";
import { coverageBias } from "./experiment-coverage";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { ReplayDay } from "../../lib/contracts/strategy-replay";
import type { StrategyResults } from "../../lib/strategy/strategy-results";

export function timeline(days: ReplayDay[], group: number, filter: string) {
  return days.flatMap(({ date, revision, book, plan, pendingReason }, i) => {
    const row = (symbol: string, detail: string) => ({ group, date, revision, symbol, detail });
    const closing =
      plan.targets?.length === 0
        ? Object.keys(book.holdings).map((instrumentId) => ({ instrumentId, quantity: 0, weight: undefined }))
        : plan.targets;
    return [
      ...(!i
        ? []
        : book.fills.map((f, event) => ({
            ...row(
              f.instrumentId,
              (f.side === "buy" ? "买入" : "卖出") +
                " " +
                f.instrumentId +
                " × " +
                f.quantity +
                " · ¥" +
                f.price,
            ),
            event,
          }))),
      ...(!i
        ? []
        : book.orders
            .filter((o) => o.status === "expired")
            .map((o) =>
              row(
                o.instrumentId,
                o.instrumentId + " 未成交 · " + (reasons[o.reason ?? ""] ?? o.reason ?? "原因未记录"),
              ),
            )),
      ...(!i
        ? []
        : book.events.map((e) =>
            row(
              String(e.instrumentId ?? ""),
              e.instrumentId +
                " · " +
                (e.type === "expired"
                  ? "未成交 · " + (reasons[String(e.reason)] ?? e.reason)
                  : e.type === "split"
                    ? "拆股 × " + e.factor
                    : "分红 ¥" + e.amount),
            ),
          )),
      ...(i === days.length - 1
        ? (closing ?? []).map((t) =>
            row(
              t.instrumentId,
              t.instrumentId +
                " 目标 " +
                (t.quantity != null ? t.quantity + " 股" : "权重 " + t.weight) +
                (pendingReason ? " · 到期未执行，区间结束" : " · 待下个交易日执行"),
            ),
          )
        : []),
    ].filter((e) => !filter || e.symbol === filter);
  });
}

type CsvValue = string | number | null | undefined;
function escapeCell(value: CsvValue) {
  const raw = String(value ?? "");
  const safe = /^\s*[=+@-]/.test(raw) && !/^[-+]?\d+(\.\d+)?$/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export type ReportGroup = {
  index: number;
  name: string;
  days: ReplayDay[];
  result: StrategyResults;
  reason: string;
  rank?: number | null;
  rebased?: (string | null)[];
};
export function exportReport(
  item: Experiment,
  groups: ReportGroup[],
  cutoff: string,
  filter: string,
  mode: string,
) {
  const rows: CsvValue[][] = [
    [
      "实验ID",
      "实验",
      "组合",
      "策略ID",
      "版本",
      "快照",
      "市场",
      "币种",
      "时区",
      "口径",
      "数据质量",
      "截止R",
      "起始收盘",
      "结束收盘",
      "标的筛选",
      "视图",
      "本金",
      "费率%",
      "卖税%",
      "滑点%",
      "状态",
      "日期",
      "类别",
      "标的",
      "字段",
      "值",
      "单位",
    ],
  ];
  const { draft, preview } = item;
  for (const { index, name, days, result: r, reason, rank, rebased } of groups) {
    const a = draft.groups[index],
      end = days.at(-1)?.date;
    const prefix = [
      draft.id,
      draft.name,
      name,
      a.id,
      a.version,
      preview!.snapshot,
      draft.market,
      "CNY",
      draft.timeZone ?? "Asia/Shanghai",
      "sample-v1 · 次日开盘 · 收盘计价 · 原始十进制 · 空值不可计算" +
        (days[0]?.amountPrecision === 40 ? " · 金额运算 40 位有效数字" : ""),
      "合成样本 · " +
        (preview!.window.partial ? "部分覆盖" : "完整窗口") +
        coverageBias(preview!.coverage) +
        (preview!.coverage
          ? " · 仅 " +
            preview!.coverage.eligible.join("、") +
            " · " +
            preview!.coverage.gaps.map((g) => g.id + " " + g.reason).join("、")
          : ""),
      cutoff,
      days[0]?.date,
      end,
      filter || "全部",
      mode,
      a.cash,
      a.fee,
      a.tax,
      a.slippage,
      reason || "有效",
    ];
    function add(
      date: string | undefined,
      type: string,
      symbol: string,
      label: string,
      value: CsvValue,
      unit = "元",
    ) {
      rows.push([...prefix, date, type, symbol, label, value, unit]);
    }
    if (rebased && !rebased.length) {
      add(cutoff, "比较", "", "不可比原因", reason, "");
      continue;
    }
    if (rebased) add(end, "区间", "", "排名", rank, "名次");
    for (const [key, v] of Object.entries({
      起始净资产: r.baseAsset,
      净资产变动: r.pnl,
      费用含税: r.fees,
      滑点已含在成交价: r.slippage,
      已实现: r.realized,
      起始浮盈: r.baseUnrealized,
      期末浮盈: r.unrealized,
      闭合回合净额: r.closedPnl,
      现金贡献: r.cashContribution,
    }))
      add(end, "区间", "", key, v);
    for (const [key, v] of Object.entries({
      区间收益: r.returnPct,
      历史峰值最大回撤: rebased?.length === 1 ? null : r.maxDrawdownPct,
      单边换手: r.turnoverPct,
      胜率: r.winRatePct,
    }))
      add(end, "区间", "", key, v, "%");
    for (const [key, v] of Object.entries({
      成交: r.fillCount,
      调仓: r.rebalanceCount,
      平仓回合: r.closedRounds,
    }))
      add(end, "区间", "", key, v, "次");
    for (const c of r.contributions.filter((c) => !filter || filter === c.instrumentId)) {
      add(end, "贡献", c.instrumentId, "净贡献", c.net);
      add(end, "贡献", c.instrumentId, "费用含税", c.fees);
    }
    r.days.forEach((d, i) => {
      const { date } = d;
      add(date, "账本", "", "净资产", d.netAsset);
      add(date, "账本", "", "现金", d.cash);
      add(date, "账本", "", "市值", d.marketValue);
      add(date, "账本", "", "单位净值", d.nav, "倍");
      if (rebased) add(date, "账本", "", "比较净值", rebased[i], "倍");
      for (const [key, v] of Object.entries({
        回撤: d.drawdownPct,
        换手: d.turnoverPct,
        现金占比: d.cashPct,
        仓位: d.positionPct,
        累计收益: d.returnPct,
      }))
        add(date, "账本", "", key, v, "%");
      for (const w of d.weights.filter((w) => !filter || filter === w.instrumentId)) {
        add(date, "仓位", w.instrumentId, "实际", w.actualPct, "%");
        add(date, "仓位", w.instrumentId, "目标", w.targetPct, "%");
        add(date, "仓位", w.instrumentId, "实际减目标", w.deviationPct, "百分点");
        add(date, "仓位", w.instrumentId, "沿用估值", w.staleDays, "日");
      }
      if (i)
        for (const f of days[i].book.fills.filter((f) => !filter || f.instrumentId === filter)) {
          for (const [key, v] of Object.entries({
            成交金额: f.amount,
            价格: f.price,
            数量: f.quantity,
            佣金: f.fee,
            税: f.tax,
            滑点: f.slippageCost,
          }))
            add(
              date,
              f.side === "buy" ? "买入" : "卖出",
              f.instrumentId,
              key,
              v,
              key === "数量" ? "股" : "元",
            );
        }
    });
    for (const e of timeline(days, index, filter)) add(e.date, "事件", e.symbol, "说明", e.detail, "");
  }
  return "\ufeff" + rows.map((row) => row.map(escapeCell).join(",")).join("\r\n") + "\r\n";
}
