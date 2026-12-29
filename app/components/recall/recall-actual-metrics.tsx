import Decimal from "decimal.js";
import { useState } from "react";
import { formatEvidenceAmount } from "../home/evidence-amount";
import type { RecallActualMetricKey, RecallActualMetrics } from "../../lib/recall/actual-metrics";
import type { RecallPhase } from "../../lib/recall/types";
import "./recall-actual-metrics.css";

type Metric = RecallActualMetrics["metrics"][keyof RecallActualMetrics["metrics"]];
const reasons: Record<string, string> = {
  "pre-entry": "成交尚未揭示", "missing-fees": "费用待补齐", "unknown-fees": "费用待补齐",
  "missing-cost": "成本待补齐", "unknown-cost": "成本待补齐", "missing-quantity": "数量待核对",
  "missing-mark": "缺少同口径估值", "missing-price-basis": "价格口径未确认",
  "price-basis-mismatch": "价格口径不同", "currency-mismatch": "币种不同，尚未换算",
  "missing-initial-risk-baseline": "初始风险未记录", "multiple-opening-decisions": "多次建仓，基准待确认",
  "open-position": "尚未平仓", "missing-plan": "原计划未记录", "missing-plan-quantity": "计划数量未记录",
  "missing-plan-entry": "计划入场未记录", "no-exits": "尚无已揭示退出",
  "episode-open": "尚未平仓", "missing-visible-raw-mark": "缺少同口径估值",
  "multiple-opening-decisions-require-prior-episode-budget": "多次建仓，基准待确认",
  "no-visible-executions": "尚无已揭示成交", "incomparable-plan": "原计划缺失或口径不同",
  "unknown-quantity": "数量待核对", "unknown-direction": "方向待核对",
  "inventory-allocation-unavailable": "期初持仓费用分摊待核对", "execution-scope-mismatch": "成交范围不一致",
  "unsupported-currency-precision": "币种精度待确认", "missing-opening-decision": "建仓决策归属待确认",
};
export function formatRecallActualMetricValue(metric: Metric): string {
  if (metric.value === null) return reasons[metric.reason ?? ""] ?? "待核算 · 来源不完整";
  if (metric.unit === "money") return `${formatEvidenceAmount(metric.value)}${metric.currency ? ` ${metric.currency}` : ""}`;
  const value = new Decimal(metric.value);
  const shown = metric.unit === "ratio" ? value.mul(100) : value;
  const rounded = shown.toSignificantDigits(8);
  const unit = metric.unit === "ratio" ? "%" : metric.unit === "R" ? "R" : metric.currency ? ` ${metric.currency}` : "";
  return `${rounded.eq(shown) ? "" : "≈"}${rounded.toFixed()}${unit}`;
}

const pnlKeys = new Set<RecallActualMetricKey>(["realizedGross", "realizedNet", "unrealizedGross", "netPnl"]);

function MetricItem({ label, metric, pnl = false }: { label: string; metric: Metric; pnl?: boolean }) {
  const currency = metric.currency ? ` ${metric.currency}` : "";
  const missing = metric.value === null;
  const title = missing ? metric.reason ?? undefined : undefined;
  let text: string;
  let tone: "positive" | "negative" | "zero" | undefined;
  if (pnl && metric.value !== null) {
    // Derive the sign from the same rounded readout, including sub-cent losses.
    const amount = formatEvidenceAmount(metric.value);
    tone = amount === "0.00" || amount === "-0.00" ? "zero" : amount.startsWith("-") ? "negative" : "positive";
    text = (tone === "zero" ? "0.00" : tone === "positive" ? "+" + amount : amount) + currency;
  } else {
    text = formatRecallActualMetricValue(metric);
  }
  // The smaller desktop sidebar column fits 14 monospace characters at 14px.
  const needsPrecision = metric.value !== null && (metric.unit === "money"
    ? new Decimal(metric.value).decimalPlaces() > 2
    : text.startsWith("≈"));
  const exact = metric.value === null ? "" : metric.unit === "ratio"
    ? new Decimal(metric.value).mul(100).toFixed() + "%"
    : metric.value + (metric.unit === "R" ? "R" : currency);
  return <div className={tone && text.length > 14 ? "recall-actual-wide" : undefined}>
    <dt>{label}</dt>
    <dd><span className={missing ? "recall-actual-missing" : undefined} data-pnl={tone} title={title}>
      {exact && needsPrecision
        ? <ExactMetricValue key={exact} display={text} exact={exact} />
        : text}
    </span></dd>
  </div>;
}

function Denominator({ amount, currency }: { amount: string; currency: string }) {
  const display = `${formatEvidenceAmount(amount)} ${currency}`;
  return new Decimal(amount).decimalPlaces() > 2
    ? <ExactMetricValue key={amount} display={display} exact={`${amount} ${currency}`} />
    : display;
}

