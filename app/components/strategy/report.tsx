import { moveSegmentFocus } from "./segment-keys";
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import Decimal from "decimal.js";
import type { Method } from "../../lib/contracts/strategy-catalog";
import { coverageBias } from "./experiment-coverage";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { ReplayLocation, ResultSnapshot } from "../../lib/contracts/strategy-replay";
import { buildStrategyResults, type StrategyResults } from "../../lib/strategy/strategy-results";
import { MetricCard } from "./metric-card";
import { amount, compactAmount } from "./replay-amount";
import { exportReport, timeline, type ReportGroup } from "./report-data";
import { comparisonReadings, ReportChart, type Line } from "./report-chart";
import { ComparisonScope, GroupName, pairOptions, comparisonRates, comparisonReport, comparisonValue, ComparisonTable, ComparisonSummary, ComparisonMetricsHeading } from "./comparison";
import { reportPercent as fmt } from "./report-percent";
import { useResizeFocus } from "./use-resize-focus";
import { comparisonScope, comparisonUpdate, continueComparison, readComparison, rememberComparison, type ComparisonUpdate } from "./comparison-preferences";
import "./report.css";

function moveDate(event: React.KeyboardEvent<HTMLSelectElement>, first: number, last: number, choose: (index: number) => void) {
  const { key, currentTarget } = event;
  if (key !== "Home" && key !== "End") return;
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
  if (window.CSS?.supports?.("selector(:open)") && currentTarget.matches(":open")) return;
  event.preventDefault();
  const index = key === "Home" ? first : last;
  if (index !== +currentTarget.value) choose(index);
}

type Props = {
  item: Experiment;
  snapshot: ResultSnapshot;
  names: string[];
  back: () => void;
  initialGroup: number;
  comparison: boolean;
  switchMode: (v: boolean) => void;
  inspect: (target: ReplayLocation) => void;
  copy: (item: Experiment) => void;
  duplicate: (method: Method) => void;
  update?: ComparisonUpdate;
  refresh: (index: number, update?: ComparisonUpdate) => void;
};
type Value = string | null;
function money(value: Value | Decimal, compact = false) {
  if (value === null || value === "") return "—";
  const n = new Decimal(value);
  if (!n.isFinite()) return "—";
  // Keep sub-cent moves visible and bound the label outside the ledger’s 14 whole digits.
  if (!n.isZero() && (n.abs().lt("1e-8") || n.abs().gte("1e14"))) {
    return "¥" + n.toSignificantDigits(5).toExponential();
  }
  if (!n.isZero() && n.abs().lt("0.01")) return "¥" + n.toDecimalPlaces(8).toFixed();
  return compact ? compactAmount(n) : amount(n);
}
const tone = (v: Value) => (v && +v > 0 ? "up" : v && +v < 0 ? "down" : "");
function ReportMetric({ value, tone, ...props }: ComponentProps<typeof MetricCard>) {
  const long = value.length >= 10 && value.length <= 12;
  return <MetricCard {...props} value={value} tone={long ? `${tone ?? ""} st-long-value` : tone} />;
}
const singleComparisonNote = "仅一个共同有效交易日，区间收益与最大回撤不计算，不排名。回撤图显示末日回撤。";

