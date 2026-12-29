import { createPortal } from "react-dom";
import Decimal from "decimal.js";
import { type KeyboardEvent, useId, useRef, useLayoutEffect, useState } from "react";
import { reportPercent } from "./report-percent";
import { trapDialogTab } from "./dialog-focus";
import { comparisonDelta, comparisonLabels, comparisonPercentages, comparisonValue, GroupName, revealReportFocus } from "./comparison";
import type { ReportGroup } from "./report-data";
import "./report-chart.css";

export type Line = {
  name: string;
  values: (string | null)[];
  targets?: (string | null)[];
  group?: number;
  slot?: number;
};
const colors = ["#6ca8ff", "#ba9aff", "#37cdcc", "#ffa957"];
const dashes = ["", "9 5", "3 4", "10 3 2 3"];
type ChartProps = {
  dates: string[];
  lines: Line[];
  endingLabels?: ReadonlyMap<number, string>;
  active: number;
  select: (id: number) => void;
  unit: string;
  comparisonMetric?: string;
  comparisonReading?: { date?: string; pin: (date: string) => void };
  headline?: HTMLDivElement | null;
  readingPair?: { group: number; name: string; valueAt: (day: number) => string | null }[];
};

function scrollPositionList(event: KeyboardEvent<HTMLSpanElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const list = event.currentTarget;
  // Keep paging at either boundary from scrolling the entire report.
  switch (event.key) {
    case "Home":
      list.scrollTop = 0;
      break;
    case "End":
      list.scrollTop = list.scrollHeight - list.clientHeight;
      break;
    case "PageDown":
    case "PageUp":
      list.scrollTop += event.key === "PageDown" ? list.clientHeight : -list.clientHeight;
      break;
    default:
      return;
  }
  event.preventDefault();
}

function pointChange(diff: Decimal, tinyUp: string, tinyDown: string) {
  const amount = reportPercent(diff, " 个百分点", diff.abs().lt("0.01") ? 6 : 2, true);
  return diff.abs().lt("0.000001") ? (diff.gt(0) ? tinyUp : tinyDown) + " " + amount : amount;
}

export function ReportChart(props: ChartProps) {
  // Keep the four styles attached to group IDs even when filtering changes line order.
  const [owners, setOwners] = useState(() => colors.map((_, i) => i));
  const groups = props.lines.map((line) => line.group);
  const slots = [...owners];
  for (const group of groups) {
    if (group === undefined || slots.includes(group)) continue;
    const preferred = group % colors.length;
    const free = groups.includes(slots[preferred])
      ? slots.findIndex((owner) => !groups.includes(owner))
      : preferred;
    if (free >= 0) slots[free] = group;
  }
  if (slots.some((group, i) => group !== owners[i])) setOwners(slots);
  const lines = props.lines.map((line) => {
    const slot = line.group === undefined ? -1 : slots.indexOf(line.group);
    return slot < 0 ? line : { ...line, slot };
  });
  // resultLines always puts cash first for a single group's position series.
  const position =
    props.unit === "%" &&
    props.lines[0]?.name === "现金" &&
    props.lines[0].group === undefined &&
    props.dates.length > 0;
  const series = position ? `position-${props.active}` : props.comparisonReading ? "comparison" : "result";
  return <Chart key={series} {...props} lines={lines} position={position} />;
}

function chartScale(lines: Line[], comparisonNav: boolean, focused = false) {
  const points = lines.flatMap((l) => l.values.filter((v) => v !== null).map(Number));
  const top = points.length ? Math.max(...points) : 1,
    bottom = points.length ? Math.min(...points) : 0;
  // A rebased series can move below the eight-place tick precision.
  // Keep the shared baseline visible without stretching rounding noise to chart height.
  const microNav =
    comparisonNav && top - bottom < 0.000001 &&
    (top !== bottom || lines.some((line) =>
      line.values.some((v) => v != null && !new Decimal(v).eq(top)),
    ));
  const padding = microNav ? 0.0000005 : (top - bottom || Math.abs(top) * 0.01 || 1) * 0.12;
  const hi = top + padding,
    lo = bottom - padding;
  const precision = Math.max(0, 2 - Math.floor(Math.log10(hi - lo)));
  const decimals = Math.min(focused ? 14 : 8, precision);
  return { hi, lo, decimals, microNav, hasPoints: points.length > 0 };
}