function ExactMetricValue({ display, exact }: { display: string; exact: string }) {
  const [expanded, setExpanded] = useState(false);
  return <button
    type="button"
    className="recall-actual-precision-toggle"
    title={expanded ? "点击收起" : "点击查看完整精度"}
    aria-label={`${expanded ? "收起完整精度" : "查看完整精度"}：${expanded ? exact : display}`}
    aria-expanded={expanded}
    onClick={() => setExpanded(value => !value)}
    onKeyDown={event => {
      if (event.key === "Escape" && expanded) {
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
      }
    }}
  >{expanded ? exact : display}</button>;
}

export type RecallActualMetricsPanelProps = {
  metrics: RecallActualMetrics | null;
  phase: RecallPhase;
  retained?: boolean;
  /** Market-local time of the completed candle used for the live mark. */
  markTime?: string;
  /** Show only the trusted headline values; the complete metric set stays in details. */
  compact?: boolean;
};

export function RecallActualMetricsPanel({ metrics, phase, retained = false, compact = false, markTime }: RecallActualMetricsPanelProps) {
  if (phase === "pre-entry") return null;
  const sectionClassName = compact ? "recall-actual-metrics recall-actual-metrics--compact" : "recall-actual-metrics";
  if (!metrics) return <section className={sectionClassName} aria-label="实际结果"><h3>实际结果</h3><p>该快照未留存统计口径；请新建快照以记录当前结果。</p></section>;
  const episodeOpen = metrics.metrics.netPnl.value === null && metrics.metrics.netPnl.reason === "episode-open";
  const showMark = !retained && markTime && (phase === "holding" || episodeOpen)
    && metrics.metrics.unrealizedGross.value !== null && metrics.metrics.remainingQuantity.value !== "0";
  const keys = compact
    ? phase === "holding"
      ? ["remainingQuantity", "realizedNet", "unrealizedGross"] as const
      : episodeOpen
        ? ["realizedNet", "unrealizedGross", "netPnl", "actualR"] as const
        : ["netPnl", "actualR"] as const
    : phase === "holding"
      ? ["remainingQuantity", "averageEntryPrice", "realizedNet", "unrealizedGross"] as const
      : episodeOpen
        ? ["remainingQuantity", "averageEntryPrice", "weightedExitPrice", "realizedNet", "unrealizedGross", "netPnl", "actualR"] as const
        : ["averageEntryPrice", "weightedExitPrice", "netPnl", "actualR"] as const;
  const labels: Record<RecallActualMetricKey, string> = {
    remainingQuantity: "剩余数量", averageEntryPrice: "实际入场均价", weightedExitPrice: "加权退出均价",
    realizedGross: "已实现毛盈亏", realizedNet: "已实现净盈亏", unrealizedGross: "持仓浮盈亏（未扣费）",
    remainingEntryFee: "剩余入场费用", totalFees: "已揭示费用", netPnl: "回合净盈亏", actualR: "实际 R",
    entryPriceDeviation: "入场偏差（正值更不利）", quantityDeviation: "初始执行量偏差", targetRealization: "目标利润兑现（净／毛）",
  };
  const item = (key: RecallActualMetricKey) =>
    <MetricItem key={key} label={labels[key]} metric={metrics.metrics[key]} pnl={pnlKeys.has(key)} />;
  return <section className={sectionClassName} aria-label="实际结果">
    <h3>{phase === "holding" ? "当前执行" : "实际结果"}</h3>
    <p>{showMark ? `已知成交 · 原币 · 浮盈亏估值 ${markTime}` : retained ? "留存版本 · 原币口径" : "按当前已知成交计算 · 原币口径"}</p>
    <dl>{keys.map(item)}</dl>
    {metrics.denominator && <p className="recall-actual-risk">{metrics.denominator.method === "fixed-budget" ? "预算 R" : "价格风险 R"} · 冻结分母 <Denominator amount={metrics.denominator.amount} currency={metrics.denominator.currency} /></p>}
    <details><summary>费用、计划偏差与退出明细</summary>
      <dl>{(["realizedGross", "totalFees", "remainingEntryFee", "entryPriceDeviation", "quantityDeviation", "targetRealization"] as const).map(item)}</dl>
      {metrics.exitAllocations.map((exit, index) => <div className="recall-actual-exit" key={exit.executionId}>
        <strong>退出 {index + 1} · 数量 {exit.quantity}</strong>
        <dl>
          <MetricItem label="分配入场费" metric={exit.entryFee} />
          <MetricItem label="本次退出费" metric={exit.exitFee} />
          <MetricItem label="本次净盈亏" metric={exit.netPnl} pnl />
        </dl>
      </div>)}
      <p className="recall-actual-source">口径 {metrics.methodVersion} · 文档修订 {metrics.source.documentRevision}。盈亏不自动评价执行质量。</p>
    </details>
  </section>;
}
