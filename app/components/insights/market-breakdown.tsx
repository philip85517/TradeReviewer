import type { InsightEpisodeFact } from "../../lib/insights/episode-facts";
import type {
  MarketBreakdownGroup,
  MarketBreakdownReport,
} from "../../lib/insights/market-breakdown";
import { OutcomeDiagnostics } from "./outcome-diagnostics";
import { Metric, OddsWinRatePlot } from "./outcome-structure";
import styles from "./outcome-structure.module.css";

type Props = {
  report: MarketBreakdownReport;
  facts: InsightEpisodeFact[];
  onOpenEpisode: (instrumentId: string, episodeId: string) => void;
};

// One episode can appear in the plot, a bucket, a diagnostic and the round list.
function marketSection(element: Element) {
  if (element.hasAttribute("data-insight-strip")) return "overall-strip";
  const market = element.closest<HTMLElement>("[data-insight-market]")?.dataset.insightMarket;
  const section = element.closest("details")?.dataset.insightSection;
  return market && JSON.stringify([market, section]);
}

export function captureMarketReturn(page: HTMLElement | null, episodeId: string, scope: string) {
  const trigger = page?.ownerDocument.activeElement;
  if (!page || !trigger || !page.contains(trigger) || trigger.getAttribute("data-insight-target") !== episodeId) return null;
  const section = marketSection(trigger);
  if (!section) return null;
  const open = Array.from(page.querySelectorAll("details[open][data-insight-section]"), marketSection);
  const view = section === "overall-strip" ? "overall" as const : "market" as const;
  return { scope, episodeId, section, view, open, top: trigger.getBoundingClientRect().top };
}

export function restoreMarketReturn(page: HTMLElement, position: NonNullable<ReturnType<typeof captureMarketReturn>>) {
  const target = Array.from(page.querySelectorAll<HTMLButtonElement | SVGCircleElement>("[data-insight-target]"))
    .find(item => item.dataset.insightTarget === position.episodeId && marketSection(item) === position.section);
  if (!target || target.closest("[hidden], [inert], :disabled")) {
    page.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    return;
  }
  for (const section of page.querySelectorAll<HTMLDetailsElement>("details[data-insight-section]")) {
    const key = marketSection(section);
    if (key && position.open.includes(key)) section.open = true;
  }
  target.focus({ preventScroll: true });
  const workspace = page.parentElement;
  if (!workspace) return;
  const align = () => {
    const rect = target.getBoundingClientRect();
    const bounds = workspace.getBoundingClientRect();
    const top = Math.max(bounds.top, Math.min(position.top, bounds.bottom - rect.height));
    workspace.scrollTop += rect.top - top;
  };
  if (position.view === "overall") {
    // Wait for the strip to commit the measured button sizes and lane positions.
    requestAnimationFrame(() => {
      if (target.isConnected && page.ownerDocument.activeElement === target) align();
    });
  } else {
    align();
  }
}

function displayNumber(value: string | null, suffix = "") {
  if (value === null) return "—";
  const number = Number(value);
  const displayed = Number.isFinite(number)
    ? new Intl.NumberFormat("zh-CN", {
        maximumFractionDigits: 2,
        useGrouping: false,
      }).format(number)
    : value;
  return displayed + suffix;
}

function BucketLinks({
  group,
  bucket,
  onOpenEpisode,
}: {
  group: MarketBreakdownGroup;
  bucket: MarketBreakdownGroup["report"]["buckets"][number];
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  const factsByEpisode = new Map(group.facts.map((fact) => [fact.episodeId, fact]));
  const facts = bucket.episodeIds
    .map((episodeId) => factsByEpisode.get(episodeId))
    .filter((fact): fact is InsightEpisodeFact => Boolean(fact));
  return facts.length === 0 ? <span>—</span> : (
    <div>
      {facts.map((fact) => (
        <button
          key={`${group.market}:${bucket.id}:${fact.episodeId}`}
          type="button"
          aria-label={`查看${group.label}${bucket.label} ${fact.instrumentName}`}
          data-insight-target={fact.episodeId}
          onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)}
        >
          {fact.instrumentName} · {displayNumber(fact.returnPercent, "%")}
        </button>
      ))}
    </div>
  );
}

function GroupCard({
  group,
  onOpenEpisode,
}: {
  group: MarketBreakdownGroup;
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  return (
    <article className={styles.marketGroup} data-insight-market={group.market} aria-label={`${group.label}收益结构`}>
      <header>
        <h3>{group.label}</h3>
        <span>{group.sampleCount} 个合格回合</span>
      </header>
      <p>{group.description}</p>
      <p>口径：收益率口径</p>
      {group.descriptiveOnly && (
        <p>仅描述统计：样本少于 3，不生成诊断或排名。</p>
      )}
      {group.excluded.length > 0 && (
        <p>另有 {group.excluded.length} 个回合排除；缺失收益率显示为未知。</p>
      )}
      <dl className={styles.metricGrid} aria-label={`${group.label}核心指标`}>
        <Metric
          label="盈利 / 亏损 / 持平"
          value={`${group.report.distribution.profitCount} / ${group.report.distribution.lossCount} / ${group.report.distribution.flatCount}`}
        />
        <Metric label="总胜率（含持平）" value={displayNumber(group.report.metrics.totalWinRate, "%")} />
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
                <td><BucketLinks group={group} bucket={bucket} onOpenEpisode={onOpenEpisode} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p>金额口径：跨币种不合并金额；仅在原币或 FX 可比较时显示。</p>
      <OutcomeDiagnostics report={group.diagnostics} facts={group.facts} onOpenEpisode={onOpenEpisode} />
      <details data-insight-section="rounds">
        <summary>查看{group.label}交易回合（{group.facts.length}）</summary>
        {group.facts.map((fact) => (
          <button
            key={fact.episodeId}
            type="button"
            aria-label={`查看${group.label} ${fact.instrumentName}`}
            data-insight-target={fact.episodeId}
            onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)}
          >
            {fact.instrumentName} · {displayNumber(fact.returnPercent, "%")}
          </button>
        ))}
        {group.facts.length === 0 && <p>暂无可打开的回合。</p>}
      </details>
    </article>
  );
}

export function MarketBreakdown({ report, facts, onOpenEpisode }: Props) {
  const factsByEpisode = new Map(facts.map((fact) => [fact.episodeId, fact]));
  return (
    <section aria-label="分市场收益结构">
      <header>
        <span>Market Breakdown</span>
        <h2>分市场表现</h2>
        <p>
          各组复用收益结构报告的分布、胜率、赔率和排除口径；这是描述统计，不代表因果或交易建议。
        </p>
        <p>跨币种仅合并可比较的收益率和比例指标；金额不可用时显示未知。</p>
      </header>
      <div>
        {report.groups.map((group) => (
          <GroupCard
            key={group.market}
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
