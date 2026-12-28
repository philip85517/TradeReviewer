import Decimal from "decimal.js";
import { useId, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { ResultSnapshot } from "../../lib/contracts/strategy-replay";
import { compareGroups } from "../../lib/strategy/strategy-compare";
import { buildStrategyResults } from "../../lib/strategy/strategy-results";
import type { ReportGroup } from "./report-data";
import { amount } from "./replay-amount";
import { useGroupSelect } from "./group-select";
import { useResizeFocus } from "./use-resize-focus";
import "./comparison.css";

function revealListRow(list: HTMLElement, row: HTMLElement) {
  const frame = list.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  if (rect.top < frame.top || rect.height > frame.height) list.scrollTop += rect.top - frame.top;
  else if (rect.bottom > frame.bottom) list.scrollTop += rect.bottom - frame.bottom;
}

// Event buttons draw the ring inside their border. Other controls add 2px plus a 2px offset.
export function revealReportFocus(control: HTMLElement, feedback?: HTMLElement) {
  // Reflow can change row heights while the report is hidden. Measure the viewport after scrolling the list.
  const events = control.closest<HTMLElement>(".sr-events");
  if (events) revealListRow(events, control);
  const rect = control.getBoundingClientRect();
  if (!rect.height) return;
  const top = rect.top;
  // Keep the control visible first when even the combined block cannot fit.
  const end = feedback?.getBoundingClientRect().bottom ?? rect.bottom;
  const bottom = end - top <= window.innerHeight - 16 ? end : rect.bottom;
  const ring = events ? 0 : 4;
  const dy = top < ring ? top - 8 : bottom > window.innerHeight - ring ? bottom - window.innerHeight + 8 : 0;
  if (dy) window.scrollBy({ top: dy, behavior: "instant" });
}

function groupLabel(name: string) {
  const version = name.match(/ v[0-9]+$/)?.[0] ?? "";
  const text = Array.from(name.slice(0, name.length - version.length));
  const short = text.length > 12;
  const label = short ? text.slice(0, 6).join("") + "…" + text.slice(-3).join("") : text.join("");
  return { label, version, short };
}

export function GroupName({ index, name }: { index: number; name: string }) {
  const { label, version, short } = groupLabel(name);
  const full = index + 1 + " · " + name;
  if (!short) return <span>{full}</span>;
  return (
    <span title={full}>
      <span aria-hidden="true">
        {index + 1} · {label}{version}
      </span>
      <span className="sr-only">{full}</span>
    </span>
  );
}

export function comparisonReport(
  groups: ReportGroup[],
  snapshot: ResultSnapshot,
  selected: boolean[],
  partial: boolean,
) {
  const { dates, rows, message } = compareGroups(
    groups.map(({ index, reason, result, days }) => ({
      selected: selected[index],
      failure: reason,
      partial,
      days: result.days.map((d, j) => ({
        date: d.date,
        netAsset: d.netAsset,
        execution: !d.revision || days[j].executionThrough === d.date,
        market: d.weights.every((w) => !w.staleDays),
      })),
    })),
  );
  const aligned = groups.map((group, i): ReportGroup => {
    const row = rows[i],
      reason = row.reason;
    if (!selected[i] || group.reason || !row.nav.some((v) => v !== null))
      return { ...group, reason, rebased: [], days: [] };
    const days = group.days.filter((d) => d.date >= dates[0] && d.date <= dates[dates.length - 1]);
    const first = days[0].revision,
      last = days.at(-1)!.revision;
    const metrics =
      group.days.length === days.length
        ? group.result
        : buildStrategyResults(snapshot.groups[i].slice(0, last + 1), first, snapshot.bars);
    return {
      ...group,
      days,
      rank: row.rank,
      reason,
      rebased: row.nav,
      result: { ...metrics, returnPct: row.returnPct },
    };
  });
  return { aligned, dates, message };
}

// Keep normal returns in decimal form and make very small orders of magnitude visible.
function percentNumber(n: Decimal, extra = 0) {
  if (!n.isZero() && n.abs().lt("0.000001")) return n.toSignificantDigits(4 + extra).toExponential();
  const digits = !n.isZero() && n.abs().lt("0.005") ? 6 : 2;
  return n.toFixed(digits + extra);
}

export function comparisonValue(group: ReportGroup, j: number, mode: string, filter: string) {
  const nav = group.rebased?.[j] ?? null;
  if (nav === null || mode === "净值") return nav;
  const day = group.result.days[j];
  if (mode === "回撤") return day.drawdownPct;
  return filter ? (day.weights.find((w) => w.instrumentId === filter)?.actualPct ?? null) : day.positionPct;
}

export function comparisonRates(groups: ReportGroup[]): Map<number, string> {
  return comparisonLabels(groups, (group) => group.result.returnPct, "收益");
}

export function comparisonDrawdowns(groups: ReportGroup[]) {
  return comparisonLabels(pairOptions(groups).valid, (g) => g.result.maxDrawdownPct, "回撤");
}

export function comparisonLabels(
  groups: ReportGroup[],
  value: (group: ReportGroup) => string | null,
  metric: string,
  chartDecimals?: number,
) {
  const rows = groups.flatMap((group) => {
    const raw = group.days.length ? value(group) : null;
    return raw === null ? [] : [{ index: group.index, n: new Decimal(raw) }];
  });
  return distinctLabels(rows, metric, chartDecimals);
}

export function comparisonPercentages(values: (string | null)[], decimals: number) {
  const rows = values.flatMap((raw, index) => raw == null ? [] : [{ index, n: new Decimal(raw) }]);
  const labels = distinctLabels(rows, "百分比", decimals);
  return values.map((_, i) => labels.get(i) ?? "—");
}

function returnPrecision(values: Decimal[]) {
  const sorted = values.sort((a, b) => a.cmp(b));
  let digits = 2;
  for (const [i, n] of sorted.entries()) {
    if (n.abs().lt("0.01")) digits = Math.max(digits, Math.min(6, n.dp()));
    const previous = sorted[i - 1];
    // Keep one guard digit when subtracting nearby returns for a six-place point difference.
    if (previous && !n.eq(previous) && n.minus(previous).lt("0.01"))
      digits = Math.max(digits, Math.min(7, Math.max(n.dp(), previous.dp())));
  }
  return digits;
}

function distinctLabels(rows: { index: number; n: Decimal }[], metric: string, chartDecimals?: number) {
  const money = metric === "金额";
  const returnDigits = metric === "收益"
    ? returnPrecision(rows.map(({ n }) => n))
    : undefined;

  const format = (n: Decimal, label: string) =>
    money ? label : (metric === "收益" && n.gt(0) ? "+" : "") + label + (metric === "净值" ? "" : "%");
  const rates = new Map<number, string>();
  const readings = rows.map(({ index, n }) => ({ index, n, extra: 0, label: "" }));
  // Recheck rounded percentages even when notation or decimal places differ.
  // Every pass refines at least one value, up to 40 places before exact fallback.
  for (let step = 0; step <= 41 * readings.length; step++) {
    const buckets = new Map<string, typeof readings>();
    for (const row of readings) {
      const { n, extra } = row;
      if (extra > 40) row.label = money ? exactAmount(n) : n.toString();
      else if (money) row.label = cost(n, extra);
      else if (metric === "净值" && (n.isZero() || n.abs().gte("0.0001")))
        row.label = n.toFixed(Math.max(4, chartDecimals ?? 0) + extra);
      else if (returnDigits !== undefined && (n.isZero() || n.abs().gte("0.000001")))
        row.label = n.toFixed(returnDigits + extra);
      else if (chartDecimals !== undefined) row.label = chartPercentage(n, chartDecimals, extra);
      else row.label = percentNumber(n, extra);
      const key = money ? row.label : new Decimal(row.label).toString();
      const bucket = buckets.get(key);
      if (bucket) bucket.push(row);
      else buckets.set(key, [row]);
    }
    let distinct = true;
    for (const bucket of buckets.values()) {
      if (bucket.every(({ n }) => n.eq(bucket[0].n))) continue;
      for (const row of bucket) {
        if (row.extra > 40) continue;
        row.extra++;
        distinct = false;
      }
    }
    if (distinct) break;
  }
  for (const { index, n, label } of readings) rates.set(index, format(n, label));
  return rates;
}

// Never hide a daily change visible at axis precision. Preserve short nonzero
// readings below that scale without expanding a long decimal unnecessarily.
function chartPercentage(n: Decimal, decimals: number, extra: number) {
  const axis = n.toFixed(decimals + extra);
  if (n.isZero() || !new Decimal(axis).isZero()) return axis;
  const label = percentNumber(n, extra);
  return n.eq(label) ? n.toString() : label;
}

// Sub-cent costs can be the entire loss. Keep the ledger precision in the table.
function subCent(n: Decimal) {
  return !n.isZero() && n.abs().lt("0.01") ? n.toFixed() : null;
}

function cost(n: Decimal, extra: number) {
  if (extra) return groupedAmount(n.toFixed(2 + extra));
  const precise = subCent(n);
  return precise === null ? amount(n) : "¥" + precise;
}

function exactAmount(n: Decimal) {
  return n.decimalPlaces() <= 2 ? amount(n) : groupedAmount(n.toFixed());
}

function groupedAmount(fixed: string) {
  const [whole, fraction] = fixed.split(".");
  return "¥" + whole.replace(/\B(?=(\d{3})+$)/g, ",") + "." + fraction;
}

function costDifference(a: string | null, b: string | null) {
  if (a == null || b == null) return "—";
  const delta = new Decimal(a).minus(b);
  return (delta.gt(0) ? "+" : "") + (subCent(delta) ?? delta.toFixed(2)) + " 元";
}

// Point differences share the same precision in the chart, heading and table.
// A wider chart puts its unit in the header instead of repeating it per group.
export function comparisonDelta(
  a: string | null,
  b: string | null,
  display: "nav" | "points" | "relative",
  pointsUnit: " 个百分点" | " 百分点" | "" = " 个百分点",
) {
  if (a == null || b == null) return "—";
  // Retain every place in both chart readings, including rebased values beyond Decimal's default precision.
  const left = new Decimal(a);
  const right = new Decimal(b);
  const precision = Math.max(0, left.e, right.e) + Math.max(left.dp(), right.dp()) + 2;
  const Exact = Decimal.clone({ precision });
  const delta = new Exact(a).minus(b);
  if (delta.isZero()) return "相同";
  const unit = display === "points" ? pointsUnit : "";
  const sign = delta.gt(0) ? "+" : "";
  const points = display === "points";
  const full = points && delta.dp() < 2 ? delta.toFixed(2) : delta.toFixed();
  const exact = sign + full + unit;
  const relative = display === "relative";
  const small = (relative || points) && delta.abs().gte("0.000001") && delta.abs().lt("0.01");
  if (relative ? !small && exact.length <= 10 : (points ? delta.abs().toFixed().length : full.length) <= 11)
    return exact;
  const compact = small ? delta.toDecimalPlaces(6) : delta.toSignificantDigits(relative ? 5 : 6);
  const exponential = relative ? compact.e >= 8 || compact.e < -4 : compact.e >= 10;
  const visible = small && relative ? compact.toFixed(6)
    : exponential ? compact.toExponential()
    : points && compact.dp() < 2 ? compact.toFixed(2)
    : compact.toString();
  if (points && compact.eq(delta)) return sign + visible + unit;
  if (sign + visible + unit === exact) return exact;
  return (
    <span title={exact}>
      <span aria-hidden="true">
        {compact.eq(delta) ? "" : "≈"}{sign}{visible}{unit}
      </span>
      <span className="sr-only">{exact}</span>
    </span>
  );
}

function pointDifference(a: string | null, b: string | null, unit: " 个百分点" | " 百分点") {
  const value = comparisonDelta(a, b, "points", unit);
  return value === "相同" ? "0.00" + unit : value;
}

function rate(value: string | null, formatted?: string) {
  if (value === null) return <span>—</span>;
  const n = new Decimal(value);
  const tone = n.gt(0) ? "up" : n.lt(0) ? "down" : undefined;
  return (
    <span className={tone} title={value + "%"}>
      {formatted ?? percentNumber(n) + "%"}
    </span>
  );
}

function rankLabel(groups: ReportGroup[], group: ReportGroup) {
  if (group.rank == null) return group.days.length === 1 ? "单日不排名" : group.reason || "不排名";
  const tied = groups.some((other) => other.index !== group.index && other.rank === group.rank);
  return (tied ? "并列第 " : "第 ") + group.rank + " 名";
}

function rankedSpread(groups: ReportGroup[], checkedPair: [number, number] | null, rates: ReadonlyMap<number, string>) {
  const { valid } = pairOptions(groups);
  const ranked = valid.filter((g) => g.rank != null);
  if (ranked.length < 2) return null;
  const pair = ranked.length === 2;
  // Ranking stays global. An explicit pair controls only the subtraction.
  const ordered = [...ranked].sort((a, b) => a.rank! - b.rank!);
  const best = ordered[0], worst = ordered.at(-1)!;
  const [left, right] = checkedPair
    ? checkedPair.map(index => valid.find(group => group.index === index)!)
    : pair ? ranked : [best, worst];
  function extreme(group: ReportGroup, label: string) {
    const tied = ordered.filter((g) => g.rank === group.rank);
    const identity = tied.length > 4
      ? `第 ${group.index + 1} 组等 ${tied.length} 组`
      : `第 ${tied.map((g) => g.index + 1).join("、")} 组`;
    return (
      <strong>
        {identity}{tied.length > 1 && "并列"}{label} {rate(group.result.returnPct, rates.get(group.index))}
      </strong>
    );
  }
  return (
    <div className="sr-ranking">
      <span>共同区间收益</span>
      {best.rank === worst.rank ? extreme(best, "第一") : (
        <>
          {extreme(best, pair ? "" : "最高")}
          {pair ? <div>领先　{extreme(worst, "")}</div> : extreme(worst, "最低")}
        </>
      )}
      <span className="sr-return-spread">
        收益 {left.index + 1} 减 {right.index + 1}{" "}
        <b>{pointDifference(left.result.returnPct, right.result.returnPct, " 个百分点")}</b>
      </span>
    </div>
  );
}

export function ComparisonMetricsHeading({
  groups,
  current,
  checkedPair = null,
  rates = comparisonRates(groups),
}: {
  groups: ReportGroup[];
  current: ReportGroup;
  checkedPair?: [number, number] | null;
  rates?: ReadonlyMap<number, string>;
}) {
  return (
    <div className="sr-metrics-heading" role="status">
      {rankedSpread(groups, checkedPair, rates)}
      <span className="sr-current-group">
        当前组合 <b>{current.index + 1} · {current.name}</b>　{rankLabel(groups, current)}
      </span>
    </div>
  );
}

export function ComparisonSummary({
  reverseDelta = false,
  endingLabels,
  emptyReason = "无共同有效交易日",
  mode = "净值",
  filter = "",
  groups,
  featured,
  active,
  select,
  scope,
}: {
  reverseDelta?: boolean;
  groups: ReportGroup[];
  featured: number[];
  endingLabels?: ReadonlyMap<number, string>;
  emptyReason?: string;
  mode?: string;
  filter?: string;
  active: number;
  select: (id: number) => void;
  scope?: { selected: boolean[]; failed: boolean[]; toggle: (id: number) => void };
}) {
  const rates = comparisonRates(groups);
  const endpoint = (g: ReportGroup) => comparisonValue(g, g.days.length - 1, mode, filter);
  const readings = endingLabels ?? comparisonLabels(groups, endpoint, mode);
  const participating = groups.filter((g) => g.days.length);
  const lastDate = participating[0]?.days.at(-1)?.date;
  const [first, second] = reverseDelta ? [participating[1], participating[0]] : participating;
  const paired = participating.length === 2;
  const metric = mode === "仓位" ? (filter ? ` ${filter} 仓位` : "总仓位") : mode;
  const ordered = [...groups].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const [editOrder, setEditOrder] = useState<number[] | null>(null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const adjust = useRef<HTMLButtonElement>(null);
  const enterEdit = useRef(false);
  const toggled = useRef<{ input: HTMLInputElement; top: number; listTop: number } | null>(null);
  const allFailed = scope?.failed.every(Boolean);
  const editing = !!scope && !!editOrder && !allFailed;
  const hasRanks = groups.some((g) => g.rank != null);
  const searchable = groups.length > 4;
  const term = searchable ? query.trim().toLowerCase() : "";
  const number = /^\d+$/.test(term) ? Number(term) : null;
  // Recompute ranks immediately, but keep the controls under the pointer until editing ends.
  const rows = editing
    ? [...groups].sort((a, b) => editOrder.indexOf(a.index) - editOrder.indexOf(b.index))
    : ordered;
  const visible = rows.filter((g) =>
    number === null ? g.name.toLowerCase().includes(term) : g.index + 1 === number,
  );
  const position = visible.findIndex((g) => g.index === active);
  const summary = useRef<HTMLDivElement>(null);
  const showLines = groups.length > 4 && featured.length > 0;
  function lineLabel(index: number) {
    if (index === active) return "当前 · ";
    if (!showLines) return "";
    if (featured.includes(index)) return "图上 · ";
    return featured.length === 4 ? `换下第 ${featured[3] + 1} 组 · ` : "";
  }
  const noMatch = !!term && !visible.length;
  function revealEmptySearch() {
    const input = search.current;
    if (input && document.activeElement === input && summary.current) revealReportFocus(input, summary.current);
  }
  useLayoutEffect(() => {
    if (!noMatch) return;
    revealEmptySearch();
    window.addEventListener("resize", revealEmptySearch);
    return () => window.removeEventListener("resize", revealEmptySearch);
  }, [noMatch, term]);

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target;
    if (
      searchable && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.key === "Home" || event.key === "End") &&
      (target instanceof HTMLButtonElement || target instanceof HTMLInputElement) &&
      summary.current?.contains(target)
    ) {
      // Stay in the same column. Moving focus must not change participation or the chart.
      const controls = summary.current.querySelectorAll<HTMLElement>(target.tagName + ":enabled");
      event.preventDefault();
      controls[event.key === "Home" ? 0 : controls.length - 1]?.focus();
    } else if (event.key === "Escape" && (query || editing)) {
      event.preventDefault();
      event.stopPropagation();
      if (query) {
        setQuery("");
        search.current?.focus();
      } else {
        setEditOrder(null);
        adjust.current?.focus();
      }
    } else if (event.key === "Enter" && event.target === search.current) {
      event.preventDefault();
      if (!visible.length) {
        if (noMatch) revealEmptySearch();
        return;
      }
      const first = summary.current?.firstElementChild?.querySelector<HTMLElement>("input:enabled, button:enabled");
      if (first) first.focus();
      else if (scope && !allFailed) {
        enterEdit.current = true;
        setEditOrder(ordered.map((g) => g.index));
      }
    }
  }
  useLayoutEffect(() => {
    const list = summary.current!;
    const mark = toggled.current;
    toggled.current = null;
    if (mark && list.contains(mark.input)) {
      // Adding or dropping the last comparable group can move the entire metrics panel above us.
      const listShift = list.getBoundingClientRect().top - mark.listTop;
      list.scrollTop += mark.input.getBoundingClientRect().top - mark.top - listShift;
      revealListRow(list, mark.input);
      const dy = mark.input.getBoundingClientRect().top - mark.top;
      if (Math.abs(dy) > 0.5) window.scrollBy({ top: dy, behavior: "instant" });
    } else if (enterEdit.current) {
      enterEdit.current = false;
      list.querySelector("input")?.focus();
    } else if (term) {
      if (document.activeElement === search.current) list.scrollTop = 0;
    } else if (!editing || !list.contains(document.activeElement)) {
      const row = list.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (row) revealListRow(list, row);
    }
  }, [active, position, term, editing, scope?.selected]);
  return (
    <aside className="st-card" onKeyDown={navigate}>
      <div className="sr-summary-title">
        <h2>比较摘要</h2>
        {scope && (
          <button
            ref={adjust}
            aria-expanded={editing}
            disabled={allFailed}
            onClick={() => setEditOrder(editing ? null : ordered.map((g) => g.index))}
          >
            {editing ? "完成" : "调整范围"}
          </button>
        )}
      </div>
      <p className="sr-summary-guide">
        {lastDate && <span>图示{metric} · 共同末日 {lastDate}</span>}
        {paired && (
          <strong className="sr-ending-difference">
            末日差值（{first.index + 1} 减 {second.index + 1}）{" "}
            {comparisonDelta(endpoint(first), endpoint(second), mode === "净值" ? "nav" : "points")}
          </strong>
        )}
        <span>{participating.length ? "共同首日净值 1.0000" : emptyReason} · 无同期基准</span>
        {participating[0]?.days.length === 1 ? (
          <span>仅一个共同交易日，区间收益与最大回撤不计算，不排名</span>
        ) : hasRanks && (
          <span>{editing ? "完成后按共同区间收益重排" : "共同区间收益降序，同值并列 · 点名称突出"}</span>
        )}
        {editing && <span>勾选参与比较与导出{scope.failed.some(Boolean) && "，失败组仅导出原因"}</span>}
      </p>
      {showLines && (
        <div role="status">
          图上第 {featured.map((index) => index + 1).join("、")} 组 · 当前第 {active + 1} 组
        </div>
      )}
      {searchable && (
        <input
          ref={search}
          className="sr-summary-search"
          type="search"
          aria-label="搜索组合名称或组号"
          placeholder="名称或组号 · 回车定位"
          onFocus={noMatch ? revealEmptySearch : undefined}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      )}
      <div ref={summary} className="sr-summary">
        {noMatch && <p role="status">没有匹配的组合，按 Esc 清空搜索。</p>}
        {visible.map((g) => {
          const failed = scope?.failed[g.index];
          const selected = scope?.selected[g.index];
          return (
            <div className="sr-summary-row" key={g.index}>
              {editing && (
                <label>
                  <input
                    type="checkbox"
                    aria-keyshortcuts={searchable ? "Home End" : undefined}
                    aria-label={(failed ? `附上第 ${g.index + 1} 组失败原因 ` : `纳入第 ${g.index + 1} 组 `) + g.name}
                    checked={selected}
                    onChange={({ currentTarget: input }) => {
                      toggled.current = {
                        input,
                        top: input.getBoundingClientRect().top,
                        listTop: summary.current!.getBoundingClientRect().top,
                      };
                      scope.toggle(g.index);
                    }}
                  />
                  {failed ? "仅导出" : "参与"}
                </label>
              )}
              <button
                aria-keyshortcuts={searchable && g.days.length ? "Home End" : undefined}
                onClick={() => select(g.index)}
                disabled={!g.days.length}
                aria-pressed={!!g.days.length && active === g.index}
              >
                <strong>
                  组合 <GroupName index={g.index} name={g.name} />
                </strong>
                {!!g.days.length && (
                  <>
                    <small>末日{metric}</small>
                    <span className="sr-ending-value" title={endpoint(g) ?? undefined}>
                      {readings.get(g.index) ?? "—"}
                    </span>
                  </>
                )}
                <small>
                  {!!g.days.length && lineLabel(g.index)}
                  {failed
                    ? `失败 · ${allFailed ? "" : selected ? "导出原因 · " : "不导出原因 · "}${g.reason}`
                    : selected === false
                      ? "未参与"
                      : rankLabel(groups, g)}
                </small>
                <span className="sr-return-value">
                  {!!g.days.length && <small>收益 </small>}
                  {rate(g.days.length ? g.result.returnPct : null, rates.get(g.index))}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

// Preserve experiment numbers even when the summary is sorted or the pair is reversed.
function groupNumbers(groups: ReportGroup[]) {
  const ranges: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const first = groups[i].index + 1;
    while (i + 1 < groups.length && groups[i + 1].index === groups[i].index + 1) i++;
    const last = groups[i].index + 1;
    if (last - first >= 4) ranges.push(first + "–" + last);
    else for (let n = first; n <= last; n++) ranges.push(String(n));
  }
  return "第 " + ranges.join("、") + " 组";
}

function ExportScope({ groups, disabledReason, id, canCheckPair }: {
  groups: ReportGroup[];
  disabledReason?: string;
  canCheckPair?: boolean;
  id?: string;
}) {
  const included = groups.filter(g => g.days.length);
  const reasons = groups.filter(g => !g.days.length);
  const ranked = included.filter(g => g.rank != null);
  const ranking = ranked.length ? ranked.length + " 组排名" : included[0]?.days.length === 1 ? "单日不排名" : "不排名";
  const allRanked = ranked.length > 0 && ranked.length === included.length;
  return (
    <span className="sr-checked-scope" id={id}>
      {disabledReason ? (
        <span>{disabledReason}，无法导出</span>
      ) : (
        <>
          {id && (
            <span className="sr-only">
              按勾选导出 {included.length} 组{reasons.length > 0 && `，另含 ${reasons.length} 组失败原因`} · {ranking}
              {canCheckPair ? " · 突出与核对不改范围" : " · 突出不改范围"}。
            </span>
          )}
          <span>{allRanked ? (id ? "已勾选 · 排名与导出" : "排名与导出") : "按勾选导出"} <strong>{groupNumbers(included)}</strong></span>
          {included.length > 4 && <span>共 {included.length} 组</span>}
          {!allRanked && <span>{ranked.length ? "排名 " + groupNumbers(ranked) : ranking}</span>}
          {reasons.length > 0 && <span>仅导出失败原因 {groupNumbers(reasons)}</span>}
        </>
      )}
    </span>
  );
}

export function ComparisonScope({ groups, disabledReason, id, canCheckPair, active, valid, pair, metric }: {
  metric?: string;
  groups: ReportGroup[];
  disabledReason?: string;
  canCheckPair: boolean;
  id?: string;
  active: number;
  valid: ReportGroup[];
  pair: [number, number] | null;
}) {
  const direction = pair ?? (valid.length === 2 ? [valid[0].index, valid[1].index] : null);
  const label = !pair ? "明细差值" : valid.length === 2 ? "差值方向" : "两组核对";
  return (
    <span className={id ? "sr-scope-line" : "sr-pair-scope"} role="group" aria-label={id ? "图表与明细范围" : "当前比较明细范围"}>
      <ExportScope groups={groups} disabledReason={disabledReason} id={id} canCheckPair={canCheckPair} />
      {groups.some(g => g.index === active && g.days.length) && <span>{metric ? metric + "图" : "图表"}突出 <strong>第 {active + 1} 组</strong></span>}
      {direction ? (
        <span>{label} <strong>{direction[0] + 1} 减 {direction[1] + 1}</strong></span>
      ) : canCheckPair && <span>明细 · 全部组合</span>}
    </span>
  );
}

export function pairOptions(groups: ReportGroup[]) {
  const valid = groups.filter((g) => g.days.length && g.result.returnPct !== null);
  return { valid, available: groups.length > 2 && valid.length >= 2 };
}

type TableProps = {
  exportReason?: string;
  metric?: string;
  drawdowns?: ReadonlyMap<number, string>;
  jumpToPair?: Ref<() => void>;
  initialPair?: [number, number] | null;
  onPairChange?: (pair: [number, number] | null) => void;
  item: Experiment;
  groups: ReportGroup[];
  active: number;
  selected: boolean[];
  failed?: boolean[];
  select: (id: number) => void;
  toggle: (id: number) => void;
};

// Narrow rows put both values below their label. Repeat the label in the
// fixed header only while it is covered and its values are still in view.
function ContinuedMetric() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current!;
    const table = slot.closest("table")!;
    const head = table.tHead!;
    const body = table.tBodies[0];
    let clipped: HTMLTableCellElement[] = [];
    function clearClips() {
      for (const cell of clipped) {
        cell.style.removeProperty("clip-path");
        cell.style.removeProperty("--sr-value-offset");
      }
      clipped = [];
    }
    function continuedLabel(row: HTMLTableRowElement, edge: number, stacked: boolean) {
      const range = document.createRange();
      let nameCovered = false;
      let readableValue = false;
      const cuts = new Map<HTMLTableCellElement, number>();
      const offsets = new Map<HTMLTableCellElement, number>();
      for (const cell of row.cells) {
        range.selectNodeContents(cell);
        const lines = Array.from(range.getClientRects()).filter(line => line.height);
        // Borrow only the space above the bottom border for a single line.
        // Inline boxes and their text can return duplicate rectangles.
        const first = lines[0];
        if (stacked && cell.hasAttribute("data-group") && first && first.top < edge && first.bottom > edge &&
            lines.every(line => line.top === first.top && line.bottom === first.bottom) &&
            edge + first.height <= Math.min(window.innerHeight, cell.getBoundingClientRect().bottom - 1)) {
          offsets.set(cell, edge - first.top);
          readableValue = true;
          continue;
        }
        for (const line of lines) {
          const visible = Math.min(window.innerHeight, line.bottom) - Math.max(edge, line.top);
          // A clipped row can still have its entire name below the header.
          if (stacked && cell.cellIndex === 0) {
            if (line.top >= edge - 0.5) continue;
            nameCovered = true;
          } else if (line.top >= edge && visible >= line.height * (2 / 3)) {
            readableValue = true;
            continue;
          }
          // Trim only the fragment crossing the header. Wrapped lines below
          // it and the other group's value must keep their original positions.
          if (line.top < edge && line.bottom > edge) {
            // The exact value's screen-reader text can end above its visible approximation.
            const bottom = line.bottom - cell.getBoundingClientRect().top;
            cuts.set(cell, Math.max(cuts.get(cell) ?? 0, bottom));
          }
        }
      }
      for (const [cell, offset] of offsets) {
        cell.style.setProperty("--sr-value-offset", `${offset}px`);
        clipped.push(cell);
      }
      for (const [cell, top] of cuts) {
        cell.style.clipPath = `inset(${top}px 0 0)`;
        clipped.push(cell);
      }
      return nameCovered && readableValue ? row.cells[0].textContent ?? "" : "";
    }
    function update() {
      clearClips();
      const stacked = slot.offsetHeight > 0;
      const heading = head.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      // Release when execution would be covered. On the way back, restore
      // controls only once the principal values and rates fit below them.
      const released = stacked && window.innerHeight <= 479 && body.rows.length >= 4 &&
        bounds.bottom < window.innerHeight - 0.5 &&
        (head.hasAttribute("data-released")
          ? body.rows[body.rows.length - 4].cells[1]
          : body.rows[body.rows.length - 2]).getBoundingClientRect().top < heading.height - 0.5;
      // Ordinary columns share one line with their metric name. They may
      // scroll inside the table, so use the actual sticky header boundary.
      const edge = !stacked ? heading.bottom : released ? 34 : Math.max(heading.height, bounds.top);
      let label = "";
      if (edge > 0 && bounds.top < edge - 0.5 && bounds.bottom > edge + 0.5) {
        for (const row of body.rows) {
          const rect = row.getBoundingClientRect();
          if (rect.bottom <= edge + 0.5) continue;
          if (rect.top < edge - 0.5) label = continuedLabel(row, edge, stacked);
          break;
        }
      }
      head.toggleAttribute("data-released", released);
      const caption = released ? label : "";
      if (body.dataset.continued !== caption) body.dataset.continued = caption;
      const headerLabel = released ? "" : label;
      if (slot.textContent !== headerLabel) slot.textContent = headerLabel;
    }
    const observer = new ResizeObserver(update);
    observer.observe(head);
    observer.observe(body);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    update();
    return () => {
      clearClips();
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, []);
  return <span className="sr-continued-metric" ref={ref} aria-hidden="true" />;
}

function RowNavigation() {
  function jump(button: HTMLButtonElement, block: "start" | "end") {
    const frame = button.closest<HTMLElement>(".sr-comparison")!;
    // Paired tables scroll with the page. Paged columns also have their own scrollport.
    frame.scrollTop = block === "start" ? 0 : frame.scrollHeight;
    frame.scrollIntoView({ block, inline: "nearest" });
  }
  return (
    <div className="sr-row-navigation">
      <button type="button" onClick={event => jump(event.currentTarget, "start")}>首行</button>
      <button type="button" onClick={event => jump(event.currentTarget, "end")}>末行</button>
    </div>
  );
}

function pageRows(frame: HTMLDivElement, down: boolean) {
  const table = frame.querySelector("table")!;
  const bounds = frame.getBoundingClientRect();
  if (!down && table.tHead!.hasAttribute("data-released") && bounds.bottom > 0) {
    frame.scrollIntoView({ block: "end", inline: "nearest", behavior: "instant" });
    return true;
  }
  const heading = table.tHead!.getBoundingClientRect();
  const internal = frame.dataset.pair === "false";
  const top = Math.max(0, heading.bottom);
  const bottom = Math.min(window.innerHeight, bounds.top + frame.clientHeight);
  if (bottom <= top) return false;

  // Start the next page with the first unread row, including a partially visible one.
  const rows = Array.from(table.tBodies[0].rows, row => row.getBoundingClientRect());
  const next = down ? rows.find(row => row.bottom > bottom + 0.5) : rows.findLast(row => row.top < top - 0.5);
  if (!next) return false;
  if (internal) {
    const previous = frame.scrollTop;
    frame.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const end = bounds.top + frame.clientHeight;
    let offset = down ? next.top - heading.bottom : next.bottom - end;
    // Keep a row of context on intermediate pages, but always finish a
    // reachable last page in one move. Measure wrapped rows individually.
    const remaining = down ? frame.scrollHeight - frame.clientHeight - previous : previous;
    if (remaining > Math.abs(offset) + 0.5) {
      const visible = rows.filter(row => row.top >= top - 0.5 && row.bottom <= bottom + 0.5);
      if (visible.length >= 4) {
        offset = down ? visible[visible.length - 1].top - heading.bottom : visible[0].bottom - end;
      }
    }
    if (down ? offset > 0 : offset < 0) frame.scrollTop += offset;
    return previous !== frame.scrollTop || bounds.top !== frame.getBoundingClientRect().top;
  }

  // The paired layout scrolls with the page. Stop at the table edge on a short last page.
  const offset = down
    ? Math.min(next.top - heading.height, bounds.bottom - window.innerHeight)
    : Math.max(next.bottom - window.innerHeight, bounds.top);
  if (down ? offset <= 0 : offset >= 0) return false;
  const previous = window.scrollY;
  window.scrollBy({ top: offset, behavior: "instant" });
  return previous !== window.scrollY;
}

export function ComparisonTable({ item, exportReason, metric, groups, drawdowns = comparisonDrawdowns(groups), active, selected, failed, select, toggle, jumpToPair, initialPair, onPairChange }: TableProps) {
  const allFailed = failed?.every(Boolean);
  const rates = comparisonRates(groups);
  const { valid, available } = pairOptions(groups);
  const [pair, setPair] = useState<[number, number] | null>(initialPair ?? null);
  useLayoutEffect(() => onPairChange?.(pair), [pair, onPairChange]);
  const leftGroup = pair && valid.find((g) => g.index === pair[0]);
  const rightGroup = pair && valid.find((g) => g.index === pair[1]);
  // Losing either group closes the check. Never silently substitute another strategy.
  const checking = groups.length > 2 && !!leftGroup && !!rightGroup;
  if (pair && !checking) setPair(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const detail = useResizeFocus<HTMLElement>(".sr-table-views button, .sr-pair-check select");
  function exitPair(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    setPair(null);
    allButton.current?.focus();
  }
  const groupSelect = useGroupSelect();
  const leftPicker = useRef<HTMLSelectElement>(null);
  const pendingJump = useRef(false);
  function focusPair() {
    const picker = leftPicker.current;
    picker?.focus({ preventScroll: true });
    picker?.closest(".sr-detail-title")?.scrollIntoView?.({ block: "start" });
  }
  function openPair() {
    setPair([valid[0].index, valid[1].index]);
  }
  useImperativeHandle(jumpToPair, () => () => {
    if (!available) return;
    if (checking) return focusPair();
    pendingJump.current = true;
    openPair();
  });
  useLayoutEffect(() => {
    if (pendingJump.current && checking) focusPair();
    pendingJump.current = false;
  }, [checking]);
  const highlightId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const media = window.matchMedia?.("(max-height: 479px)");
    if (!media) return;
    const update = () => setShort(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const paired = valid.length === 2;
  // Reserve the difference slot only where it fits without an extra scroll stop.
  const [spare, setSpare] = useState(false);
  const reserve = !paired && (groups.length === 2 || spare);
  const count = groups.length + Number(paired || reserve);
  const longNames = groups.filter((g) => g.name.length > 12);
  const toggled = useRef<{ input: HTMLInputElement; top: number } | null>(null);
  const [page, setPage] = useState({ first: 0, size: count });
  const anchor = useRef(0);
  const left = page.first > 0;
  const right = page.first + page.size < count;
  const paging = left || right;
  useLayoutEffect(() => {
    const frame = viewport.current!;
    const table = frame.querySelector("table")!;
    const heading = table.tHead!.rows[0].cells[0];
    let timer: number;
    let width = 0;
    let size = count;
    function show(first: number) {
      first = Math.min(Math.max(0, first), count - size);
      if (size < count) anchor.current = first === count - size ? Infinity : first;
      frame.scrollLeft = Math.round(first * width);
      setPage((prev) => (prev.first === first && prev.size === size ? prev : { first, size }));
    }
    function revealFocus() {
      const cell = document.activeElement?.closest("th");
      if (!cell || cell.cellIndex === 0 || !table.contains(cell) || size === count) return;
      const index = cell.cellIndex - 1;
      const first = Math.round(frame.scrollLeft / width);
      if (index < first) show(index);
      else if (index >= first + size) show(index - size + 1);
    }
    function measure() {
      // Observation temporarily hides this report. Keep its column anchor until return.
      if (!frame.clientWidth) return;
      const label = heading.getBoundingClientRect().width;
      const space = frame.clientWidth - label;
      setSpare(groups.length > 2 && space >= (groups.length + 1) * 188);
      size = groups.length <= 2 ? count : Math.max(1, Math.min(count, Math.floor(space / 188)));
      width = space / size;
      table.style.width = size === count ? "100%" : label + count * width + "px";
      show(anchor.current);
      revealFocus();
    }
    function settle() {
      window.clearTimeout(timer);
      if (!frame.clientWidth || size === count) return;
      const first = Math.round(frame.scrollLeft / width);
      if (Math.abs(frame.scrollLeft - first * width) <= 0.5) {
        show(first);
        return;
      }
      timer = window.setTimeout(() => {
        if (frame.clientWidth) show(Math.round(frame.scrollLeft / width));
      }, 100);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    frame.addEventListener("scroll", settle);
    frame.addEventListener("focusin", revealFocus);
    measure();
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      frame.removeEventListener("scroll", settle);
      frame.removeEventListener("focusin", revealFocus);
    };
  }, [count, groups.length]);
  useLayoutEffect(() => {
    // The chart and event feed above can shrink when a group is excluded.
    const mark = toggled.current;
    toggled.current = null;
    if (!mark || !mark.input.isConnected) return;
    const dy = mark.input.getBoundingClientRect().top - mark.top;
    if (Math.abs(dy) > 0.5) window.scrollBy({ top: dy, behavior: "instant" });
  }, [selected]);
  function scroll(direction: number) {
    const frame = viewport.current!;
    const available = frame.clientWidth - frame.querySelector("th")!.getBoundingClientRect().width;
    frame.scrollLeft += direction * available;
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.target !== event.currentTarget ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (short && (event.key === "PageUp" || event.key === "PageDown")) {
      if (pageRows(event.currentTarget, event.key === "PageDown")) event.preventDefault();
      return;
    }
    if (checking || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    if (!paging) return;
    event.preventDefault();
    if (event.key === "Home" || event.key === "End") {
      event.currentTarget.scrollLeft = event.key === "Home" ? 0 : event.currentTarget.scrollWidth;
    } else {
      scroll(event.key === "ArrowLeft" ? -1 : 1);
    }
  }
  const metrics = [
    "区间收益",
    "排名",
    "最大回撤",
    "费用",
    "滑点",
    "状态",
    "初始本金",
    "费率 / 卖税 / 滑点",
    "执行 · 次日开盘",
    "实际覆盖",
  ] as const;
  type Deltas = Partial<Record<Exclude<(typeof metrics)[number], "区间收益" | "最大回撤">, string>> & {
    区间收益: ReturnType<typeof comparisonDelta>;
    最大回撤: ReturnType<typeof comparisonDelta>;
  };
  function differences(a: ReportGroup, b: ReportGroup): Deltas {
    return {
      区间收益: pointDifference(a.result.returnPct, b.result.returnPct, " 百分点"),
      最大回撤: pointDifference(a.result.maxDrawdownPct, b.result.maxDrawdownPct, " 百分点"),
      费用: costDifference(a.result.fees, b.result.fees),
      滑点: costDifference(a.result.slippage, b.result.slippage),
    };
  }
  const deltas = paired ? differences(valid[0], valid[1]) : null;
  const fees = comparisonLabels(groups, (g) => g.result.fees, "金额");
  const slippage = comparisonLabels(groups, (g) => g.result.slippage, "金额");
  const headers = groups.map(({ index, name, days }) => ({ index, name, days, ...groupLabel(name) }));
  const columns = groups.map((group) => {
    const { index: i, result: r, days } = group;
    const allocation = item.draft.groups[i];
    const method = item.preview!.groups[i].method;
    const eligible = !!days.length && r.returnPct !== null;
    return {
      区间收益: rate(eligible ? r.returnPct : null, rates.get(i)),
      最大回撤: rate(eligible ? r.maxDrawdownPct : null, drawdowns.get(i)),
      费用: fees.get(i) ?? "—",
      滑点: slippage.get(i) ?? "—",
      排名: group.rank == null ? "—" : rankLabel(groups, group),
      状态: group.reason || "可比",
      初始本金: exactAmount(new Decimal(r.principal)),
      "费率 / 卖税 / 滑点": [allocation.fee, allocation.tax, allocation.slippage]
        .map((v) => v + "%")
        .join(" / "),
      "执行 · 次日开盘":
        (method.rebalance === "daily" ? "每日调仓" : "初选持有") + " · " + method.quantity + " 股",
      实际覆盖: days.length ? (
        <span className="sr-coverage">
          {days[0].date} <span>至 {days.at(-1)!.date}</span>
        </span>
      ) : (
        "—"
      ),
    };
  });
  function metricRows(visible: ReportGroup[], deltas: ReturnType<typeof differences> | null, reserve = false) {
    return (
      <tbody data-columns={visible.length === 2 ? `左 ${visible[0].index + 1} 组　右 ${visible[1].index + 1} 组` : undefined}>
        {metrics.map((label) => (
          <tr
            key={label}
            data-label={label}
            data-wide={
              (label === "初始本金" || label === "费用" || label === "滑点") &&
              (visible.some(({ index }) => columns[index][label].length > 15) || (deltas?.[label]?.length ?? 0) > 15)
            }
          >
            <th scope="row">{label === "排名" ? "共同区间收益排名" : label}</th>
            {visible.map(({ index, days }) => (
              <td key={index} data-group={index + 1} data-active={!!days.length && index === active}>
                <span className="sr-metric-value">{columns[index][label]}</span>
              </td>
            ))}
            {reserve && <td className="sr-await-pair">—</td>}
            {deltas && (
              <td className="sr-delta">
                {deltas[label] ?? "—"}
                {paging && visible.length > 2 && deltas[label] && deltas[label] !== "—" && (
                  <span className="sr-delta-values">
                    {valid.map(({ index }) => (
                      <span key={index}>
                        <span>{index + 1}组</span> {columns[index][label]}
                      </span>
                    ))}
                  </span>
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    );
  }
  function picker(current: ReportGroup, other: ReportGroup, isLeft: boolean) {
    function choose(value: string) {
      const next = Number(value);
      const opposite = next === other.index ? current.index : other.index;
      setPair(isLeft ? [next, opposite] : [opposite, next]);
    }
    return (
      <th scope="col" data-group={current.index + 1}>
        <select
          ref={isLeft ? leftPicker : undefined}
          aria-label={isLeft ? "核对左组" : "核对右组"}
          title={`${current.index + 1} · ${current.name}`}
          value={current.index}
          {...groupSelect(valid.map(({ index }) => index + 1), choose)}
        >
          {valid.map(({ index, name }) => (
            <option key={index} value={index}>
              {index + 1} · {name}
            </option>
          ))}
        </select>
        <div className="sr-pair-name" data-long={current.name.length > 12}>
          <GroupName index={current.index} name={current.name} />
        </div>
      </th>
    );
  }
  return (
    <section ref={detail} className="st-card" onKeyDown={checking ? exitPair : undefined}>
      <div className="st-actions sr-detail-title">
        <div className="st-actions">
          <h2>比较明细</h2>
          {available && (
            <div className="st-actions sr-table-views" role="group" aria-label="明细视图">
              <button ref={allButton} aria-pressed={!checking} onClick={() => setPair(null)}>
                全部组合
              </button>
              <button aria-pressed={checking} onClick={() => !checking && openPair()}>
                两组核对
              </button>
            </div>
          )}
        </div>
        {!checking && paging && (
          <div className="st-actions sr-scroll">
            <span role="status">
              第 {page.first + 1}–{page.first + page.size} 列 / {count} ·{" "}
              {left ? (right ? "两侧还有列" : "已到最右侧") : "右侧还有列"}
            </span>
            <button aria-disabled={!left} onClick={() => left && scroll(-1)}>
              ← 向左滚动
            </button>
            <button aria-disabled={!right} onClick={() => right && scroll(1)}>
              向右滚动 →
            </button>
          </div>
        )}
        {checking && <span>Esc 返回全部 {groups.length} 组</span>}
        <ComparisonScope
          metric={metric}
          groups={groups.filter(g => selected[g.index])}
          active={active}
          valid={valid}
          pair={checking ? pair : null}
          canCheckPair={available}
          disabledReason={exportReason}
        />
        {checking && (
          <div className="sr-pair-check">
            <div
              className="sr-table sr-comparison"
              data-pair="true"
              role="region"
              aria-label="两组核对"
              tabIndex={short ? 0 : undefined}
              aria-keyshortcuts={short ? "PageUp PageDown" : undefined}
              onKeyDown={navigate}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-check-label">核对组合</span>
                      <RowNavigation />
                    </th>
                    {picker(leftGroup, rightGroup, true)}
                    {picker(rightGroup, leftGroup, false)}
                    <th scope="col" className="sr-delta">
                      差值（{leftGroup.index + 1} 减 {rightGroup.index + 1}）
                      <ContinuedMetric />
                    </th>
                  </tr>
                </thead>
                {metricRows([leftGroup, rightGroup], differences(leftGroup, rightGroup))}
              </table>
            </div>
          </div>
        )}
      </div>
      <p>
        {!checking && paging && "表内 ← → 翻列，Home / End 到首尾。"}
        {!checking && "点名称突出，最多四条曲线。"}
        {groups.some((g) => g.days.length === 1)
          ? "仅一个共同交易日，区间收益与最大回撤不计算，仍可查看末日回撤。"
          : "收益按共同首日收盘重算，按原值降序排名，同值并列。"}
        回撤保留历史峰值。费用含税，成交价含滑点。
      </p>
      {!!longNames.length && (
        <details className="sr-matrix-names">
          <summary>核对完整名称</summary>
          {longNames.map(({ index, name }) => (
            <p key={index}>组合 {index + 1} · {name}</p>
          ))}
        </details>
      )}
      <div
        ref={viewport}
        hidden={checking}
        className="sr-table sr-comparison"
        data-pair={groups.length === 2}
        tabIndex={0}
        role="region"
        aria-label="比较明细"
        aria-keyshortcuts={[paging && "ArrowLeft ArrowRight Home End", short && "PageUp PageDown"].filter(Boolean).join(" ") || undefined}
        onKeyDown={navigate}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">
                <div className="sr-group-actions">
                  <span>比较范围</span>
                  <span id={highlightId}>突出曲线</span>
                </div>
                <RowNavigation />
              </th>
              {headers.map(({ index: i, name, days, label, version }) => (
                <th key={i} scope="col" data-group={i + 1}>
                  <div className="sr-group">
                    <label className="sr-choose">
                      <input
                        type="checkbox"
                        aria-label={(failed?.[i] ? "导出失败原因 " : "参与比较 ") + (i + 1) + " " + name}
                        disabled={allFailed}
                        checked={selected[i]}
                        onChange={({ currentTarget: input }) => {
                          toggled.current = { input, top: input.getBoundingClientRect().top };
                          // Appending a difference column must not move an end-anchored group.
                          anchor.current = page.first;
                          toggle(i);
                        }}
                      />
                      {failed?.[i] ? "导出失败原因" : "参与比较"}
                    </label>
                    <button
                      title={name}
                      aria-label={i + 1 + " · " + name}
                      aria-describedby={days.length ? highlightId : undefined}
                      disabled={!days.length}
                      onClick={() => select(i)}
                      aria-pressed={!!days.length && i === active}
                    >
                      <span>
                        {i + 1} · {label}
                      </span>
                      {version}
                    </button>
                  </div>
                </th>
              ))}
              {reserve && <th scope="col" className="sr-await-pair">
                两组可比时显示差值
                {groups.length === 2 && <ContinuedMetric />}
              </th>}
              {paired && (
                <th scope="col" className="sr-delta">
                  差值（{valid[0].index + 1} 减 {valid[1].index + 1}）
                  {groups.length === 2 && <ContinuedMetric />}
                </th>
              )}
            </tr>
          </thead>
          {metricRows(groups, deltas, reserve)}
        </table>
      </div>
    </section>
  );
}
