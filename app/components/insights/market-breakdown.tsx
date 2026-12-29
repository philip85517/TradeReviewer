import { formatInsightNumber } from "./insight-number";
import type { InsightEpisodeFact } from "../../lib/insights/episode-facts";
import type {
  MarketBreakdownGroup,
  MarketBreakdownReport,
} from "../../lib/insights/market-breakdown";
import { OutcomeDiagnostics } from "./outcome-diagnostics";
import { episodeDateLabels, Metric, OddsWinRatePlot } from "./outcome-structure";
import { alignScrollReturn } from "./scroll-return";
import styles from "./outcome-structure.module.css";
import marketStyles from "./market-breakdown.module.css";

type Props = {
  report: MarketBreakdownReport;
  facts: InsightEpisodeFact[];
  onOpenEpisode: (instrumentId: string, episodeId: string) => void;
};

type OutcomeView = "overall" | "ipo" | "market";
const selectedOutcome = '[role="tab"][id^="outcome-view-tab-"][aria-selected="true"]';

function outcomeView(element: Element): OutcomeView | null {
  const panel = element.closest('[role="tabpanel"][id^="outcome-view-panel-"]');
  const view = panel?.id.replace("outcome-view-panel-", "");
  return view === "overall" || view === "ipo" || view === "market" ? view : null;
}

// One episode can appear in the plot, a bucket, a diagnostic and the round list.
// Include the outcome view and expanded section so a repeated episode resolves to
// the exact source card rather than whichever matching button happens to come first.
function marketSection(element: Element) {
  const card = element.closest<HTMLElement>("[data-insight-card]")?.dataset.insightCard;
  const source = element.closest(".insight-suggestions")
    ? "suggestions"
    : outcomeView(element) ?? (card ? "insights" : null);
  if (!source) return null;
  if (source === "suggestions") return "suggestions";
  if (source === "insights") {
    const section = element.closest<HTMLElement>("[data-insight-section]")?.dataset.insightSection;
    return JSON.stringify([source, card ?? null, section ?? null]);
  }
  if (element.hasAttribute("data-insight-strip")) return JSON.stringify([source, "overall-strip"]);
  const market = element.closest<HTMLElement>("[data-insight-market]")?.dataset.insightMarket;
  const section = element.closest("details")?.dataset.insightSection
    ?? element.closest<HTMLElement>("[data-insight-section]")?.dataset.insightSection;
  return JSON.stringify([source, market ?? null, section ?? null]);
}

export function captureMarketReturn(page: HTMLElement | null, episodeId: string, scope: string) {
  const trigger = page?.ownerDocument.activeElement;
  if (!page || !trigger || !page.contains(trigger) || trigger.getAttribute("data-insight-target") !== episodeId) return null;
  const section = marketSection(trigger);
  if (!section) return null;
  const open = Array.from(page.querySelectorAll("details[open][data-insight-section]"), marketSection);
  const view = outcomeView(trigger) ?? page.querySelector(selectedOutcome)?.id.replace("outcome-view-tab-", "");
  if (view !== "overall" && view !== "ipo" && view !== "market") return null;
  return {
    scope,
    episodeId,
    section,
    suggestionId: trigger.getAttribute("data-insight-suggestion-id"),
    view: view as OutcomeView,
    open,
    // Lazy groups must have their links mounted before focus is restored.
    episodeGroups: [
      ...Array.from(page.querySelectorAll<HTMLDetailsElement>("details[open][data-episode-group]"),
        group => group.dataset.insightSection ?? ""),
      ...(trigger.closest('[data-insight-section="outcome-pnl"]') ? ["outcome:pnl"] : []),
    ],
    episodeScrolls: Array.from(page.querySelectorAll<HTMLElement>("[data-insight-scroll]"), node => ({
      section: node.dataset.insightScroll ?? "",
      top: node.scrollTop,
    })),
    top: trigger.getBoundingClientRect().top,
  };
}

export function restoreMarketReturn(page: HTMLElement, position: NonNullable<ReturnType<typeof captureMarketReturn>>) {
  const target = Array.from(page.querySelectorAll<HTMLButtonElement | SVGCircleElement>("[data-insight-target]"))
    .find(item => item.dataset.insightTarget === position.episodeId
      && (position.suggestionId
        ? item.getAttribute("data-insight-suggestion-id") === position.suggestionId
        : marketSection(item) === position.section));
  if (!target || target.closest("[hidden], [inert], :disabled")) {
    const summary = position.section === "suggestions"
      ? page.querySelector<HTMLElement>(".insight-suggestions > summary") : null;
    const fallback = summary ?? page.querySelector<HTMLElement>(selectedOutcome)
      ?? page.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    fallback?.focus();
    return;
  }
  target.closest<HTMLElement>("details.insight-suggestions")?.setAttribute("open", "");
  for (const section of page.querySelectorAll<HTMLDetailsElement>("details[data-insight-section]")) {
    const key = marketSection(section);
    if (key && position.open.includes(key)) section.open = true;
  }
  target.focus({ preventScroll: true });
  const align = () => alignScrollReturn(target, position.top, page);
  const restoreNestedScroll = () => {
    for (const node of page.querySelectorAll<HTMLElement>("[data-insight-scroll]")) {
      const section = node.dataset.insightScroll;
      const saved = section && position.episodeScrolls?.find(item => item.section === section);
      if (saved) node.scrollTop = saved.top;
    }
  };
  const restore = () => {
    if (!target.isConnected || page.ownerDocument.activeElement !== target) return;
    restoreNestedScroll();
    align();
  };
  // Layout and the parent workspace can reset scroll on the next frame after
  // an episode returns. Re-apply the same target position without assuming a
  // desktop-only workspace scroller.
  if (position.view === "overall") requestAnimationFrame(restore);
  else restore();
  requestAnimationFrame(restore);
}

