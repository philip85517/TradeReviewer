"use client";

import { useState, type ReactNode } from "react";
import Decimal from "decimal.js";
import type { StatisticsMember, StatisticsReport, StatisticsSelection } from "../../lib/library-statistics";
import { InfoPopover } from "../simulation-library/info-popover";
import { formatMoney } from "../../lib/simulation-library/format";
import { displayMoneyValue, formatLibraryMoney, formatLibraryNumber } from "./library-money";
import styles from "./statistics-panel.module.css";

export type StatisticsPanelProps = {
  report: StatisticsReport;
  searching?: boolean;
  onSelect: (selection: StatisticsSelection) => void;
  onOpen: (member: StatisticsMember, button: HTMLButtonElement) => void;
};

const RATE_BUCKETS = ["亏损 > 5%", "亏损 0–5%", "持平", "盈利 0–5%", "盈利 > 5%"];
const AMOUNT_BUCKETS = ["亏损 > 100", "亏损 0–100", "持平", "盈利 0–100", "盈利 > 100"];
const axisAmount = (value: number) => Math.abs(value) < 10000 ? decimal.format(displayMoneyValue(value)) :
  formatMoney({state: "known", value: {amount: String(value), currency: ""}}).display.replace(/^\+/, "");
const decimal = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
const percent = (value: number | null) => value === null ? "—" : `${value.toFixed(2)}%`;
const sign = (value: string | number | null) => {
  const amount = displayMoneyValue(Number(value));
  return amount > 0 ? styles.positive : amount < 0 ? styles.negative : "";
};

function Amount({value, currency, fee = false}: {value: string | null; currency: string | null; fee?: boolean}) {
  const [dismissed, setDismissed] = useState(false);
  if (value === null || value.trim() === "" || !currency?.trim()) return <>—</>;
  let amount: Decimal;
  try {
    amount = new Decimal(value);
  } catch {
    return <>—</>;
  }
  if (!amount.isFinite()) return <>—</>;
  const full = fee ? formatLibraryNumber(value) + " " + currency.trim() : formatLibraryMoney(value, currency);
  const formatted = formatMoney({state: "known", value: {amount: value, currency: currency.trim()}});
  if (amount.abs().lt(10000)) return <>{full}</>;
  const compact = fee ? formatted.display.replace(/^\+/, "") + " " + currency :
    formatted.display.replace(/^([+-])/, (_, sign) => sign + (currency === "CNY" ? "¥" : currency === "HKD" ? "HK$" : currency === "USD" ? "$" : currency));
  return <span className={styles.compact} tabIndex={0} aria-label={formatted.fullValue}
    data-full={full} data-long={compact.length > 9 || undefined} data-dismissed={dismissed || undefined}
    onFocus={() => setDismissed(false)} onMouseEnter={() => setDismissed(false)}
    onKeyDown={event => { if (event.key === "Escape") setDismissed(true); }}
    onCopy={event => { event.preventDefault(); event.clipboardData.setData("text/plain", fee ? full : formatted.fullValue); }}>
    {compact}
  </span>;
}