function Metrics({ r, rate, drawdown, singleComparison }: {
  r: StrategyResults; rate?: string; drawdown?: Value; singleComparison: boolean;
}) {
  const end = r.days.at(-1)!;
  return (
    <div className="st-metrics">
      <ReportMetric
        label="净资产"
        value={money(end.netAsset, true)}
        hint={money(end.netAsset) + " · 现金加各持仓收盘市值。单位净值为净资产除以初始本金。"}
      />
      <ReportMetric
        label="区间收益"
        value={rate ?? fmt(r.returnPct, "%", 2, true)}
        tone={tone(r.returnPct)}
        hint={singleComparison ? singleComparisonNote : "期末净资产除以起始收盘净资产 " + money(r.baseAsset) + " 后减一。"}
      />
      <ReportMetric
        label="最大回撤"
        value={drawdown === undefined ? fmt(r.maxDrawdownPct) : drawdown ?? "—"}
        tone={tone(drawdown === null ? null : r.maxDrawdownPct)}
        hint={singleComparison ? singleComparisonNote : "区间内相对各日历史净值峰值的最大跌幅。"}
      />
      <ReportMetric label="仓位" value={fmt(end.positionPct)} hint="期末持仓市值占净资产比例。" />
    </div>
  );
}
function Stats({ r }: { r: StrategyResults }) {
  const end = r.days.at(-1)!;
  return (
    <aside className="st-card sr-stats">
      <h2>阶段指标</h2>
      <p>截至 {end.date} · 无同期基准</p>
      <dl>
        {Object.entries({
          单位净值: end.nav === null ? "—" : new Decimal(end.nav).toFixed(6),
          "现金 / 市值": money(end.cash) + " / " + money(end.marketValue),
          "已实现 / 浮盈亏": money(r.realized) + " / " + money(r.unrealized),
          "费用含税 / 滑点": money(r.fees) + " / " + money(r.slippage),
          单边换手: fmt(r.turnoverPct),
          "调仓 / 成交": r.rebalanceCount + " 次 / " + r.fillCount + " 笔",
          "平仓回合 / 净额": r.closedRounds + " 次 / " + money(r.closedPnl),
          胜率: r.winRatePct === null ? "不可计算" : fmt(r.winRatePct),
          净资产变动: money(r.pnl),
        }).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>指标口径与精度</summary>
        <p>
          从起始收盘后统计成交。已实现按含费成本，浮盈亏按期末市值减成本。费用含佣金和卖税，滑点已计入成交价。每日成交额除以上日净资产两倍再求和。有成交才算调仓。胜率只统计区间内平仓的完整回合，无平仓不可计算。缺估值或分母无效显示
          —。展示值独立舍入，导出保留原始精度。
        </p>
        <p>
          期初浮盈 {money(r.baseUnrealized)} · 分红 {money(r.cashContribution)}
        </p>
      </details>
    </aside>
  );
}
type Attribution = Pick<StrategyResults, "contributions" | "fees" | "cashContribution" | "pnl">;
export function Contributions({ r }: { r: Attribution }) {
  const rows = [
    ...r.contributions.map((c) => ({
      name: c.instrumentId,
      value: c.gross === null ? null : new Decimal(c.gross),
    })),
    { name: "费用", value: new Decimal(r.fees).neg() },
    { name: "现金", value: new Decimal(r.cashContribution) },
  ];
  const max = Decimal.max(...rows.map(({ value }) => value?.abs() ?? 0));
  return (
    <section className="st-card">
      <h2>贡献归因</h2>
      <p>全组合 · 标的含滑点，费用单列，现金为分红</p>
      <div className="sr-bars">
        {rows.map(({ name, value }) => {
          const negative = value?.lt(0);
          const label = money(value);
          return (
            <div
              key={name}
              className="sr-bar"
              style={label.length > 12 ? { flexBasis: `${label.length + 2}ch` } : undefined}
            >
              {value && !value.isZero() && (
                <i
                  style={{
                    height: value.abs().div(max).times(34).toNumber() + "%",
                    ...(negative ? { top: "50%", background: "var(--sr-loss-bar)" } : { bottom: "50%" }),
                  }}
                />
              )}
              <span title={value?.toString()} style={negative ? { top: "86%" } : { bottom: "86%" }}>
                {label}
              </span>
              <strong>{name}</strong>
            </div>
          );
        })}
      </div>
      <p>合计 {money(r.pnl)} · 标的净贡献已在明细中扣除费用</p>
    </section>
  );
}
const Weights = memo(function Weights({ r, filter }: { r: StrategyResults; filter: string }) {
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  // buildStrategyResults uses the same sorted instrument set on every day, including T0.
  const rowsPerDay = filter
    ? Number(r.contributions.some(c => c.instrumentId === filter))
    : r.contributions.length;
  const pageSize = Math.max(1, Math.floor(300 / Math.max(1, rowsPerDay)));
  const pages = rowsPerDay ? Math.ceil(r.days.length / pageSize) : 1;
  const end = r.days.length - page * pageSize;
  const visible = r.days.slice(Math.max(0, end - pageSize), end).reverse();

  useLayoutEffect(() => {
    if (tableRef.current) tableRef.current.scrollTop = 0;
  }, [page]);

  function moveColumn(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.target !== event.currentTarget || event.defaultPrevented ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.nativeEvent.isComposing || event.keyCode === 229 ||
      (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
    ) return;

    const table = event.currentTarget;
    const max = table.scrollWidth - table.clientWidth;
    const right = event.key === "ArrowRight";
    const left = table.scrollLeft;
    // Snap positions can be fractional even when the browser rounds scrollWidth.
    if (right ? left >= max - 1 : left <= 1) return;
    const [fixed, ...columns] = table.querySelectorAll("thead th");
    const boundary = fixed.getBoundingClientRect().right;
    // With mandatory snapping the last three columns share one end stop.
    const starts = columns.filter(column => getComputedStyle(column).scrollSnapAlign.includes("start"));
    const stops = starts.length ? starts : columns;
    if (!right) stops.reverse();
    const next = stops
      .map(column => column.getBoundingClientRect())
      .find(rect => rect.width && (right ? rect.left > boundary + 1 : rect.left < boundary - 1));
    const target = next ? left + next.left - boundary : right ? max : 0;
    event.preventDefault();
    table.scrollTo({ left: Math.min(max, Math.max(0, target)), behavior: "instant" });
  }

  return (
    <section className="st-card">
      <h2>每日持仓与目标偏离</h2>
      <p>前一日计划按当时收盘估算，偏离为当日实际减目标。权重独立舍入。</p>
      {pages > 1 && (
        <div className="st-actions sr-weight-pages">
          <label>
            持仓日期段{" "}
            <select aria-label="持仓日期段" value={page} onChange={event => setPage(+event.target.value)}>
              {Array.from({ length: pages }, (_, index) => {
                const last = r.days.length - index * pageSize - 1;
                const first = Math.max(0, last - pageSize + 1);
                return (
                  <option key={index} value={index}>
                    {r.days[last].date}{first !== last && ` 至 ${r.days[first].date}`}
                  </option>
                );
              })}
            </select>
          </label>
          <button aria-disabled={!page} onClick={() => setPage(Math.max(0, page - 1))}>上一页</button>
          <button aria-disabled={page + 1 === pages} onClick={() => setPage(Math.min(pages - 1, page + 1))}>下一页</button>
          <span role="status">第 {page + 1} / {pages} 页 · 共 {rowsPerDay * r.days.length} 行</span>
        </div>
      )}
      <div ref={tableRef} className="sr-table sr-weights" tabIndex={0} onKeyDown={moveColumn}>
        <div className="sr-weights-width">
          <table>
            <thead>
              <tr>
                <th>日期<span className="sr-row-instrument">标的</span></th>
                {["标的", "目标", "实际", "偏离", "现金占比", "估值沿用", "区间净贡献"].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((d) =>
                d.weights
                  .filter((w) => !filter || filter === w.instrumentId)
                  .map((w) => (
                    <tr key={w.instrumentId + d.date}>
                      <td>{d.date}<span className="sr-row-instrument">{w.instrumentId}</span></td>
                      <td>{w.instrumentId}</td>
                      <td>{fmt(w.targetPct)}</td>
                      <td>{fmt(w.actualPct)}</td>
                      <td>{fmt(w.deviationPct, " pp")}</td>
                      <td>{fmt(d.cashPct)}</td>
                      <td>{w.staleDays + " 日"}</td>
                      <td>
                        {d === r.days.at(-1)
                          ? money(r.contributions.find((c) => c.instrumentId === w.instrumentId)?.net ?? null)
                          : "—"}
                      </td>
                    </tr>
                  )),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
});

function resultLines(r: StrategyResults, mode: string, filter: string): Line[] {
  const { days } = r;
  if (mode === "仓位")
    return [
      { name: "现金", values: days.map((d) => d.cashPct) },
      ...days[0].weights
        .map((w, index) => ({ ...w, slot: index + 1 }))
        .filter((w) => !filter || filter === w.instrumentId)
        .map((w) => ({
          name: w.instrumentId,
          slot: w.slot,
          values: days.map((d) => d.weights.find((v) => v.instrumentId === w.instrumentId)!.actualPct),
          targets: days.map((d) => d.weights.find((v) => v.instrumentId === w.instrumentId)?.targetPct ?? null),
        })),
    ];
  return [
    {
      name: mode,
      values: days.map((d) => (mode === "净值" ? d.nav : mode === "回撤" ? d.drawdownPct : d.netAsset)),
    },
  ];
}
export function Report({
  item,
  snapshot,
  names,
  back,
  initialGroup,
  comparison,
  switchMode,
  inspect,
  copy,
  duplicate,
  refresh,
  update,
}: Props) {
  const { draft, preview } = item;
  const scope = useMemo(() => comparisonScope(item, snapshot), [item, snapshot]);
  const [continued] = useState(() => comparison && continueComparison(update, scope, snapshot));
  const [saved] = useState(() => continued || readComparison(scope, snapshot));
  const initial = comparison ? saved : null;
  const [readingDate, setReadingDate] = useState(saved?.readingDate);
  const [focus, setFocus] = useState(initial?.focus ?? initialGroup);
  const [selected, setSelected] = useState(() => initial?.selected ?? names.map(() => true));
  const [compareMode, setCompareMode] = useState(initial?.mode ?? "净值");
  const [pair, setPair] = useState(initial?.pair ?? null);
  const [start, setStart] = useState(initial?.start ?? 0),
    [end, setEnd] = useState(initial?.end ?? snapshot.common);
  const [requestedFilter, setFilter] = useState(initial?.filter ?? ""),
    [resultMode, setResultMode] = useState("净值");
  const edited = useRef({ group: false, start: false, end: false, filter: false });
  const entered = useRef(comparison);
  function changeStart(index: number) {
    edited.current.start = true;
    setStart(index);
  }
  function changeEnd(index: number) {
    edited.current.end = edited.current.filter = true;
    setEnd(index);
  }
  function enterComparison() {
    if (!entered.current && saved) {
      const changes = edited.current;
      const nextStart = changes.start ? start : saved.start;
      const nextEnd = changes.end ? end : saved.end;
      if (nextStart <= nextEnd) {
        setStart(nextStart);
        setEnd(nextEnd);
      }
      if (!changes.group) setFocus(saved.focus);
      if (!changes.filter) setFilter(saved.filter);
      setSelected(saved.selected.map((on, i) => on || (changes.group && i === focus)));
      setCompareMode(saved.mode);
      setPair(saved.pair);
    }
    entered.current = true;
    switchMode(true);
  }
  const dates = snapshot.groups[0].map((d) => d.date);
  const cutoff = dates[end];
  const groups = useMemo(
    () =>
      snapshot.groups.map((raw, index): ReportGroup => {
        const days = raw.slice(0, end + 1);
        return {
          index,
          name: names[index],
          days: days.slice(start),
          result: buildStrategyResults(days, start, snapshot.bars),
          reason: snapshot.progress[index].failure?.reason ?? "",
        };
      }),
    [snapshot, names, end, start],
  );
  const {
    aligned,
    dates: common,
    message,
  } = useMemo(
    () => comparisonReport(groups, snapshot, selected, preview!.window.partial),
    [groups, snapshot, selected, preview],
  );
  const failed = groups.map((g) => !!g.reason);
  const available = groups.filter((g) => !g.reason);
  const participating = available.filter((g) => selected[g.index]);
  const hasSelection = participating.length > 0;
  const shown = comparison ? aligned.filter((g) => g.days.length) : [groups[focus]];
  const candidates = shown.length ? shown : participating;
  const current = candidates.find((g) => g.index === focus) ?? candidates[0] ?? groups[focus];
  const group = current.index,
    r = current.result;
  const filter = r.contributions.some(c => c.instrumentId === requestedFilter) ? requestedFilter : "";
  // Forget unavailable instruments so widening the range cannot silently restore a filter.
  if (requestedFilter !== filter) setFilter(filter);
  // The last day follows the range end. A discarded date must not reappear when the range widens.
  if (comparison && readingDate !== undefined && (!common.includes(readingDate) || readingDate === common.at(-1))) {
    setReadingDate(undefined);
  }
  const preferences = useMemo(() => ({ focus, selected, start, end, filter, mode: compareMode, pair, readingDate }),
    [focus, selected, start, end, filter, compareMode, pair, readingDate]);
  useLayoutEffect(() => {
    if (comparison) rememberComparison(scope, preferences);
  }, [comparison, scope, preferences]);
  const mode = comparison ? compareMode : resultMode,
    setMode = comparison ? setCompareMode : setResultMode;
  const events = shown
    .flatMap((g) => timeline(g.days, g.index, filter))
    .sort((a, b) => a.date.localeCompare(b.date));
  const featured = shown.slice(0, 4);
  if (featured.length === 4 && !featured.includes(current)) featured[3] = current;
  const lines = comparison
    ? featured.map((g) => ({
        name: g.name,
        group: g.index,
        values: g.rebased!.map((_, j) => comparisonValue(g, j, mode, filter)),
      }))
    : resultLines(r, mode, filter);
  const { endingLabels, drawdowns } = comparison ? comparisonReadings(aligned, lines, mode, filter) : {};
  const gap = comparison && shown.some((g) => g.rebased!.includes(null));
  const [recoveryHeight, setRecoveryHeight] = useState<number>();
  const showMetrics = shown.length > 0 && !gap;
  const rates = comparison && showMetrics ? comparisonRates(aligned) : undefined;
  const singleComparison = comparison && showMetrics && common.length === 1;
  useLayoutEffect(() => {
    if (!recoveryHeight) return;
    const clear = () => setRecoveryHeight(undefined);
    if (showMetrics) return clear();
    window.addEventListener("resize", clear);
    return () => window.removeEventListener("resize", clear);
  }, [recoveryHeight, showMetrics]);
  function toggle(id: number) {
    // At the top of the page scrollBy cannot compensate for a disappearing metrics row.
    // Keep its space (including any notice above it), never its previous values.
    const metrics = report.current?.querySelector(".sr-metrics");
    if (metrics) {
      const notice = report.current?.querySelector(".sr-recovery");
      const bounds = metrics.getBoundingClientRect();
      setRecoveryHeight(bounds.bottom - (notice?.getBoundingClientRect().top ?? bounds.top));
    }
    setSelected(selected.map((value, i) => (i === id ? !value : value)));
    if (!selected[id] && !groups[id].reason) setFocus(id);
  }
  const range = comparison
    ? common.length
      ? "共同区间 " + common[0] + " 至 " + common.at(-1)
      : "无共同区间"
    : dates[start] + " 至 " + cutoff;
  const title = comparison ? "组合对比" : "阶段结果";
  const windowInfo = preview!.window;
  const status = current.reason
    ? "推进失败"
    : snapshot.common === windowInfo.dates.length
      ? "运行已完成"
      : snapshot.common
        ? "暂停"
        : "未开始";
  const scopeId = useId();
  const exportGroups = comparison ? aligned.filter((g) => selected[g.index]) : shown;
  const exportDisabled = !shown.length || gap;
  const { available: hasPairs, valid } = pairOptions(aligned);
  const canCheckPair = comparison && hasPairs;
  const checkedPair = canCheckPair && pair?.every(id => valid.some(g => g.index === id)) ? pair : null;
  // Only the subtraction follows the detail selection. Keep all series in experiment order.
  const reverseDelta = shown.length === 2 && checkedPair?.[0] === shown[1].index && checkedPair[1] === shown[0].index;
  function download() {
    const csv = exportReport(item, exportGroups, cutoff, filter, title + " · " + mode);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = title + "-" + cutoff + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const observe = () => inspect({ group, revision: current.days.at(-1)?.revision ?? end });
  const highlight = comparison && shown.length > 0;
  const ready = !comparison || highlight;
  const report = useRef<HTMLElement>(null);
  const startSelect = useRef<HTMLSelectElement>(null);
  const emptyReason = !available.length
    ? "无可用组合"
    : !hasSelection
      ? "未选组合"
      : !common.length
        ? "无共同日"
        : !highlight ? "无法定基" : "";
  const exportReason = gap ? "共同区间有缺口" : !hasSelection && exportGroups.length ? "仅勾选了失败原因" : emptyReason;
  function comparisonStatus() {
    if (!hasSelection) return emptyReason;
    const condition = emptyReason || (common.length === 1 ? "仅 1 日" : gap ? "有缺口" : "");
    if (condition) return `已选 ${participating.length} 组 · ${condition}`;
    return shown.length === 1 ? "已选 1 组" : `${shown.length} 组对比`;
  }
  const [headline, setHeadline] = useState<HTMLDivElement | null>(null);
  const checking = Boolean(checkedPair && ready);
  const metricsHeading = comparison && showMetrics && (
    <ComparisonMetricsHeading groups={aligned} current={current} checkedPair={checkedPair} rates={rates} />
  );
  const reasonCount = exportGroups.length - shown.length;
  const rankedCount = shown.filter(g => g.rank != null).length;
  const readingScope = comparison && (
    <span className="sr-reading-scope">
      {highlight && <span>{showMetrics ? "指标卡与图中突出" : "图中突出"} <b>第 {group + 1} 组</b></span>}
      {exportDisabled ? <span>{exportReason}，无法导出</span> : (
        <span>
          {checking && (rankedCount === shown.length ? "排名与" : rankedCount ? `${rankedCount} 组排名 · ` : "不排名 · ")}导出 <b>{shown.length === groups.length ? `全部 ${shown.length} 组`
            : shown.length <= 4 ? `第 ${shown.map(g => g.index + 1).join("、")} 组` : `勾选的 ${shown.length} 组`}</b>
          {reasonCount > 0 && `，另含 ${reasonCount} 组失败原因`}
        </span>
      )}
    </span>
  );
  const continuation = comparison && continued && end === continued.end && (
    <span role="status">{end === snapshot.common ? "已延续比较条件" : `已更新至 ${dates[snapshot.common]}，保留原截止`}</span>
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const chartSwitch = useRef<HTMLButtonElement>(null);
  const metric = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, []);
  const adjust = available.find((g) => !selected[g.index]) ?? available[0];
  function jumpToSelection() {
    if (!adjust) return;
    report.current?.querySelector<HTMLInputElement>(
      `.sr-comparison thead th[data-group="${adjust.index + 1}"] input`,
    )?.focus();
  }
  const feed = useRef<HTMLElement>(null);
  const instrument = useRef<HTMLSelectElement>(null);
  const jumpToPair = useRef<() => void>(null);
  const plotControls = useResizeFocus<HTMLElement>(".sr-range *, svg.sr-chart");
  function jumpToEvents() {
    const target = feed.current?.querySelector<HTMLElement>(".sr-events button") ?? feed.current;
    target?.focus();
  }
  const eventList = (
    <>
      <button type="button" className="st-analysis-skip" onClick={() => instrument.current?.focus()}>
        从事件返回标的筛选
      </button>
      <ReportEvents
        key={JSON.stringify([comparison, start, end, filter, participating.map((g) => g.index)])}
        feed={feed}
        names={names}
        comparison={comparison}
        events={events}
        inspect={inspect}
      />
      <button type="button" className="st-analysis-skip" onClick={() => chartSwitch.current?.focus()}>
        回到图表切换
      </button>
      <button type="button" className="st-analysis-skip" onClick={() => actions.current?.focus()}>
        回到报告操作
      </button>
    </>
  );
  return (
    <section ref={report} className="sr-report">
      <header className="st-heading" data-checking={checking || undefined}>
        <div>
          <div className="sr-title">
            <h1 ref={heading} tabIndex={-1}>{title}</h1>
            {readingScope}
            {continuation}
          </div>
          {checking && <div className="sr-headline" ref={setHeadline} />}
          <p>
            <span>
              {draft.name} {checking ? <span className="sr-common-range">{range}</span> : `· ${range}`}
              {(!checking || common.at(-1) !== cutoff) && ` · 结果截止 ${cutoff}`}
            </span>
          </p>
          {checking && metricsHeading}
        </div>
        <div className="st-actions">
          <button type="button" className="st-analysis-skip" onClick={jumpToEvents}>
            跳到事件摘要
          </button>
          <button type="button" className="st-analysis-skip" disabled={!ready} onClick={() => metric.current?.focus()}>
            跳到图表指标
          </button>
          <button ref={actions} onClick={back}>返回我的实验</button>
          <button onClick={() => comparison ? refresh(group, comparisonUpdate(scope, snapshot, preferences)) : refresh(group)}>
            更新结果
          </button>
          <button className="st-primary" onClick={() => copy({ ...item, seen: snapshot.seen ?? undefined })}>
            基于此配置新建实验
          </button>
        </div>
      </header>
      <div className="st-card st-actions sr-id">
        <strong>{comparison ? comparisonStatus() : status}</strong>
        <select
          aria-label="结果组合"
          value={comparison && !hasSelection ? "" : group}
          disabled={comparison && !available.length}
          onChange={(e) => {
            setFocus(+e.target.value);
            if (!comparison) {
              edited.current.group = edited.current.filter = true;
              setFilter("");
            }
            if (comparison && !selected[+e.target.value]) toggle(+e.target.value);
          }}
        >
          {comparison && !hasSelection && <option value="" disabled>{available.length ? "选择并加入组合" : emptyReason}</option>}
          {names.map((name, i) => (
            <option key={i} disabled={comparison && !!groups[i].reason} value={i}>
              {comparison && (groups[i].reason ? "不可用 · " : !selected[i] ? "加入并查看 · " : "")}
              {i + 1} · {name}
            </option>
          ))}
        </select>
        <p>
          {draft.market} 合成样本{(!comparison || hasSelection) && ` · 本金 ${money(r.principal)}`} · {windowInfo.partial ? "部分覆盖" : "完整窗口"}
          至 {windowInfo.actualEnd} · <span>上海收盘</span>{coverageBias(preview!.coverage)}
          {!comparison && r.days.length === 1 && (
            <span> · 起止为同一收盘，区间收益{r.returnPct === null ? "不可计算" : fmt(r.returnPct)}，当日回撤按历史峰值计算。</span>
          )}
        </p>
        {!checking && <b>{cutoff}</b>}
      </div>
      {!comparison && current.reason && <p role="alert">{current.reason}，仅显示已提交的共同进度。</p>}
      {comparison && message && (
        <div
          className="st-actions sr-recovery"
          style={showMetrics ? undefined : { minHeight: recoveryHeight, alignContent: "center" }}
        >
          <span role="status" className="st-hint">
            {singleComparison ? singleComparisonNote : available.length ? message : "全部组合执行失败，请查看下方各组状态"}
            {hasSelection && !common.length && "。各组行情、执行与估值须在同日有效。"}
          </span>
          {hasSelection && common.length < 2 && start > 0 && (
            <button
              type="button"
              onClick={() => {
                setStart(0);
                startSelect.current?.focus();
              }}
            >
              从 {dates[0]} 开始
            </button>
          )}
          {adjust && (!hasSelection || available.length > 1) && (
            <button type="button" onClick={jumpToSelection}>
              调整参与组合
            </button>
          )}
        </div>
      )}
      {showMetrics && (
        <div className="sr-metrics">
          {!checking && metricsHeading}
          <Metrics
            r={r}
            singleComparison={singleComparison}
            rate={rates?.get(group)}
            drawdown={comparison ? drawdowns?.get(group) ?? null : undefined}
          />
        </div>
      )}
      <div className="st-grid sr-overview">
        <section ref={plotControls} className="st-card sr-plot">
          <div className="rp-row">
            <h2>
              {!checking && `${title} · `}组合{mode}
            </h2>
            <p>{!ready ? emptyReason : comparison ? "共同区间 · 各组独立本金" : current.name}</p>
          </div>
          <div className="rp-row">
            <div className="st-actions" onKeyDown={moveSegmentFocus}>
              <button data-segment disabled={!shown.length} onClick={observe}>
                回放观察
              </button>
              <button
                aria-pressed={!comparison}
                onClick={() => {
                  setFocus(group);
                  switchMode(false);
                }}
              >
                阶段结果
              </button>
              <button ref={chartSwitch} aria-pressed={comparison} onClick={enterComparison}>
                组合对比
              </button>
            </div>
            <div className="st-actions" onKeyDown={moveSegmentFocus}>
              {(comparison ? ["净值", "回撤", "仓位"] : ["净值", "净资产", "回撤", "仓位"]).map((v) => (
                <button key={v} ref={v === mode ? metric : undefined} aria-pressed={v === mode} onClick={() => setMode(v)}>
                  {v}
                </button>
              ))}
              <button type="button" className="st-analysis-skip" onClick={() => instrument.current?.focus()}>
                跳到标的筛选与导出
              </button>
            </div>
          </div>
          <div className="st-actions sr-range">
            <label>
              起始收盘{" "}
              <select
                ref={startSelect}
                aria-label="起始收盘"
                value={start}
                onChange={event => changeStart(+event.currentTarget.value)}
                onKeyDown={event => moveDate(event, 0, end, changeStart)}
              >
                {dates.slice(0, end + 1).map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              结果截止{" "}
              <select
                aria-label="结果截止"
                value={end}
                onChange={event => changeEnd(+event.currentTarget.value)}
                onKeyDown={event => moveDate(event, start, dates.length - 1, changeEnd)}
              >
                {dates.map((d, i) => (
                  <option key={d} disabled={i < start} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <select ref={instrument} aria-label="标的筛选" value={filter} onChange={(e) => {
              edited.current.filter = true;
              setFilter(e.target.value);
            }}>
              <option value="">全部标的</option>
              {r.contributions.map((c) => (
                <option key={c.instrumentId}>{c.instrumentId}</option>
              ))}
            </select>
            <small
              className={comparison ? "sr-export-scope" : undefined}
              data-chart-direction={checkedPair || (valid.length === 2 && shown.length === 2) ? true : undefined}
            >
              {comparison && (
                <ComparisonScope
                  id={scopeId}
                  groups={exportGroups}
                  active={group}
                  valid={valid}
                  pair={checkedPair}
                  canCheckPair={canCheckPair}
                  disabledReason={exportReason}
                />
              )}
              {(!comparison || filter) && <span id={comparison ? undefined : scopeId}>仅筛选标的明细、仓位线与事件{comparison && "，不改变勾选组"}</span>}
            </small>
            <div className="st-actions sr-export-actions">
              <button aria-describedby={scopeId} disabled={exportDisabled} onClick={download}>
                导出 CSV
              </button>
              {canCheckPair && (
                <button type="button" className="sr-pair-jump" onClick={() => jumpToPair.current?.()}>
                  直达两组核对
                </button>
              )}
            </div>
            <button type="button" className="st-analysis-skip" onClick={jumpToEvents}>
              从图表跳到事件摘要
            </button>
          </div>
          <ReportChart
            comparisonReading={comparison ? { date: readingDate, pin: setReadingDate } : undefined}
            comparisonMetric={comparison ? mode : undefined}
            headline={checking ? headline : null}
            readingPair={checkedPair?.map(index => ({
              group: index,
              name: aligned[index].name,
              valueAt: (day: number) => comparisonValue(aligned[index], day, mode, filter),
            }))}
            endingLabels={endingLabels}
            lines={lines}
            dates={comparison ? common : r.days.map((d) => d.date)}
            active={group}
            select={setFocus}
            unit={mode === "回撤" || mode === "仓位" ? "%" : ""}
          />
        </section>
        {comparison ? (
          <div className="sr-side">
            <ComparisonSummary
              reverseDelta={reverseDelta}
              endingLabels={endingLabels}
              scope={{ selected, failed, toggle }}
              emptyReason={emptyReason}
              mode={mode}
              filter={filter}
              groups={aligned}
              featured={featured.map((g) => g.index)}
              active={group}
              select={setFocus}
            />
            {eventList}
          </div>
        ) : (
          <Stats r={r} />
        )}
        <div className="st-card st-actions sr-play">
          <strong>回放</strong>
          <span>当前 {cutoff}</span>
          <button disabled>下一交易日</button>
          <select disabled aria-label="播放速度">
            <option>速度 1×</option>
          </select>
          <button disabled={!shown.length} onClick={observe}>
            返回观察后推进
          </button>
          <p>结果与比较为只读视图</p>
        </div>
      </div>
      {comparison ? (
        <ComparisonTable
          metric={mode}
          drawdowns={drawdowns}
          jumpToPair={jumpToPair}
          exportReason={exportReason}
          initialPair={pair}
          onPairChange={setPair}
          item={item}
          groups={aligned}
          active={group}
          failed={failed}
          selected={selected}
          select={setFocus}
          toggle={toggle}
        />
      ) : (
        <div className="st-grid">
          <Contributions r={r} />
          {eventList}
        </div>
      )}
      {!comparison && (
        <Weights key={`${snapshot.id}:${group}:${start}:${end}:${filter}`} r={r} filter={filter} />
      )}
      <footer className="st-actions">
        <button disabled={!ready} onClick={() => duplicate(preview!.groups[group].method)}>
          复制该版本为新策略
        </button>
        <p>已看至 {snapshot.seen?.date ?? "起点"} · 新实验继承已看记录，复制策略只写入策略库。</p>
      </footer>
    </section>
  );
}

function ReportEvents({
  feed,
  names,
  comparison,
  events,
  inspect,
}: Pick<Props, "names" | "comparison" | "inspect"> & {
  feed: React.RefObject<HTMLElement | null>;
  events: ReturnType<typeof timeline>;
}) {
  const [page, setPage] = useState(0);
  // Keep short comparisons on the page without a nested scrolling region.
  const pageSize = comparison ? 4 : Math.max(1, events.length);
  const pages = Math.ceil(events.length / pageSize);
  const first = page * pageSize;
  const visible = comparison ? events.slice(first, first + pageSize) : events;
  return (
    <section ref={feed} className="st-card sr-feed" tabIndex={-1} aria-label="事件摘要">
      <h2>事件摘要</h2>
      {pages > 1 && (
        <div className="st-actions sr-event-pages">
          <button aria-disabled={!page} onClick={() => setPage(Math.max(0, page - 1))}>上一页</button>
          <span aria-live="polite">{first + 1}–{first + visible.length} / {events.length}</span>
          <button aria-disabled={page + 1 >= pages} onClick={() => setPage(Math.min(pages - 1, page + 1))}>下一页</button>
        </div>
      )}
      <div className="sr-events">
        {visible.map((e, i) => (
          <button
            key={i}
            onKeyDown={(event) => {
              if (event.repeat && event.key === "Enter") event.preventDefault();
            }}
            onClick={() => inspect(e)}
          >
            <time>{e.date.slice(5)}</time>
            <span>
              {comparison && (
                <>
                  <GroupName index={e.group} name={names[e.group]} />
                  {" · "}
                </>
              )}
              {e.detail}
            </span>
            查看
          </button>
        ))}
        {!events.length && <p>所选区间与标的暂无事件</p>}
      </div>
    </section>
  );
}