// Two significant digits of the smallest gap keep differences readable even
// when adjacent values straddle a rounding boundary. Let collision handling
// refine individual readings further if the shared six places are insufficient.
function drawdownDecimals(values: (string | null)[], axis: number) {
  const sorted = values.flatMap((v) => v === null ? [] : [new Decimal(v)]).sort((a, b) => a.cmp(b));
  let decimals = Math.max(2, axis);
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].minus(sorted[i - 1]);
    if (gap.gt(0)) decimals = Math.max(decimals, Math.min(6, 1 - gap.e));
  }
  return decimals;
}

// Match the visible axis, but resolve rounding collisions across every participant,
// including groups outside the four visible lines.
export function comparisonReadings(groups: ReportGroup[], lines: Line[], mode: string, filter: string) {
  // Keep the maximum stable across tabs. Round both readings together so a
  // recovery from a nearby low still looks different from that low.
  const featured = new Set(lines.map((line) => line.group));
  const participants = groups.filter((g) => g.days.length);
  const drawdownLines = mode === "回撤" ? lines : participants.filter((g) => featured.has(g.index)).map((g) => ({
    name: g.name,
    values: g.days.map((_, j) => comparisonValue(g, j, "回撤", "")),
  }));
  const axis = chartScale(drawdownLines, false);
  const ends = participants.map((g) => comparisonValue(g, g.days.length - 1, "回撤", ""));
  const lows = participants.map((g) => g.result.returnPct === null ? null : g.result.maxDrawdownPct);
  const readings = [...ends, ...lows];
  const labels = comparisonPercentages(readings, drawdownDecimals(readings, axis.decimals));
  const drawdowns = new Map<number, string>();
  const endingLabels = new Map<number, string>();
  participants.forEach((g, i) => {
    if (lows[i] != null) drawdowns.set(g.index, labels[participants.length + i]);
    if (ends[i] != null) endingLabels.set(g.index, labels[i]);
  });
  if (mode === "回撤") return { endingLabels, drawdowns };
  const { decimals, microNav } = chartScale(lines, mode === "净值");
  const endpoint = (g: ReportGroup) => comparisonValue(g, g.days.length - 1, mode, filter);
  if (microNav) {
    const labels = new Map<number, string>();
    for (const group of groups) {
      const raw = endpoint(group);
      if (raw !== null) labels.set(group.index, new Decimal(raw).toFixed());
    }
    return { endingLabels: labels, drawdowns };
  }
  return { endingLabels: comparisonLabels(groups, endpoint, mode, Math.max(2, decimals)), drawdowns };
}