function Metric({ label, value, detail, tone, children }: {
  label: string; value: ReactNode; detail?: string; tone?: string; children?: ReactNode;
}) {
  return (
    <article className={styles.metric} aria-label={label}>
      <div className={styles.metricLabel}>{label}{children}</div>
      <strong className={`${styles.metricValue} ${tone ?? ""}`} data-money={typeof value !== "string" || undefined}>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

function Summary({report: r}: { report: StatisticsReport }) {
  const sim = r.mode === "simulation";
  const money = (v: string | null) => <Amount value={v} currency={r.currency} />;
  const fee = <Amount value={r.fees} currency={r.currency} fee />;
  const mixed = !r.currency && r.computed > 0;
  const averages = <>
    <Metric label="平均盈利" value={money(r.averageWin)} tone={sign(r.averageWin)} />
    <Metric label="平均亏损" value={money(r.averageLoss)} tone={sign(r.averageLoss)} />
  </>;
  return <>
    <div className={styles.metricGrid} data-currency={r.currency}>
      {sim ? <Metric label="练习总数" value={String(r.total)} /> :
        <Metric label="有效回合" value={String(r.computed)} detail={`已平仓 ${r.total} · 未平仓 ${r.open}`} />}
      {sim && <Metric label={`可计算样本（未知 ${r.total - r.computed}）`} value={String(r.computed)} />}
      <Metric label="累计净盈亏" value={money(r.net)} tone={sign(r.net)}
        detail={mixed ? "混币种，未合并金额" : !r.computed ? "无可计算样本" : !sim && r.total > r.computed ? `另有 ${r.total-r.computed} 个待确认` : undefined}>
        {sim && <InfoPopover belowMetric label="残余估值口径">净额包含扣费前已实现盈亏和残余持仓浮动盈亏，费用只扣一次。存在残余但缺少明确的结束估值时，练习净额未知。无残余时无需估值。</InfoPopover>}
      </Metric>
      <Metric label="胜率" value={percent(r.computed ? r.wins * 100 / r.computed : null)}
        detail={r.computed ? `${r.wins} 盈利 / ${r.computed} 可计算` : undefined}>
        <InfoPopover belowMetric label="胜率口径">净额大于零的{sim ? "练习" : "已平仓回合"}数除以净额可计算的{sim ? "练习" : "已平仓回合"}数。持平计入分母，未知净额排除，分母为零时显示“—”。</InfoPopover>
      </Metric>
      {!sim && averages}
      <Metric label={sim ? "费用（全部样本）" : "费用（已扣除）"} value={fee}
        detail={r.total && !mixed && r.fees === null ? "缺少完整费用明细" : undefined}>
        <InfoPopover belowMetric label="费用口径">{sim ? "所选全部练习的原始成交费用只计一次，不重复扣除内部配对费用。" : "已平仓回合的净额已计入费用。缺少完整的分摊明细时不另行估算费用总额。"}</InfoPopover>
      </Metric>
      {sim && <>
        <Metric label="收益率样本" value={String(r.rated)} detail={r.rated < r.computed ? "缺少有效初始本金的练习已排除" : undefined} />
        {averages}
      </>}
    </div>
    {sim && <div className={styles.methodRow}>
      最差练习回撤 {percent(r.drawdown === null ? null : Number(r.drawdown))}
      <InfoPopover label="最差练习回撤口径">所选练习中，单次练习权益最大回撤的最大值。缺少正初始本金、完整权益路径或一致估值时暂不可计算。</InfoPopover>
      {r.drawdown === null && (!r.total ? "无练习" : `暂不可计算 · 可计算 ${r.riskCount}/${r.total} 练习`)}
    </div>}
  </>;
}

function Trend({ report, searching }: Pick<StatisticsPanelProps, "report" | "searching">) {
  const sim = report.mode === "simulation";
  const emptyLabel = report.computed ? "混币种金额不能合并，请选择单一币种。" :
    report.total ? "当前没有可计算样本，无法绘制趋势。" :
    searching && !report.open ? "当前搜索无匹配" : sim ? "当前范围没有练习" : "当前范围没有已平仓回合";
  const title = sim ? "可计算练习累计净盈亏" : "累计净盈亏趋势";
  const basis = sim ? "练习日期" : "回合平仓日期";
  const points = report.trend.map(p => p.value === null ? null : Number(p.value));
  const known = points.filter((v): v is number => v !== null);
  const min = Math.min(0, ...known);
  const max = Math.max(0, ...known);
  const pad = (max - min || 1) * 0.15;
  const y = (v: number) => 100 * (max + pad - v) / (max - min + 2 * pad);
  const x = (i: number) => points.length === 1 ? 50 : 100 * i / (points.length - 1);
  const step = Math.max(1, Math.ceil((points.length - 1) / 7));
  const labels = [min - pad, 0, max + pad]
    .filter((v, index) => index === 1 || displayMoneyValue(v) !== 0)
    .filter((v, index, values) => values.findIndex(candidate => displayMoneyValue(candidate) === displayMoneyValue(v)) === index)
    // Keep the zero baseline and avoid drawing two captions on top of one
    // another when a very small range rounds to the same display value.
    .filter((v, index, values) => index === 0 || y(v) - y(values[index - 1]) >= 12 || displayMoneyValue(v) === 0 || displayMoneyValue(values[index - 1]) === 0);
  const missing = report.trend.filter(p => p.unknown > 0).map(p => `${p.date}（${p.unknown}）`);
  return <section className={styles.trendCard} aria-label={title}>
    <header>
      <h2>{title}<InfoPopover label="趋势口径">按{basis}累计可计算净额。缺失净额的样本不计入，整期缺失时折线断开。</InfoPopover></h2>
      <p>按{basis} · {report.grain}{report.currency && ` · ${report.currency}`}</p>
    </header>
    {!known.length ? <p className={styles.empty}>{emptyLabel}</p> :
      <div className={styles.chartWrap} role="img" aria-label={`${title}，共 ${known.length} 个可计算点`}>
        {labels.map(v => <span className={styles.tick} style={{top: y(v) + "%"}} key={v} title={decimal.format(displayMoneyValue(v))}>{axisAmount(v)}</span>)}
        <svg className={styles.chart} viewBox="0 0 1000 150" preserveAspectRatio="none" aria-hidden="true">
          <line x2="1000" y1={1.5*y(0)} y2={1.5*y(0)} className={styles.zeroLine} />
          {points.map((v, i) => {
            const prev = points[i - 1];
            return v !== null && prev != null ? <line key={i} x1={10*x(i-1)} y1={1.5*y(prev)} x2={10*x(i)} y2={1.5*y(v)} className={styles.trendLine} /> : null;
          })}
        </svg>
        {report.trend.map(({date, unknown}, i) => {
          const value = points[i];
          const showDate = i === points.length - 1 || (i % step === 0 && i <= points.length - 1 - step);
          return <span key={date} style={{left:x(i)+"%"}} className={styles.datum}>
            {value !== null && <span className={`${styles.point} ${sign(value)}`} style={{top:y(value)+"%"}} title={`${date} · ${decimal.format(displayMoneyValue(value))}`} />}
            {!!unknown && <span className={styles.gap} title={`${date} · ${unknown} 个未知`}>{unknown}</span>}
            {showDate && <span className={styles.chartDate}>{report.grain === "日" ? date.slice(5) : date}</span>}
          </span>;
        })}
      </div>}
    {!!known.length && <div className={styles.chartLegend} aria-label="趋势图例">
      <span><i className={styles.legendKnown} aria-hidden="true" />已知净额</span>
      {!!missing.length && <span><i className={styles.legendPending} aria-hidden="true" />待确认数量（净额未知）</span>}
    </div>}
    {!!missing.length && <p className={styles.chartNote}>
      {sim ? "净额未知" : "净额待确认"} · {missing.join("、")}。仅累计已知净额，整期未知时断线。
    </p>}
  </section>;
}

export function StatisticsPanel({ report, searching, onSelect, onOpen }: StatisticsPanelProps) {
  const sim = report.mode === "simulation";
  const unit = sim ? "练习" : "回合";
  const {metric, bucket, page} = report.selection;
  const labels = metric === "rate" ? RATE_BUCKETS : AMOUNT_BUCKETS;
  const denominator = report.counts.reduce((a, b) => a + b, 0);
  const maxCount = Math.max(...report.counts);
  const emptyReason = !report.computed ? "暂无可计算样本" :
    metric === "amount" ? "混币种金额不能合并" :
      sim ? "缺少有效初始本金，切换到金额可查看分布" : "缺少有效投入金额，切换到金额可查看分布";
  return (
    <section className={`${styles.panel} ${sim ? styles.simulation : styles.live}`} aria-label="当前统计" data-stat-panel={report.mode}>
      <Summary report={report} />
      <Trend report={report} searching={searching} />
      <section className={styles.distribution} aria-label="收益分布">
        <header className={styles.distributionHeader}>
          <h2>收益分布</h2>
          <div className={styles.segmented} role="group" aria-label="分布量纲">
            {(["rate", "amount"] as const).map(key => <button type="button" key={key}
              className={metric === key ? styles.active : ""} aria-pressed={metric === key}
              onClick={() => { if (metric !== key) onSelect({ metric: key, bucket: null, page: 1 }); }}>
              {key === "rate" ? "收益率" : "金额"}
            </button>)}
          </div>
          <InfoPopover label="分布口径">每个可计算{unit}只进入一个区间。持平单列，正负边界值均归入靠近零的区间。占比以当前量纲的可计算{unit}数为分母。</InfoPopover>
        </header>
        <p role="status">当前范围 · {report.total} 个{unit}中有 {denominator} 个可计算{metric === "rate" ? "收益率" : "金额"}{metric === "amount" && report.currency && ` · ${report.currency}`}
          {!!denominator && (bucket === null ? " · 点击区间查看下方样本" : ` · 已选${labels[bucket]}，下方显示 ${report.counts[bucket]} 个${unit}`)}</p>
        {!denominator ? <p className={styles.empty}>{emptyReason}</p> :
          <div className={styles.distributionRows}>
            <div className={styles.axis}><span><span>0</span>{unit}数<span>{maxCount}</span></span></div>
            {labels.map((label, index) => {
              const count = report.counts[index];
              const selected = bucket === index;
              return <button key={label} type="button" data-stat-bucket={index} aria-pressed={selected}
                className={`${styles.bucketRow} ${selected ? styles.selected : ""}`}
                onClick={() => onSelect({metric, bucket: selected ? null : index, page: 1})}>
                <span className={index < 2 ? styles.negative : index > 2 ? styles.positive : ""}>{label}</span>
                <span>{!!count && <span className={`${styles.bar} ${index < 2 ? styles.negative : index > 2 ? styles.positive : ""}`} style={{ width: `${count / maxCount * 100}%` }} />}</span>
                <strong>{count}</strong><span>{percent(count * 100 / denominator)}</span>
              </button>;
            })}
          </div>}
      </section>
      {bucket !== null && !!denominator && <section className={styles.members} aria-label="分布成员">
        <header><strong>{labels[bucket]} · {report.counts[bucket]} 个{unit}</strong></header>
        <div className={styles.memberTableWrap}>
          <table>
            <thead><tr><th>{sim ? "练习日期" : "平仓日期"}</th><th>标的</th><th>净盈亏{report.currency && `（${report.currency}）`}</th><th>收益率</th><th>操作</th></tr></thead>
            <tbody>{!report.members.length ? <tr><td colSpan={5}>该区间暂无可用样本</td></tr> :
              report.members.map(member => <tr key={member.id}>
                <td>{member.date}</td>
                <td>{member.name}<small>{member.symbol}</small></td>
                <td className={sign(member.net)}><Amount value={member.net} currency={member.currency} /></td>
                <td>{percent(member.rate === null ? null : Number(member.rate))}</td>
                <td><button type="button" id={sim ? `practice-row-stat-${member.id}` : undefined}
                  className={styles.openButton} data-stat-member={member.id}
                  data-library-focus={!sim ? `stats:${member.id}` : undefined} onClick={event => onOpen(member, event.currentTarget)}>
                  {sim ? "查看练习" : "进入复盘"} →
                </button></td>
              </tr>)}</tbody>
          </table>
        </div>
        {report.pageCount > 1 && <footer className={styles.pagination}>
          <span>第 {page} / {report.pageCount} 页</span>
          <button type="button" onClick={() => onSelect({...report.selection, page: page - 1})} disabled={page <= 1}>上一页</button>
          <button type="button" onClick={() => onSelect({...report.selection, page: page + 1})} disabled={page >= report.pageCount}>下一页</button>
        </footer>}
      </section>}
    </section>
  );
}