function displayNumber(value: string | null, suffix = "") {
  if (value === null) return "—";
  const number = Number(value);
  const displayed = Number.isFinite(number)
    ? formatInsightNumber(number)
    : value;
  return displayed + suffix;
}

function priorityMarket(groups: MarketBreakdownGroup[]) {
  const active = groups.filter((group) => group.facts.length > 0 || group.excluded.length > 0);
  return active.length === 1 ? active[0].market : null;
}

function BucketLinks({
  group,
  bucket,
  dateLabels,
  onOpenEpisode,
}: {
  group: MarketBreakdownGroup;
  bucket: MarketBreakdownGroup["report"]["buckets"][number];
  dateLabels: Map<string, string>;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const factsByEpisode = new Map(group.facts.map((fact) => [fact.episodeId, fact]));
  const facts = bucket.episodeIds
    .map((episodeId) => factsByEpisode.get(episodeId))
    .filter((fact): fact is InsightEpisodeFact => Boolean(fact));
  return facts.length === 0 ? <span>—</span> : (
    <div>
      {facts.map((fact) => {
        const returnLabel = displayNumber(fact.returnPercent, "%");
        const dateLabel = dateLabels.get(fact.episodeId) ?? "日期未知";
        return (
          <button
            key={`${group.market}:${bucket.id}:${fact.episodeId}`}
            type="button"
            aria-label={`查看${group.label}${bucket.label} ${fact.instrumentName} ${fact.instrumentSymbol}，${dateLabel}，收益 ${returnLabel}`}
            title={`${fact.instrumentName}（${fact.instrumentSymbol}） · ${dateLabel} · ${returnLabel}`}
            data-insight-target={fact.episodeId}
            onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)}
          >
            {fact.instrumentName} · {returnLabel}
          </button>
        );
      })}
    </div>
  );
}