function Chart({ dates, comparisonReading, lines, active, select, unit, comparisonMetric, position, endingLabels, readingPair, headline }: ChartProps & { position: boolean }) {
  const deltaId = useId();
  const [focused, setFocused] = useState(false);
  const plotted = focused ? lines.slice(1) : lines;
  const ref = useRef<SVGSVGElement>(null);
  const legend = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const control = document.activeElement;
    if (control instanceof HTMLButtonElement && legend.current?.contains(control)) revealReportFocus(control);
  }, [active]);
  const [w, setWidth] = useState(660);
  const picker = useRef<HTMLDialogElement>(null);
  const [hover, setHover] = useState<number>();
  const [localDate, setLocalDate] = useState<string>();
  const pinned = comparisonReading ? comparisonReading.date : localDate;
  const comparison = lines.some((line) => line.group !== undefined) && dates.length > 0;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width) setWidth(e.contentRect.width);
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const { hi, lo, decimals, microNav, hasPoints } = chartScale(plotted, comparison && !unit, focused);
  const label = (v: number) =>
    focused && v !== 0 && Math.abs(v) < 10 ** -Math.min(decimals, 8)
      ? v.toExponential(3) + unit
      : v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) +
        unit;
  const left = Math.max(label(hi).length, label(lo).length) * 7 + 12;
  const x = (i: number) => left + (w - left - 24) * (dates.length === 1 ? 0.5 : i / (dates.length - 1));
  const y = (v: number) => 18 + (240 * (hi - v)) / (hi - lo);
  const ticks = Math.min(dates.length, Math.max(2, Math.floor((w - left) / 86)));
  const saved = pinned ? dates.indexOf(pinned) : -1;
  const selected =
    hover !== undefined && hover < dates.length ? hover : saved >= 0 ? saved : dates.length - 1;
  const name = (line: Line) => (line.group === undefined ? line.name : line.group + 1 + " · " + line.name);
  // A detail pair can include groups outside the four plotted series. Read only
  // the inspected day for those groups, without changing curve slots or axes.
  const readingsAtDate = lines.map(line => ({ group: line.group, name: line.name, raw: line.values[selected] }));
  const pairIndices = readingPair?.map(item => {
    const visible = lines.findIndex(line => line.group === item.group);
    if (visible >= 0) return visible;
    readingsAtDate.push({ group: item.group, name: item.name, raw: item.valueAt(selected) });
    return readingsAtDate.length - 1;
  }) ?? (comparison && lines.length === 2 ? [0, 1] : []);
  const [first, second] = pairIndices.map(i => readingsAtDate[i]);
  const firstGroup = first?.group;
  const secondGroup = second?.group;
  const paired = firstGroup !== undefined && secondGroup !== undefined;
  const baseline = comparison && lines.length > 2 && lines.length <= 4
    ? paired ? second : readingsAtDate.find(item => item.group === active)
    : undefined;
  const reference = baseline?.raw;
  const differences = baseline ? lines.map(({ values }) =>
    reference == null || values[selected] == null ? null : new Decimal(values[selected]).minus(reference),
  ) : [];
  const maxDifference = differences.reduce<Decimal>(
    (max, value) => value && value.abs().gt(max) ? value.abs() : max,
    new Decimal(0),
  );
  const values = selectedValues();
  function selectedValues() {
    if (endingLabels && selected === dates.length - 1)
      return readingsAtDate.map(item => endingLabels.get(item.group!) ?? "—");
    const raws = readingsAtDate.map(item => item.raw);
    if (comparison && unit === "%") return comparisonPercentages(raws, decimals);
    const labels = raws.map((raw) => {
      if (raw == null) return "—";
      if (microNav) return new Decimal(raw).toFixed();
      return position ? reportPercent(raw) : label(Number(raw));
    });
    if (!comparison || microNav) return labels;
    // Axis precision can hide real net value differences, including beyond Number precision.
    const exact = raws.map((raw) => raw == null ? null : new Decimal(raw).toString());
    return labels.map((display, i) => {
      const raw = exact[i];
      if (raw == null) return display;
      const collision = labels.some((other, j) => other === display && exact[j] !== raw);
      const roundedToZero = raw !== "0" && /^-?0(\.0+)?$/.test(display);
      return collision || roundedToZero ? raw : display;
    });
  }
  const previous = dates[selected - 1];
  const readings = position
    ? lines.map((line, i) => {
        const now = line.values[selected],
          prior = line.values[selected - 1];
        const diff = now == null || prior == null ? null : new Decimal(now).minus(prior);
        const priorLabel = previous ? reportPercent(prior) : "";
        // Use the change itself to choose precision, including moves across a rounding boundary.
        const precision = diff && !diff.isZero() && diff.abs().lt("0.01") ? Math.max(6, -diff.e) : 0;
        const endpoint = (raw: string | null, label: string) =>
          precision && raw != null ? new Decimal(raw).toFixed(precision) + "%" : label;
        const previousValue = endpoint(prior, priorLabel);
        const currentValue = endpoint(now, values[i]);
        const target = line.targets?.[selected] ?? null;
        const gap = now == null || target == null ? null : new Decimal(now).minus(target);
        const row = {
          label: name(line) + " " + (previous ? previousValue + " → " : "") + currentValue,
          previousValue,
          currentValue,
          name: name(line),
          slot: line.slot ?? i,
          diff,
          target: i === 0 ? "不适用" : reportPercent(target),
          gap: gap == null ? "—" : gap.isZero() ? "一致" : pointChange(gap, "高于", "低于"),
        };
        if (!previous) return { ...row, direction: "first", change: "区间首日" };
        if (!diff) return { ...row, direction: "unknown", change: "缺少估值" };
        if (diff.isZero()) return { ...row, direction: "flat", change: "持平" };
        return { ...row, direction: diff.gt(0) ? "up" : "down", change: pointChange(diff, "升", "降") };
      })
    : [];
  // Use one magnification for all rows, including cash even when the main chart is focused.
  const peak = readings.reduce(
    (max, { diff }) => (diff && diff.abs().gt(max) ? diff.abs() : max),
    new Decimal(0),
  );
  const reading = () =>
    [
      previous ? previous + " 至 " + dates[selected] : dates[selected],
      ...readings.map(
        ({ label, change, target, gap }, i) =>
          label +
          (previous ? "，变化 " + change : "") +
          (i ? "，目标 " + target + "，实际减目标 " + gap : ""),
      ),
    ].join("，");
  function dateAt(clientX: number) {
    const rect = ref.current!.getBoundingClientRect();
    const fraction = (((clientX - rect.left) * w) / rect.width - left) / (w - left - 24);
    return Math.round(Math.max(0, Math.min(1, fraction)) * (dates.length - 1));
  }
  function inspect(index: number) {
    setHover(undefined);
    if (comparisonReading) comparisonReading.pin(dates[index]);
    else setLocalDate(dates[index]);
  }
  function pick(line: Line) {
    if (line.group !== undefined) select(line.group);
  }
  const delta = paired ? comparisonDelta(first.raw, second.raw, unit === "%" ? "points" : "nav") : null;
  const longPositions = position && lines.length - 1 > 4;
  function pairOperand(index: number, side: number) {
    const { group, name, raw } = readingsAtDate[index];
    if (group === undefined) return null;
    const title = group + 1 + " · " + name + "　" + (raw == null ? "—" : raw + unit);
    return (
      <span
        key={"operand-" + group}
        className="sr-pair-value"
        id={deltaId + "-operand-" + index}
        data-side={side === 0 ? "left" : "right"}
        data-group={group + 1}
        title={title}
      >
        <span className="sr-reading-role">
          <svg width="10" height="10" aria-hidden="true">
            {side === 0
              ? <path d="M5 0L10 5L5 10L0 5Z" fill="currentColor" />
              : <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="2" />}
          </svg>
          <span>{side === 0 ? "被比较组" : "参照组"}</span>
          {index < lines.length && <span aria-hidden="true">{group + 1}</span>}
        </span>{" "}
        {index >= lines.length && <span>图外 · 第 {group + 1} 组</span>}
        <b className="sr-nav-value">{values[index]}</b>
      </span>
    );
  }
  const legendItems = lines.map((line, i) => {
    if (focused && i === 0) return <small key={i}>现金仅读数</small>;
    const slot = (line.slot ?? i) % colors.length;
    const label = (
      <>
        <svg width="26" height="12" aria-hidden="true">
          <path d="M0,6 H26" stroke={colors[slot]} strokeWidth="3" strokeDasharray={dashes[slot]} />
        </svg>
        {line.group === undefined ? <span>{line.name}</span> : <GroupName index={line.group} name={line.name} />}
      </>
    );
    return line.group !== undefined ? (
      <button
        key={i}
        aria-label={name(line)}
        aria-describedby={paired && pairIndices.includes(i) ? deltaId + "-operand-" + i : undefined}
        title={name(line)}
        aria-pressed={active === line.group}
        onFocus={(event) => revealReportFocus(event.currentTarget)}
        onClick={() => pick(line)}
      >
        {label}
      </button>
    ) : (
      <span key={i}>{label}</span>
    );
  });
  const positionRows = readings.map(
    ({ name, previousValue, currentValue, target, gap, change, direction, diff, slot }) => {
      const offset = diff && !peak.isZero() ? diff.div(peak).toNumber() * 16 : 0;
      return (
        <span key={slot} className="sr-position-delta" data-direction={direction}>
          <span className="sr-position-pair" data-precise={currentValue.length > 8 || previousValue.length > 8}>
            <b style={{ color: colors[slot % colors.length] }}>{name}</b>{" "}
            {previous && (
              <span style={{ top: offset }}>
                {previousValue}
                <span className="sr-only"> → </span>
              </span>
            )}
            {diff && (
              <svg width="100%" height="56" aria-hidden="true">
                <line
                  x1="8%"
                  y1={28 + offset}
                  x2="92%"
                  y2={28 - offset}
                  stroke="currentColor"
                  strokeWidth="2.5"
                />
                {offset !== 0 && (
                  <line
                    x1="8%"
                    x2="92%"
                    y1={28 + offset}
                    y2={28 + offset}
                    stroke="currentColor"
                    strokeDasharray="2 3"
                    opacity=".55"
                  />
                )}
                <circle
                  cx="8%"
                  cy={28 + offset}
                  r="3.5"
                  fill="var(--surface-elevated)"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <circle cx="92%" cy={28 - offset} r="4.5" fill="currentColor" />
              </svg>
            )}
            <strong style={{ top: -offset }}>{currentValue}</strong>
          </span>
          <span className="sr-position-change">
            {diff && <small>较上日 </small>}
            {change}
          </span>
          <span className="sr-position-target">
            <small>目标 </small>
            {target}
          </span>
          <span className="sr-position-gap">
            <small>实际 − 目标 </small>
            {gap}
          </span>
        </span>
      );
    },
  );
  const readingPhase = selected === dates.length - 1 ? "共同末日" : "查阅日";
  return (
    <>
      {/* Share the inspected day and precision with the plot, including transient pointer reads. */}
      {headline && comparison && paired && createPortal(
        <div className="sr-headline-reading">
          <div>
            <b>{comparisonMetric} · {readingPhase}</b>
            <time dateTime={dates[selected]}>{dates[selected]}</time>
          </div>
          {pairIndices.map((i, side) => (
            <div key={side} title={readingsAtDate[i].name}>
              <span>
                <span className="sr-headline-role">{side === 0 ? "被比较组" : "参照组"} </span>
                第 {readingsAtDate[i].group! + 1} 组{i >= lines.length && " · 图外"}
              </span>
              <b>{values[i]}</b>
            </div>
          ))}
          <div>
            <span>核对差值 · {firstGroup + 1} 减 {secondGroup + 1}</span>
            <strong>{delta}</strong>
          </div>
        </div>,
        headline,
      )}
      {comparison ? (
        <div id={deltaId} className={paired ? "sr-comparison-deltas sr-pair-delta" : "sr-comparison-deltas"} data-unit={unit}>
          <div className={paired ? "sr-reading-date sr-reading-pair" : "sr-reading-date"}>
            <span>
              <span className="sr-reading-phase">{readingPhase}</span>{" "}
              <time dateTime={dates[selected]}>{dates[selected]}</time> · {comparisonMetric ?? (unit ? "占比" : "净值")}
            </span>{" "}
            {paired && (
              <span className="sr-pair-result">
                差值（{firstGroup + 1} 减 {secondGroup + 1}）{" "}
                <strong>{delta}</strong>
              </span>
            )}
            {paired && (
              <span className="sr-pair-operands">
                {pairIndices.map(pairOperand)}
              </span>
            )}
            {baseline && (
              <span className="sr-difference-key">
                <b>{paired ? "图中各组减去组合" : "各组减去组合"} {baseline.group! + 1}</b>{unit === "%" && "（个百分点）"}{" "}
                <span>当日等比 · 左负右正</span>
              </span>
            )}
            {microNav && <small>净值波动不足 0.000001，曲线接近水平。</small>}
          </div>
          <div className="sr-lines sr-values" ref={legend} data-count={lines.length} data-baseline={baseline?.group}>
            {lines.map((line, i) => {
              const diff = differences[i];
              const width = diff && maxDifference.gt(0) ? diff.abs().div(maxDifference).toNumber() * 50 : 0;
              return (
                <span key={line.group} className="sr-series-reading">
                  {legendItems[i]}
                  {" "}<b className="sr-nav-value">{values[i]}</b>
                  {baseline && (
                    <span className="sr-series-difference" data-group={line.group! + 1}>
                      {!paired && line.group === baseline.group ? "参照组" : comparisonDelta(
                        line.values[selected], baseline.raw, unit === "%" ? "points" : paired ? "nav" : "relative", "",
                      )}
                      {diff && (
                        <span className="sr-difference-track" aria-hidden="true">
                          <i style={{ background: colors[line.slot ?? i], width: width + "%", left: (diff.lt(0) ? 50 - width : 50) + "%" }} />
                        </span>
                      )}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="sr-lines" ref={legend}>
          {position && (
            <>
              <button type="button" onClick={() => setFocused(!focused)}>
                {focused ? "恢复全图" : "聚焦持仓"}
              </button>
              <small>{focused ? "纵轴仅含持仓" : "纵轴包含现金"}</small>
            </>
          )}
          {longPositions ? (
            <>
              {legendItems[0]}
              <details className="sr-position-legend">
                <summary>标的图例（{lines.length - 1}）</summary>
                <div className="sr-lines">{legendItems.slice(1)}</div>
              </details>
            </>
          ) : legendItems}
        </div>
      )}
      {position && (
        <p className="sr-values sr-position-values" data-long={longPositions || undefined}>
          <span className="sr-position-period">
            {previous && (
              <>
                <time>{previous}</time> →{" "}
              </>
            )}
            <time>{dates[selected]}</time>
            <small>{previous ? "实际占比 · 各行较上日变化等比放大" : "区间首日实际 · 无前值"}</small>
          </span>
          {longPositions && <small>共 {lines.length - 1} 个标的 · 上下滚动查看</small>}
          <span className="sr-position-head">
            <span>{previous ? "上日 → 当日实际" : "当日实际"}</span>
            <span>实际较上日</span>
            <span>当日目标</span>
            <span>实际 − 目标</span>
          </span>
          {longPositions ? (
            <span
              className="sr-position-list"
              role="region"
              aria-label="标的仓位读数"
              tabIndex={0}
              onKeyDown={scrollPositionList}
            >
              {positionRows.slice(1)}
            </span>
          ) : positionRows.slice(1)}
          {positionRows[0]}
        </p>
      )}
      <svg
        ref={ref}
        className="sr-chart"
        viewBox={"0 0 " + w + " 300"}
        preserveAspectRatio="none"
        role={comparison ? "button" : position ? "slider" : "img"}
        tabIndex={comparison || position ? 0 : undefined}
        aria-valuemin={position ? 1 : undefined}
        aria-valuemax={position ? dates.length : undefined}
        aria-valuenow={position ? selected + 1 : undefined}
        aria-valuetext={position ? reading() : undefined}
        aria-describedby={comparison ? deltaId : undefined}
        aria-haspopup={comparison ? "dialog" : undefined}
        aria-label={
          comparison
            ? dates[selected] +
              "，当前组合 " +
              name(lines.find((l) => l.group === active) ?? lines[0]) +
              "。左右键查看日期，回车选择组合"
            : position
              ? (focused ? "持仓" : "现金与持仓") + "日序列，左右键查看日期"
              : lines.map(name).join("、") + " 日序列"
        }
        onPointerLeave={() => setHover(undefined)}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse" || picker.current?.open) return;
          // Chrome can resend a stationary pointer after reflow. Keep an explicit date until the mouse moves.
          if (saved >= 0 && e.nativeEvent.movementX === 0 && e.nativeEvent.movementY === 0) return;
          setHover(dateAt(e.clientX));
        }}
        onKeyDown={
          comparison || position
            ? (e) => {
                if (e.altKey || e.ctrlKey || e.metaKey) return;
                if (!position && (e.key === "ArrowDown" || e.key === "ArrowUp")) return;
                switch (e.key) {
                  case "Home":
                    inspect(0);
                    break;
                  case "End":
                    inspect(dates.length - 1);
                    break;
                  case "ArrowDown":
                  case "ArrowLeft":
                    inspect(Math.max(0, selected - 1));
                    break;
                  case "ArrowUp":
                  case "ArrowRight":
                    inspect(Math.min(dates.length - 1, selected + 1));
                    break;
                  case "Enter":
                  case " ":
                    if (!comparison) return;
                    inspect(selected);
                    picker.current?.showModal();
                    break;
                  default:
                    return;
                }
                e.preventDefault();
              }
            : undefined
        }
        onClick={
          comparison || position
            ? (e) => {
                const svg = e.currentTarget;
                const index = e.detail ? dateAt(e.clientX) : selected;
                svg.focus({ preventScroll: true });
                inspect(index);
                if (position) return;
                // Test every stroke. The browser's event target alone hides coincident groups.
                const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
                  svg.getScreenCTM()!.inverse(),
                );
                const hits = Array.from(svg.querySelectorAll<SVGPathElement>("[data-hit]")).filter((path) =>
                  path.isPointInStroke(point),
                );
                if (e.detail && hits.length === 1) pick(lines[Number(hits[0].dataset.hit)]);
                else picker.current?.showModal();
              }
            : undefined
        }
      >
        {hasPoints ? (
          <>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <g key={i}>
                <line x1={left} x2={w - 24} y1={18 + 48 * i} y2={18 + 48 * i} stroke="var(--line)" />
                <text x={left - 9} textAnchor="end" y={22 + 48 * i}>
                  {label(hi - (i * (hi - lo)) / 5)}
                </text>
              </g>
            ))}
            {Array.from({ length: ticks }, (_, i) => {
              const j = Math.round((i * (dates.length - 1)) / Math.max(ticks - 1, 1));
              return (
                <text key={i} textAnchor="middle" x={x(j)} y={286}>
                  {dates[j].slice(5)}
                </text>
              );
            })}
            {(position || comparison) && (
              <g stroke="var(--muted)" opacity={0.6}>
                {position && previous && (
                  <line x1={x(selected - 1)} x2={x(selected - 1)} y1={18} y2={258} strokeDasharray="4 4" />
                )}
                <line x1={x(selected)} x2={x(selected)} y1={18} y2={258} />
              </g>
            )}
            {lines.map((line, i) => {
              if (focused && i === 0) return null;
              const path = line.values
                .map((v, j) =>
                  v === null ? "" : (line.values[j - 1] == null ? "M" : "L") + x(j) + " " + y(+v),
                )
                .join(" ");
              const slot = (line.slot ?? i) % colors.length;
              const color = colors[slot];
              return (
                <g
                  key={i}
                  style={{ cursor: line.group != null ? "pointer" : "default" }}
                  data-active={line.group === active}
                >
                  <path
                    d={path}
                    stroke={color}
                    strokeDasharray={dashes[slot]}
                    strokeWidth={line.group === active ? 3 : 2}
                    fill="none"
                  />
                  {comparison && (
                    <path data-hit={i} d={path} stroke="transparent" strokeLinecap="round" fill="none" />
                  )}
                  {line.values.map((v, j) =>
                    v !== null &&
                    (dates.length < 36 ||
                      j === selected ||
                      line.values[j - 1] == null ||
                      line.values[j + 1] == null) ? (
                      <circle
                        key={j}
                        cx={x(j)}
                        cy={y(+v)}
                        r={j === selected && line.group === active ? 6 : j === selected ? 4 : 3}
                        fill={color}
                      />
                    ) : null,
                  )}
                </g>
              );
            })}
          </>
        ) : (
          <text x={w / 2} y={140} textAnchor="middle">
            {focused ? "无有效持仓数据" : "无有效数据"}
          </text>
        )}
      </svg>
      {!position && !comparison && dates.length > 0 && (
        <p className="sr-values">
          <time>{dates[selected]}</time>
          {lines.map((line, i) => (
            <span key={i} data-active={line.group === active}>
              {line.group === undefined ? line.name : <GroupName index={line.group} name={line.name} />}{" "}
              {values[i]}
            </span>
          ))}
        </p>
      )}
      {comparison && (
        <dialog
          ref={picker}
          className="st-editor sr-point-picker"
          onKeyDown={trapDialogTab}
          aria-label="选择比较组合"
          onClose={() => {
            const chart = ref.current;
            chart?.focus({ preventScroll: true });
            chart?.scrollIntoView({ block: "nearest", inline: "nearest" });
          }}
        >
          <h3>{dates[selected]} · 选择比较组合</h3>
          {lines.map((line, i) => (
            <button
              key={i}
              aria-pressed={line.group === active}
              data-long-value={values[i].length > 14}
              onClick={() => {
                pick(line);
                picker.current?.close();
              }}
            >
              <span>{name(line)}</span>
              <strong>{values[i]}</strong>
            </button>
          ))}
          <button onClick={() => picker.current?.close()}>取消</button>
        </dialog>
      )}
    </>
  );
}
