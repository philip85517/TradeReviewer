import { formatInsightNumber } from "./insight-number";
import type { InsightEpisodeFact } from "../../lib/insights/episode-facts";
import { formatBeijingDateTime } from "../../lib/replay/format-time";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OutcomeBucket, OutcomeStructureReport } from "../../lib/insights/outcome-structure";
import styles from "./outcome-structure.module.css";
import { SegmentedTabs } from "./segmented-tabs";

import { stripLanes } from "./strip-lanes";

type Props = {
  report: OutcomeStructureReport;
  facts: InsightEpisodeFact[];
  onOpenEpisode: (instrumentId: string, episodeId: string) => void;
};

function displayNumber(value: string | null, suffix = "") {
  if (value === null) return "—";
  const number = Number(value);
  const displayed = Number.isFinite(number)
    ? formatInsightNumber(number)
    : value;
  return displayed + suffix;
}

const BEIJING_DATE_TIME = /^(\d{4})年(\d{2})月(\d{2})日 (\d{2}:\d{2})/;

function episodeDateTime(timestamp: string) {
  const match = BEIJING_DATE_TIME.exec(formatBeijingDateTime(timestamp));
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}` : "日期未知";
}

export function episodeDateLabels(
  episodeIds: readonly string[],
  factsByEpisode: Map<string, InsightEpisodeFact>,
) {
  const labels = new Map<string, string>();
  const duplicateTimes = new Map<string, number>();
  for (const episodeId of episodeIds) {
    const fact = factsByEpisode.get(episodeId);
    if (!fact) continue;
    const label = episodeDateTime(fact.startedAt);
    duplicateTimes.set(label, (duplicateTimes.get(label) ?? 0) + 1);
  }
  const ordinalByDate = new Map<string, number>();
  for (const episodeId of episodeIds) {
    const fact = factsByEpisode.get(episodeId);
    if (!fact) continue;
    const label = episodeDateTime(fact.startedAt);
    const date = label.slice(0, 10);
    const ordinal = (ordinalByDate.get(date) ?? 0) + 1;
    ordinalByDate.set(date, ordinal);
    // Keep the time when it distinguishes same-day rows. If timestamps have
    // the same minute (or only a date), add a stable ordinal instead.
    labels.set(
      episodeId,
      duplicateTimes.get(label)! > 1
        ? `${label} · 第${ordinal}笔`
        : label,
    );
  }
  return labels;
}

function EpisodeRow({
  fact,
  dateLabel,
  ariaLabel,
  onOpenEpisode,
}: {
  fact: InsightEpisodeFact;
  dateLabel: string;
  ariaLabel: string;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const returnLabel = displayNumber(fact.returnPercent, "%");
  return (
    <button
      className={`${styles.episode} ${styles.distributionEpisode}`}
      data-insight-target={fact.episodeId}
      type="button"
      aria-label={`${ariaLabel}，${dateLabel}，收益 ${returnLabel}`}
      title={`${fact.instrumentName}（${fact.instrumentSymbol}） · ${dateLabel} · ${returnLabel}`}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onOpenEpisode(fact.instrumentId, fact.episodeId);
      }}
    >
      <span className={styles.episodeIdentity}>
        <span className={styles.episodeNameLine}>
          <span className={styles.episodeName} title={fact.instrumentName}>{fact.instrumentName}</span>
          <span className={styles.episodeSymbol}>{fact.instrumentSymbol}</span>
        </span>
        <time className={styles.episodeDate}>{dateLabel}</time>
      </span>
      <b>{returnLabel}</b>
    </button>
  );
}

// Keep counts and native disclosure controls in the document. Only build
// the potentially long list of episode links when its group is expanded.
function EpisodeGroup({ section, initialEpisodeGroups, className, summary, children }: {
  section: string;
  initialEpisodeGroups?: string[];
  className?: string;
  summary: ReactNode;
  children: () => ReactNode;
}) {
  const [expanded, setExpanded] = useState(() => initialEpisodeGroups?.includes(section) ?? false);
  return (
    <details className={className} data-insight-section={section} data-episode-group="" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{summary}</summary>
      {expanded && children()}
    </details>
  );
}

function EpisodeLinks({
  bucket,
  factsByEpisode,
  onOpenEpisode,
}: {
  bucket: OutcomeBucket;
  factsByEpisode: Map<string, InsightEpisodeFact>;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const facts = bucket.episodeIds
    .map(episodeId => factsByEpisode.get(episodeId))
    .filter((fact): fact is InsightEpisodeFact => Boolean(fact));
  const dateLabels = episodeDateLabels(bucket.episodeIds, factsByEpisode);
  return (
    <div className={`${styles.bucketBody} ${styles.episodeList}`} data-insight-scroll={`bucket:${bucket.id}`}>
      <strong className={styles.bucketHeading}>{bucket.label}</strong>
      {facts.map((fact) => (
        <EpisodeRow
          key={fact.episodeId}
          fact={fact}
          dateLabel={dateLabels.get(fact.episodeId) ?? "日期未知"}
          ariaLabel={`查看${bucket.label} ${fact.instrumentName} ${fact.instrumentSymbol}`}
          onOpenEpisode={onOpenEpisode}
        />
      ))}
      {facts.length === 0 && <p className={styles.note}>暂无可打开的回合。</p>}
    </div>
  );
}

export function Metric({ label, value }: { label: string; value: string | null }) {
  return (
    <div className={styles.metric}>
      <dt>{label}</dt>
      <dd>{value === null ? "—" : value}</dd>
    </div>
  );
}

function plotCoordinate(value: string, maximum: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number / maximum * 100)) : null;
}

export function OddsWinRatePlot({
  report,
  factsByEpisode,
  onOpenEpisode,
}: {
  report: OutcomeStructureReport;
  factsByEpisode: Map<string, InsightEpisodeFact>;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const point = report.oddsWinRate.point;
  const maximumOdds = Math.max(
    5,
    ...report.oddsWinRate.breakEvenLine.map(({ odds }) => Number(odds)),
    Number(point.odds ?? 0),
  );
  const toSvgPoint = (winRatePercent: string, odds: string) => {
    const x = plotCoordinate(winRatePercent, 100);
    const y = plotCoordinate(odds, maximumOdds);
    return x === null || y === null ? null : `${x},${100 - y}`;
  };
  const linePoints = report.oddsWinRate.breakEvenLine
    .map(({ winRatePercent, odds }) => toSvgPoint(winRatePercent, odds))
    .filter((value): value is string => value !== null)
    .join(" ");
  const pointCoordinates = point.winRatePercent !== null && point.odds !== null
    ? toSvgPoint(point.winRatePercent, point.odds)
    : null;
  const firstFact = point.episodeIds.map((id) => factsByEpisode.get(id)).find(Boolean);
  const openPoint = () => {
    if (firstFact) onOpenEpisode(firstFact.instrumentId, firstFact.episodeId);
  };

  return (
    <div className={styles.oddsPlot}>
      <h4>胜率—赔率关系</h4>
      <div className={styles.oddsCanvas}>
        <svg
          viewBox="0 0 100 100"
          role="img"
          aria-label="胜率—赔率散点图，含盈亏平衡线"
        >
          <line className={styles.oddsPlotGrid} x1="0" x2="100" y1="25" y2="25" />
          <line className={styles.oddsPlotGrid} x1="0" x2="100" y1="50" y2="50" />
          <line className={styles.oddsPlotGrid} x1="0" x2="100" y1="75" y2="75" />
          <polyline
            className={styles.breakEvenLine}
            points={linePoints}
            aria-label="盈亏平衡线"
          />
        </svg>
        {pointCoordinates && (
          <button
            type="button"
            disabled={!firstFact}
            className={styles.oddsPoint}
            data-insight-target={firstFact?.episodeId}
            style={{ left: pointCoordinates.split(",")[0] + "%", top: pointCoordinates.split(",")[1] + "%" }}
            aria-label={`${point.label}，非持平胜率 ${displayNumber(point.winRatePercent, "%")}，赔率 ${displayNumber(point.odds)}，${point.sampleCount} 个回合`}
            onClick={openPoint}
          />
        )}
      </div>
      <p className={styles.plotNote}>
        横轴为非持平胜率，纵轴为平均盈利与平均亏损绝对值之比。虚线为盈亏平衡线。
        {pointCoordinates
          ? <>图点代表{point.label}（{point.sampleCount} 笔）。{firstFact && "点击点可打开代表性回合。"}</>
          : "胜率或赔率暂不可用，未绘制样本点。"}
      </p>
      <table className={styles.accessibleTable}>
        <caption>胜率—赔率关系的可读替代表格</caption>
        <thead><tr><th>分组</th><th>非持平胜率</th><th>赔率</th><th>样本</th></tr></thead>
        <tbody>
          <tr>
            <td>{point.label}</td>
            <td>{displayNumber(point.winRatePercent, "%")}</td>
            <td>{displayNumber(point.odds)}</td>
            <td>{point.sampleCount}</td>
          </tr>
        </tbody>
      </table>
      <p className={styles.plotNote}>
        盈亏平衡参考点：{report.oddsWinRate.breakEvenLine.map(({ winRatePercent, odds }) => `${displayNumber(winRatePercent, "%")} / ${displayNumber(odds)}`).join("、")}。
      </p>
    </div>
  );
}

function OutcomeReturnStrip({
  report,
  factsByEpisode,
  onOpenEpisode,
}: {
  report: OutcomeStructureReport;
  factsByEpisode: Map<string, InsightEpisodeFact>;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [stripWidth, setStripWidth] = useState(0);
  const [targetSize, setTargetSize] = useState({width:44,height:44});
  useLayoutEffect(() => {
    const node = stripRef.current;
    if (!node) return;
    const touchSizeQuery = typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 640px), (pointer: coarse)")
      : null;
    const syncTargetSize = () => {
      const size = touchSizeQuery?.matches ? 44 : 36;
      setTargetSize(previous => previous.width === size && previous.height === size ? previous : {width: size, height: size});
    };
    const measure = () => {
      const stripWidth = node.getBoundingClientRect().width;
      if (!stripWidth) return;
      setStripWidth(previous => previous === stripWidth ? previous : stripWidth);
      syncTargetSize();
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    touchSizeQuery?.addEventListener?.("change", syncTargetSize);
    return () => {
      observer.disconnect();
      touchSizeQuery?.removeEventListener?.("change", syncTargetSize);
    };
  }, [report.strip.points]);
  const lanes = stripLanes(report.strip.points.map(point => Number(point.positionPercent)), stripWidth, targetSize.width + 6);
  const medianPosition = Number(report.strip.medianPositionPercent ?? 50);
  const laneHeight = Math.max(1, ...lanes.map(lane => lane + 1)) * (targetSize.height + 6);
  const pointRows = useMemo(() => report.strip.points.map((point, index) => ({
    point,
    index,
    fact: factsByEpisode.get(point.episodeId),
    returnLabel: displayNumber(point.returnPercent, "%"),
  })), [factsByEpisode, report.strip.points]);
  const medianLabel = useMemo(
    () => report.strip.medianPercent === null ? null : displayNumber(report.strip.medianPercent, "%"),
    [report.strip.medianPercent],
  );
  const zeroPosition = Number(report.histogram.zeroPositionPercent ?? 50);
  const plotHeight = laneHeight + 80;
  const { minimumLabel, maximumLabel, ticks } = useMemo(() => {
    let low = Infinity;
    let high = -Infinity;
    for (const point of report.strip.points) {
      const value = Number(point.returnPercent);
      if (!Number.isFinite(value)) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    // The strip scale includes zero even when all returns have the same sign.
    const start = Math.min(0, low);
    const span = Math.max(0, high) - start;
    return {
      minimumLabel: low > high ? "—" : displayNumber(String(low), "%"),
      maximumLabel: low > high ? "—" : displayNumber(String(high), "%"),
      ticks: span > 0 && Number.isFinite(span) ? [25, 50, 75].map(position => ({
        position,
        label: displayNumber(String(start + span * (position / 100)), "%"),
      })) : [],
    };
  }, [report.strip.points]);

  if (!pointRows.length) return <p className={styles.note}>当前范围没有可绘制的费用后收益率。</p>;
  return (
    <div className={styles.stripViewport} data-insight-scroll="overall-strip" role="group" tabIndex={0} aria-label="逐回合费用后收益率点图，含零收益线和中位数刻度">
    <div ref={stripRef} className={styles.stripPlot} style={{ position: "relative", height: plotHeight }}>
      <div className={styles.stripGuide} aria-label="点图坐标说明">
        <div className={styles.stripGuideHeader}>
          <strong>费用后收益率</strong>
          <span>左低 · 右高</span>
          <span>{pointRows.length} 个回合</span>
        </div>
        <div className={styles.stripGuideScale} aria-label={`收益率范围 ${minimumLabel} 至 ${maximumLabel}，零收益 0%${medianLabel === null ? "" : `，中位 ${medianLabel}`}`}>
          <span>最小 {minimumLabel}</span>
          <span className={styles.stripGuideZero}>黄线 0%</span>
          {medianLabel !== null && <span>中位 {medianLabel}</span>}
          <span>最大 {maximumLabel}</span>
        </div>
        <div className={styles.stripRuler} aria-hidden="true">
          {ticks.map(({ position, label }) => <span className={styles.stripTick} key={position} style={{ left: `${position}%` }}>{label}</span>)}
          {medianLabel !== null && <i style={{ left: `${medianPosition}%` }} />}
          <i className={styles.zeroTick} style={{ left: `${zeroPosition}%` }} />
        </div>
      </div>
      <div aria-hidden="true" style={{ position: "absolute", left: "0%", right: 0, top: 70, borderTop: "1px solid var(--border, #455)" }} />
      {ticks.map(({ position }) => <div aria-hidden="true" className={styles.stripGridLine} key={position} style={{ left: `${position}%` }} />)}
      <div aria-label="点图零收益参考线 0%" style={{ position: "absolute", left: `${zeroPosition}%`, top: 52, height: laneHeight + 2, borderLeft: "2px solid #d4a72c" }} />
      {pointRows.map(({ point, index, fact, returnLabel }) => {
        if (!fact) return null;
        return <button className={styles.stripPoint} key={point.episodeId} data-insight-strip="" data-insight-target={fact.episodeId} data-strip-label={`${fact.instrumentSymbol} · ${returnLabel}`} data-strip-label-side={Number(point.positionPercent) >= 50 ? "left" : "right"} type="button" aria-label={`查看收益率 ${returnLabel} ${fact.instrumentName}`} onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)} onFocus={(event) => { event.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" }); stripRef.current?.style.setProperty("--strip-keyboard", JSON.stringify(`${fact.instrumentSymbol} · ${returnLabel}`)); }} onBlur={() => stripRef.current?.style.removeProperty("--strip-keyboard")} style={{ position: "absolute", left: `${point.positionPercent}%`, top: 55 + lanes[index] * (targetSize.height + 6), borderRadius: "50%", padding: 0, transform: "translateX(-50%)" }} />;
      })}
      {medianLabel !== null && <span style={{ position: "absolute", left: `${medianPosition}%`, top: laneHeight + 58, fontSize: 12, whiteSpace: "nowrap", transform: medianPosition > 90 ? "translateX(-100%)" : undefined }}>中位 {medianLabel}</span>}
    </div>
    </div>
  );
}

export function OutcomeStructure({ report, facts, onOpenEpisode, initialEpisodeGroups }: Props & {
  initialEpisodeGroups?: string[];
}) {
  const [view, setView] = useState<"return" | "pnl">(
    () => initialEpisodeGroups?.includes("outcome:pnl") ? "pnl" : "return",
  );
  const smallSample = report.sampleCount < 8;
  const factsByEpisode = useMemo(() => new Map(facts.map((fact) => [fact.episodeId, fact])), [facts]);
  const maxBinCount = Math.max(1, ...report.histogram.bins.map((bin) => bin.count));
  const sizeLabel = (classification: "reliable" | "unreliable") =>
    classification === "reliable" ? "可可靠分类" : "不可可靠分类";

  return (
    <section className={styles.section} aria-label="收益结构">
      <div className={styles.header}>
        <div>
          <span className="eyebrow">Outcome Structure</span>
          <h2>收益结构</h2>
          <p>主口径：已平仓且费用后收益率可用的回合；描述统计不代表因果或交易建议。</p>
        </div>
        <div>
          <span className={styles.sample}>{report.sampleCount} 个合格回合</span>
          <p className={styles.note} aria-label="收益结构样本链">
            范围 {report.sampleChain.rangeCount} → 有效 {report.sampleChain.eligibleCount} → 排除 {report.sampleChain.excludedCount}（按真实资格原因）
          </p>
        </div>
      </div>

      <dl className={styles.metricGrid} aria-label="收益结构核心指标">
        <Metric label="盈利 / 亏损 / 持平" value={report.distribution.profitCount + " / " + report.distribution.lossCount + " / " + report.distribution.flatCount} />
        <Metric label="有效样本胜率（含持平）" value={displayNumber(report.metrics.totalWinRate, "%")} />
        <Metric label="非持平胜率" value={displayNumber(report.metrics.nonFlatWinRate, "%")} />
        <Metric label="平均盈利" value={displayNumber(report.metrics.averageProfitPercent, "%")} />
        <Metric label="中位盈利" value={displayNumber(report.metrics.medianProfitPercent, "%")} />
        <Metric label="平均亏损" value={displayNumber(report.metrics.averageLossPercent, "%")} />
        <Metric label="中位亏损" value={displayNumber(report.metrics.medianLossPercent, "%")} />
        <Metric label="赔率" value={displayNumber(report.metrics.odds)} />
        <Metric label="利润因子" value={displayNumber(report.metrics.profitFactor)} />
        <Metric label="每笔期望收益" value={displayNumber(report.metrics.expectancyPercent, "%")} />
        <Metric label="最大盈利" value={displayNumber(report.metrics.maxProfitPercent, "%")} />
        <Metric label="最大亏损" value={displayNumber(report.metrics.maxLossPercent, "%")} />
      </dl>

      <div className={styles.subsection}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
          <h3>{view === "return" ? "逐回合收益点图" : "逐回合净盈亏贡献"}</h3>
          <SegmentedTabs
            ariaLabel="收益分布口径"
            value={view}
            onChange={setView}
            selection="pressed"
            options={[
              { id: "return", label: "收益率" },
              { id: "pnl", label: "净盈亏贡献" },
            ]}
          />
        </div>
        {view === "return" ? (
          <OutcomeReturnStrip report={report} factsByEpisode={factsByEpisode} onOpenEpisode={onOpenEpisode} />
        ) : (
          <p className={styles.note}>{report.netPnlContribution.currency === null ? "当前范围含多个币种，净盈亏贡献按原币分组；未合并不同币种。" : `分子：当前回合净盈亏；分母：${report.netPnlContribution.currency} 范围全部可用净盈亏合计（${displayNumber(report.netPnlContribution.totalNetPnl)}）。负分母时占比方向会随总额保留，不能当作账户收益率。`}</p>
        )}
        {view === "pnl" && <div className={`${styles.bucketBody} ${styles.contributionList}`} data-insight-section="outcome-pnl">
          {report.netPnlContribution.groups.map(group => {
            const dateLabels = episodeDateLabels(group.points.map(point => point.episodeId), factsByEpisode);
            return <section key={group.currency} className={styles.contributionGroup} aria-label={`${group.currency} 净盈亏贡献`}>
              <h4>{group.currency} 分组 · 合计 {displayNumber(group.totalNetPnl)}</h4>
              {group.points.map(point => {
                const fact = factsByEpisode.get(point.episodeId);
                if (!fact) return null;
                const dateLabel = dateLabels.get(fact.episodeId) ?? "日期未知";
                const netPnlLabel = displayNumber(point.netPnl);
                return <button
                  className={`${styles.episode} ${styles.contributionEpisode}`}
                  data-insight-target={fact.episodeId}
                  key={point.episodeId}
                  type="button"
                  aria-label={`查看净盈亏贡献 ${fact.instrumentName} ${fact.instrumentSymbol}，${dateLabel}，${netPnlLabel}`}
                  title={`${fact.instrumentName}（${fact.instrumentSymbol}） · ${dateLabel} · 净盈亏 ${netPnlLabel}`}
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    onOpenEpisode(fact.instrumentId, fact.episodeId);
                  }}
                >
                  <span className={styles.episodeIdentity}>
                    <span className={styles.episodeNameLine}>
                      <span className={styles.episodeName} title={fact.instrumentName}>{fact.instrumentName}</span>
                      <span className={styles.episodeSymbol}>{fact.instrumentSymbol}</span>
                    </span>
                    <time className={styles.episodeDate}>{dateLabel}</time>
                  </span>
                  <b>{netPnlLabel} · {displayNumber(point.sharePercent, "%")}</b>
                </button>;
              })}
            </section>;
          })}
        </div>}
      </div>

      <details className={styles.subsection} data-insight-section="distribution" open={!smallSample}>
        <summary><h3 style={{ display: "inline" }}>收益率分布（零收益线：0%）</h3>{smallSample && <span className={styles.note}> · 小样本默认收起直方图区间</span>}</summary>
        <div className={styles.histogramFrame}>
          {report.histogram.zeroPositionPercent !== null && (
            <div className={styles.zeroLine} style={{ left: `${report.histogram.zeroPositionPercent}%` }} aria-label="零收益参考线 0%"><span>0%</span></div>
          )}
          <div className={styles.histogram} aria-label="费用后收益率直方图">
            {report.histogram.bins.map((bin) => {
              const barClass = {
                loss: styles.barLoss,
                flat: styles.barFlat,
                profit: styles.barProfit,
                mixed: styles.barMixed,
              }[bin.tone];
              return (
                <EpisodeGroup key={bin.id} section={`bin:${bin.id}`} initialEpisodeGroups={initialEpisodeGroups}
                  summary={bin.label + " · " + bin.count + " 笔"}>
                  {() => {
                    const dateLabels = episodeDateLabels(bin.episodeIds, factsByEpisode);
                    return <div className={styles.histogramDetailsBody}>
                    <div className={styles.barArea}>
                      <div className={`${styles.bar} ${barClass}`} style={{ height: Math.max(5, (bin.count / maxBinCount) * 100) + "%" }} aria-hidden="true" />
                    </div>
                    <span className={styles.barLabel}>{bin.label} · {bin.count} 笔</span>
                    <div className={styles.episodeList} data-insight-scroll={`bin:${bin.id}`}>
                    {bin.episodeIds.map((episodeId) => {
                      const fact = factsByEpisode.get(episodeId);
                      if (!fact) return null;
                      return <EpisodeRow key={episodeId} fact={fact} dateLabel={dateLabels.get(episodeId) ?? "日期未知"} ariaLabel={`查看分布区间 ${fact.instrumentName} ${fact.instrumentSymbol}`} onOpenEpisode={onOpenEpisode} />;
                    })}
                    </div>
                  </div>;
                  }}
                </EpisodeGroup>
              );
            })}
          </div>
        </div>
        <table className={styles.accessibleTable}>
          <caption>收益率分布的可读替代表格</caption>
          <thead><tr><th>区间</th><th>笔数</th><th>回合入口</th></tr></thead>
          <tbody>{report.histogram.bins.map((bin) => <tr key={bin.id + "-row"}><td>{bin.label}</td><td>{bin.count}</td><td>{bin.episodeIds.length ? "可展开查看" : "—"}</td></tr>)}</tbody>
        </table>
      </details>

      <div className={styles.subsection}>
        <OddsWinRatePlot report={report} factsByEpisode={factsByEpisode} onOpenEpisode={onOpenEpisode} />
      </div>

      <div className={styles.subsection}>
        <h3>结果分类</h3>
        <p className={styles.classification}>
          盈利侧：{sizeLabel(report.distribution.profitSize.classification)}（{report.distribution.profitSize.sampleCount} 笔，分界 {displayNumber(report.distribution.profitSize.thresholdPercent, "%")}）；亏损侧：{sizeLabel(report.distribution.lossSize.classification)}（{report.distribution.lossSize.sampleCount} 笔，分界 {displayNumber(report.distribution.lossSize.thresholdPercent, "%")}）。
        </p>
        {report.distribution.unreliableReason && <p className={styles.note}>{report.distribution.unreliableReason}</p>}
        <div className={styles.bucketGrid} aria-label="小亏大亏小赚大赚持平结果桶">
          {report.buckets.map((bucket) => (
            <EpisodeGroup
              className={styles.bucket}
              key={bucket.id}
              section={`bucket:${bucket.id}`}
              initialEpisodeGroups={initialEpisodeGroups}
              summary={bucket.label + " · " + bucket.count + " 笔 · " + displayNumber(bucket.sharePercent, "%")}
            >
              {() => <EpisodeLinks bucket={bucket} factsByEpisode={factsByEpisode} onOpenEpisode={onOpenEpisode} />}
            </EpisodeGroup>
          ))}
        </div>
      </div>

      {report.excluded.length > 0 && (
        <details className={styles.subsection}>
          <summary className={styles.note}>另有 {report.excluded.length} 个回合未进入收益结构统计；缺失收益率显示为未知，不按 0 计入。</summary>
          <div className={styles.bucketBody}>
            {report.excluded.map((item) => {
              const fact = factsByEpisode.get(item.episodeId);
              return (
                <div key={`${item.episodeId}:${item.reason}`} className={styles.episode}>
                  <span>{item.instrumentName} · {item.reasonLabel}</span>
                  <button
                    className={styles.exclusionAction}
                    type="button"
                    data-insight-target={item.episodeId}
                    aria-label={`查看回合 ${item.instrumentName}，原因：${item.reasonLabel}`}
                    onClick={() => onOpenEpisode(fact?.instrumentId ?? item.instrumentId, item.episodeId)}
                  >查看回合</button>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
}