function GroupCard({
  group,
  priority = false,
  onOpenEpisode,
}: {
  group: MarketBreakdownGroup;
  priority?: boolean;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const factsByEpisode = new Map(group.facts.map((fact) => [fact.episodeId, fact]));
  const dateLabels = episodeDateLabels(group.facts.map((fact) => fact.episodeId), factsByEpisode);
  return (
    <article
      className={[styles.marketGroup, marketStyles.marketGroup].filter(Boolean).join(" ")}
      data-insight-market={group.market}
      data-market-priority={priority}
      aria-label={`${group.label}收益结构`}
    >
      <header className={marketStyles.groupHeader}>
        <div>
          {priority && <span className={marketStyles.groupMarker}>当前市场</span>}
          <h3>{group.label}</h3>
        </div>
        <div className={marketStyles.groupMeta}>
          <span>{group.sampleCount} 个合格回合</span>
          <small>范围 {group.report.sampleChain.rangeCount} · 排除 {group.excluded.length}</small>
        </div>
      </header>
      <p className={marketStyles.groupDescription}>{group.description}</p>
      <p className={marketStyles.groupBasis}>口径：收益率口径</p>
      {group.descriptiveOnly && (
        <p className={marketStyles.groupStatus}>仅描述统计：样本少于 3，不生成诊断或排名。</p>
      )}
      {group.excluded.length > 0 && (
        <p className={marketStyles.groupStatus}>另有 {group.excluded.length} 个回合排除；缺失收益率显示为未知。</p>
      )}
      <dl className={styles.metricGrid} aria-label={`${group.label}核心指标`}>
        <Metric
          label="盈利 / 亏损 / 持平"
          value={`${group.report.distribution.profitCount} / ${group.report.distribution.lossCount} / ${group.report.distribution.flatCount}`}
        />
        <Metric label="有效样本胜率（含持平）" value={displayNumber(group.report.metrics.totalWinRate, "%")} />
        <Metric label="非持平胜率" value={displayNumber(group.report.metrics.nonFlatWinRate, "%")} />
        <Metric label="平均盈利" value={displayNumber(group.report.metrics.averageProfitPercent, "%")} />
        <Metric label="中位盈利" value={displayNumber(group.report.metrics.medianProfitPercent, "%")} />
        <Metric label="平均亏损" value={displayNumber(group.report.metrics.averageLossPercent, "%")} />
        <Metric label="中位亏损" value={displayNumber(group.report.metrics.medianLossPercent, "%")} />
        <Metric label="赔率" value={displayNumber(group.report.metrics.odds)} />
        <Metric label="利润因子" value={displayNumber(group.report.metrics.profitFactor)} />
        <Metric label="最大盈利" value={displayNumber(group.report.metrics.maxProfitPercent, "%")} />
        <Metric label="最大亏损" value={displayNumber(group.report.metrics.maxLossPercent, "%")} />
      </dl>
      {group.sampleCount === 0 ? (
        <p className={styles.emptyPlot}>当前市场没有合格回合，无法绘制胜率—赔率关系图。</p>
      ) : (
        <OddsWinRatePlot
          report={group.report}
          factsByEpisode={new Map(group.facts.map((fact) => [fact.episodeId, fact]))}
          onOpenEpisode={onOpenEpisode}
        />
      )}
      <p>结果分布：{group.report.buckets.map((bucket) => `${bucket.label} ${bucket.count} 笔`).join("；")}</p>
      <details data-insight-section="buckets">
        <summary>收益桶明细</summary>
        <table>
          <caption>{group.label}收益桶及回合入口</caption>
          <thead><tr><th>类别</th><th>笔数</th><th>收益中位数</th><th>回合入口</th></tr></thead>
          <tbody>
            {group.report.buckets.map((bucket) => (
              <tr key={bucket.id}>
                <td>{bucket.label}</td>
                <td>{bucket.count}</td>
                <td>{displayNumber(bucket.medianReturnPercent, "%")}</td>
                <td><BucketLinks group={group} bucket={bucket} dateLabels={dateLabels} onOpenEpisode={onOpenEpisode} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className={marketStyles.groupBasis}>金额口径：跨币种不合并金额；仅在原币或 FX 可比较时显示。</p>
      <OutcomeDiagnostics report={group.diagnostics} facts={group.facts} onOpenEpisode={onOpenEpisode} />
      <details data-insight-section="rounds">
        <summary>查看{group.label}交易回合（{group.facts.length}）</summary>
        {group.facts.map((fact) => {
          const returnLabel = displayNumber(fact.returnPercent, "%");
          const dateLabel = dateLabels.get(fact.episodeId) ?? "日期未知";
          return (
            <button
              key={fact.episodeId}
              type="button"
              aria-label={`查看${group.label} ${fact.instrumentName} ${fact.instrumentSymbol}，${dateLabel}，收益 ${returnLabel}`}
              title={`${fact.instrumentName}（${fact.instrumentSymbol}） · ${dateLabel} · ${returnLabel}`}
              data-insight-target={fact.episodeId}
              onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)}
            >
              {fact.instrumentName} · {returnLabel}
            </button>
          );
        })}
        {group.facts.length === 0 && <p>暂无可打开的回合。</p>}
      </details>
    </article>
  );
}

export function MarketBreakdown({ report, facts, onOpenEpisode }: Props) {
  const factsByEpisode = new Map(facts.map((fact) => [fact.episodeId, fact]));
  const selectedMarket = priorityMarket(report.groups);
  const groups = selectedMarket
    ? [...report.groups].sort((a, b) => Number(b.market === selectedMarket) - Number(a.market === selectedMarket))
    : report.groups;
  const selectedGroup = selectedMarket ? report.groups.find((group) => group.market === selectedMarket) : null;
  const activeGroupCount = report.groups.filter((group) => group.facts.length > 0 || group.excluded.length > 0).length;
  const scopeLabel = selectedGroup
    ? `当前市场 · ${selectedGroup.label}`
    : activeGroupCount === 0
      ? "当前范围无数据"
      : "混合市场范围";
  return (
    <section className={marketStyles.marketBreakdown} aria-label="分市场收益结构">
      <header className={marketStyles.marketHeader}>
        <div>
        <span>Market Breakdown</span>
        <h2>分市场表现</h2>
        <p>
          各组复用收益结构报告的分布、胜率、赔率和排除口径；这是描述统计，不代表因果或交易建议。
        </p>
        <p>跨币种仅合并可比较的收益率和比例指标；金额不可用时显示未知。</p>
        </div>
        <div className={marketStyles.scopeSummary} aria-label="当前市场范围">
          <strong>{scopeLabel}</strong>
          <span>{report.overall.sampleCount} 个合格回合</span>
        </div>
      </header>
      <div className={marketStyles.marketGroups}>
        {groups.map((group) => (
          <GroupCard
            key={group.market}
            priority={group.market === selectedMarket}
            group={{
              ...group,
              facts: group.facts
                .map((fact) => factsByEpisode.get(fact.episodeId) ?? fact),
            }}
            onOpenEpisode={onOpenEpisode}
          />
        ))}
      </div>
    </section>
  );
}
