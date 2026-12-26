"use client";

import {
  AlertTriangle,
  BarChart3,
  BookOpenCheck,
  ChevronRight,
  Database,
} from "lucide-react";
import { useMemo, useState } from "react";

import type {
  InsightEpisodeExclusion,
  InsightEpisodeFact,
} from "../../lib/insights/episode-facts";
import type {
  InsightCategory,
  PatternInsight,
  PatternInsightReport,
} from "../../lib/insights/insight-engine";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { formatMarketTradingDate } from "../../lib/market/trading-date";
import { formatBeijingDate } from "../../lib/replay/format-time";
import {
  TagSuggestionPanel,
  type SuggestionEpisodeContext,
} from "./tag-suggestion-panel";
import { OutcomeStructure } from "./outcome-structure";
import { OutcomeDiagnostics } from "./outcome-diagnostics";
import { IpoBreakdown } from "./ipo-breakdown";
import { MarketBreakdown } from "./market-breakdown";
import { StrategyAttributionPanel } from "./strategy-attribution-panel";
import styles from "./pattern-insights.module.css";
import { SegmentedTabs } from "./segmented-tabs";

export type Category = "all" | InsightCategory;
type OutcomeView = "overall" | "ipo" | "market";
export type PatternInsightsStrategyReturn = {
  current: {
    filter: string;
    episodeId: string;
    top: number;
    outcomeView: OutcomeView;
  } | null;
};

type Props = {
  report: PatternInsightReport;
  facts: InsightEpisodeFact[];
  suggestions: TagSuggestionRecord[];
  episodeContexts: Record<string, SuggestionEpisodeContext>;
  onConfirmSuggestion: (
    suggestion: TagSuggestionRecord,
  ) => void | Promise<void>;
  onEditSuggestion: (
    suggestion: TagSuggestionRecord,
    finalTagId: string,
  ) => void | Promise<void>;
  onRejectSuggestion: (
    suggestion: TagSuggestionRecord,
  ) => void | Promise<void>;
  onRevokeSuggestion?: (
    suggestion: TagSuggestionRecord,
  ) => void | Promise<void>;
  onOpenEpisode: (instrumentId: string, episodeId: string) => void;
  initialOutcomeView?: OutcomeView;
  category?: Category;
  onCategoryChange?: (category: Category) => void;
  scopedEpisodeIds?: ReadonlySet<string>;
  strategyReturn?: PatternInsightsStrategyReturn;
};

const CATEGORY_OPTIONS: Array<{
  id: Category;
  label: string;
  ariaLabel: string;
}> = [
  { id: "all", label: "全部", ariaLabel: "查看全部洞察" },
  {
    id: "condition",
    label: "交易条件",
    ariaLabel: "只看交易条件",
  },
  { id: "pattern", label: "图形模式", ariaLabel: "只看图形模式" },
  {
    id: "execution-psychology",
    label: "执行与心理",
    ariaLabel: "只看执行与心理",
  },
];

const OUTCOME_VIEW_OPTIONS: Array<{ id: OutcomeView; label: string }> = [
  { id: "overall", label: "总体" },
  { id: "ipo", label: "IPO / 非新股" },
  { id: "market", label: "市场" },
];

function displayNumber(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(number);
}

function currencyLabel(currencies: (string | null | undefined)[]) {
  const codes = currencies.map((code) => code?.trim().toUpperCase());
  const known = new Set(codes.filter(Boolean));
  if (known.size > 1) return "多币种";
  return codes.length && codes.every(Boolean) ? codes[0]! : "币种未知";
}

function amount(value: string | null | undefined, currency: string) {
  if (value === null || value === undefined || value.trim() === "" || !Number.isFinite(Number(value))) return `${currency}：数据不足`;
  const number = Number(value);
  const sign = number > 0 ? "+" : "";
  return `${currency} ${sign}${displayNumber(value)}`;
}

function percent(value: string | null) {
  return value === null ? "—" : `${displayNumber(value)}%`;
}

function basisLabel(insight: PatternInsight) {
  return insight.metricBasis === "r-multiple"
    ? "计划风险 R"
    : "费用后收益率";
}

function confidenceLabel(insight: PatternInsight) {
  if (insight.confidence === "high-confidence") return "样本较多";
  if (insight.confidence === "usable") return "可比较样本";
  return "早期线索";
}

function metricSuffix(insight: PatternInsight) {
  return insight.metricBasis === "r-multiple" ? "R" : "%";
}

function versionLabel(insight: PatternInsight) {
  const tags =
    insight.tagDictionaryVersion === null
      ? []
      : [`标签字典 v${insight.tagDictionaryVersion}`];
  const rules = insight.ruleVersions.map(
    ({ ruleId, ruleVersion }) => `${ruleId} v${ruleVersion}`,
  );
  return [...tags, `计算 v${insight.calculationVersion}`, ...rules].join(
    " · ",
  );
}

function calculationBasisLabel(insight: PatternInsight) {
  const metric = insight.metricBasis === "r-multiple"
    ? "单回合 R 倍数 = 净盈亏 ÷ 计划风险金额。"
    : "单回合费用后收益率 = 净盈亏 ÷ 累计开仓金额（含取得成本）× 100%。";
  return `${metric}胜率为 ${insight.sampleCount} 个标签样本中该指标大于 0 的回合占比。`;
}

function EpisodeLink({
  fact,
  kind,
  metricBasis,
  onOpenEpisode,
}: {
  fact: InsightEpisodeFact;
  kind: "证据" | "反例" | "基准";
  metricBasis: PatternInsight["metricBasis"];
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  return (
    <button
      type="button"
      className={`insight-episode-row ${styles.episodeRow}`}
      data-insight-target={fact.episodeId}
      aria-label={`查看${kind} ${fact.instrumentName} ${fact.instrumentSymbol}，${formatMarketTradingDate(fact.startedAt, fact.market)} 至 ${formatMarketTradingDate(fact.endedAt, fact.market)}`}
      onClick={() => onOpenEpisode(fact.instrumentId, fact.episodeId)}
    >
      <span>
        <strong>
          {fact.instrumentName}（{fact.instrumentSymbol}）
        </strong>
        <small>
          {formatMarketTradingDate(fact.startedAt, fact.market)}—
          {formatMarketTradingDate(fact.endedAt, fact.market)}
        </small>
      </span>
      <b>
        {metricBasis === "r-multiple"
          ? fact.rMultiple === null
            ? "—"
            : `${displayNumber(fact.rMultiple)}R`
          : fact.returnPercent === null
            ? "—"
            : `${displayNumber(fact.returnPercent)}%`}
      </b>
      <ChevronRight size={14} />
    </button>
  );
}

function InsightCard({
  insight,
  factsByEpisode,
  onOpenEpisode,
  early = false,
  descriptive = false,
}: {
  insight: PatternInsight;
  factsByEpisode: Map<string, InsightEpisodeFact>;
  onOpenEpisode: Props["onOpenEpisode"];
  early?: boolean;
  descriptive?: boolean;
}) {
  const suffix = metricSuffix(insight);
  const evidence = insight.evidenceEpisodeIds
    .map((id) => factsByEpisode.get(id))
    .filter((item): item is InsightEpisodeFact => Boolean(item));
  const counterexamples = insight.counterexampleEpisodeIds
    .map((id) => factsByEpisode.get(id))
    .filter((item): item is InsightEpisodeFact => Boolean(item));
  const baseline = insight.baselineEpisodeIds
    .map((id) => factsByEpisode.get(id))
    .filter((item): item is InsightEpisodeFact => Boolean(item));
  // Net PnL is calculated for the tagged sample, represented by evidence and
  // counterexamples. Baseline and unrelated report facts must never label it.
  const insightCurrencies = currencyLabel(
    [...insight.evidenceEpisodeIds, ...insight.counterexampleEpisodeIds].map(
      (id) => factsByEpisode.get(id)?.currency,
    ),
  );
  const netPnl = insightCurrencies === "多币种" ? "多币种（不可合计）" : amount(insight.netPnl, insightCurrencies);
  return (
    <article
      className={`${styles.observationCard} insight-card ${early ? "early" : ""}`}
      data-insight-card={insight.id}
    >
      <header>
        <div>
          <span className="insight-confidence">
            {descriptive ? "描述统计" : confidenceLabel(insight)}
          </span>
          {early && <b>样本不足，仅供观察</b>}
          <h3>{insight.dimension.label}</h3>
        </div>
        <span>
          <span>{insight.sampleCount} 个标签样本 · {insight.baselineCount} 个基准样本</span>
          <small> · 范围 {insight.sampleChain?.rangeCount ?? insight.sampleCount} → 有效 {insight.sampleChain?.eligibleCount ?? insight.sampleCount} → 排除 {insight.sampleChain?.excludedCount ?? 0}</small>
        </span>
      </header>
      <p>{insight.conclusion}</p>
      <div className="insight-basis">
        <span>口径：{basisLabel(insight)}</span>
        <span>
          {formatBeijingDate(insight.timeRange.start)}—
          {formatBeijingDate(insight.timeRange.end)}
        </span>
      </div>
      <div className="insight-metrics">
        <span>中位 {displayNumber(insight.medianTagged)}{suffix}</span>
        {insight.medianDifference !== null && <span>中位差 {displayNumber(insight.medianDifference)}{insight.metricBasis === "r-multiple" ? "R" : "个百分点"}</span>}
        <span>
          基准{" "}
          {insight.medianBaseline === null
            ? "不足"
            : `${displayNumber(insight.medianBaseline)}${suffix}`}
        </span>
        <span>胜率 {percent(insight.winRate)}</span>
        <span>净盈亏 {netPnl}</span>
        <span>
          路径样本 {insight.pathSampleCount} / {insight.sampleCount}
          {insight.pathSampleCount < insight.sampleCount ? " · 日线不完整" : ""}
        </span>
        <span>MFE {percent(insight.medianMfePercent)}</span>
        <span>MFE 路径有效 {insight.pathSampleCount}/{insight.sampleCount}</span>
        <span>MAE {percent(insight.medianMaePercent)}</span>
        <span>回吐 {percent(insight.medianGivebackPercent)}</span>
        {insight.planAdherenceRate !== null && (
          <span>计划遵守 {percent(insight.planAdherenceRate)}</span>
        )}
      </div>
      <details className="insight-version" data-insight-section={JSON.stringify([insight.id, "version"])}>
        <summary>计算口径与版本</summary>
        <div className={styles.versionDetails}>
          <p>{calculationBasisLabel(insight)}</p>
          <p>{versionLabel(insight)}</p>
        </div>
      </details>
      <div className="insight-evidence-grid">
        <details data-insight-section={JSON.stringify([insight.id, "evidence"])}>
          <summary>证据交易（{evidence.length}）</summary>
          {evidence.map((fact) => (
            <EpisodeLink
              key={fact.episodeId}
              fact={fact}
              kind="证据"
              metricBasis={insight.metricBasis}
              onOpenEpisode={onOpenEpisode}
            />
          ))}
          {evidence.length === 0 && <p>当前样本没有正结果证据。</p>}
        </details>
        <details data-insight-section={JSON.stringify([insight.id, "counterexamples"])}>
          <summary>反例（{counterexamples.length}）</summary>
          {counterexamples.map((fact) => (
            <EpisodeLink
              key={fact.episodeId}
              fact={fact}
              kind="反例"
              metricBasis={insight.metricBasis}
              onOpenEpisode={onOpenEpisode}
            />
          ))}
          {counterexamples.length === 0 && <p>当前样本没有负结果反例。</p>}
        </details>
        <details data-insight-section={JSON.stringify([insight.id, "baseline"])}>
          <summary>基准组（{baseline.length}）</summary>
          {baseline.map((fact) => (
            <EpisodeLink
              key={fact.episodeId}
              fact={fact}
              kind="基准"
              metricBasis={insight.metricBasis}
              onOpenEpisode={onOpenEpisode}
            />
          ))}
          {insight.baselineCount === 0 && <p>当前有效样本没有基准回合。</p>}
        </details>
      </div>
      {(insight.sampleChain?.excluded.length ?? 0) > 0 && <details className={styles.metricExclusions} data-insight-section={JSON.stringify([insight.id, "exclusions"])}>
        <summary>此指标未纳入样本（{insight.sampleChain?.excluded.length}）</summary>
        {insight.sampleChain?.excluded.map(item => {
          return <div key={`${item.episodeId}:${item.reason}`}><span>{item.instrumentName} · {item.reasonLabel}</span><button type="button" data-insight-target={item.episodeId} aria-label={`查看回合 ${item.instrumentName}，原因：${item.reasonLabel}`} onClick={() => onOpenEpisode(item.instrumentId, item.episodeId)}>查看回合</button></div>;
        })}
      </details>}
    </article>
  );
}

function ExclusionList({
  exclusions,
  onOpenEpisode,
}: {
  exclusions: InsightEpisodeExclusion[];
  onOpenEpisode: Props["onOpenEpisode"];
}) {
  if (exclusions.length === 0) return null;
  return (
    <section className={`insight-exclusions ${styles.exclusions}`} aria-label="未进入统计的回合">
      <header>
        <AlertTriangle size={15} />
        <h2>未进入统计的回合</h2>
        <span>{exclusions.length}</span>
      </header>
      <div>
        {exclusions.map((item) => (
          <article key={`${item.episodeId}:${item.reason}`} data-insight-card="exclusions" data-insight-section={JSON.stringify(["exclusions", item.episodeId, item.reason])}>
            <span>
              <strong>{item.instrumentName}</strong>
              <small>
                {formatBeijingDate(item.startedAt)}
              </small>
            </span>
            <span>
              <b>{item.reasonLabel}</b>
              <button type="button" data-insight-target={item.episodeId} aria-label={`查看回合 ${item.instrumentName} ${formatBeijingDate(item.startedAt)}，原因：${item.reasonLabel}`} onClick={() => onOpenEpisode(item.instrumentId, item.episodeId)}>查看回合</button>
            </span>
          </article>
        ))}
      </div>
    </section>
  );
}

export function PatternInsights({
  report,
  facts,
  suggestions,
  episodeContexts,
  onConfirmSuggestion,
  onEditSuggestion,
  onRejectSuggestion,
  onRevokeSuggestion,
  onOpenEpisode,
  scopedEpisodeIds, strategyReturn,
  initialOutcomeView = "overall",
  category: controlledCategory,
  onCategoryChange,
}: Props) {
  const [localCategory, setLocalCategory] = useState<Category>("all");
  const category = controlledCategory ?? localCategory;
  const changeCategory = (next: Category) => {
    if (controlledCategory === undefined) setLocalCategory(next);
    onCategoryChange?.(next);
  };
  const [outcomeView, setOutcomeView] = useState<OutcomeView>(initialOutcomeView);
  const factsByEpisode = useMemo(
    () => new Map(facts.map((fact) => [fact.episodeId, fact])),
    [facts],
  );
  const matches = (insight: PatternInsight) =>
    category === "all" || insight.category === category;
  const formal = report.formalInsights.filter(matches).slice(0, 5);
  const early = report.earlySignals.filter(matches);
  const descriptive = report.descriptiveStatistics.filter(matches);
  const hasAny =
    formal.length > 0 || early.length > 0 || descriptive.length > 0;
  const outcomeExclusions = report.outcomeStructure?.excluded ?? [];
  const ipoExclusions = report.ipoBreakdown?.excluded ?? [];
  const marketExclusions = report.marketBreakdown?.groups.flatMap((group) => group.excluded) ?? [];
  const reports = {
    overall: report.outcomeStructure,
    ipo: report.ipoBreakdown,
    market: report.marketBreakdown,
  };
  const outcomeOptions = OUTCOME_VIEW_OPTIONS.map(({ id, label }) => ({
    id,
    label,
    disabled: !reports[id],
    buttonId: `outcome-view-tab-${id}`,
    controls: `outcome-view-panel-${id}`,
  }));
  const activeOutcomeView = reports[outcomeView]
    ? outcomeView
    : outcomeOptions.find((option) => !option.disabled)?.id;
  const missing = outcomeOptions.filter((option) => option.disabled);
  const exclusions = Array.from(
    new Map(
      [...report.excluded, ...outcomeExclusions, ...ipoExclusions, ...marketExclusions].map((item) => [
        `${item.episodeId}:${item.reason}`,
        item,
      ]),
    ).values(),
  );

  return (
    <section className="pattern-insights" aria-label="模式洞察页面">
      <header className="insights-header">
        <div>
          <span className="eyebrow">Pattern Insights</span>
          <h1>模式洞察</h1>
          <p>
            只使用本机结构化事实与用户确认标签；结论描述相关性，不提供交易建议。
          </p>
        </div>
        <div className="insights-summary">
          <Database size={15} />
          <span>{facts.length} 个合格回合</span>
          <b>
            {report.metricBasis === "r-multiple" ? "R 口径" : "收益率口径"}
          </b>
        </div>
      </header>

      {scopedEpisodeIds && strategyReturn && <StrategyAttributionPanel ids={scopedEpisodeIds}
        position={strategyReturn} open={onOpenEpisode} outcome={outcomeView} restore={setOutcomeView} />}
      {activeOutcomeView && (
        <section aria-label="收益结构分析" style={{ marginTop: 18 }}>
          <SegmentedTabs
            ariaLabel="收益结构分析分组"
            value={activeOutcomeView}
            onChange={setOutcomeView}
            selection="selected"
            options={outcomeOptions}
          />
          {missing.length > 0 && (
            <p>{missing.map((option) => option.label).join("、")}暂无分析数据，暂不可选。</p>
          )}

          {activeOutcomeView === "overall" && report.outcomeStructure && (
            <div
              role="tabpanel"
              id="outcome-view-panel-overall"
              aria-labelledby="outcome-view-tab-overall"
            >
              <OutcomeStructure
                report={report.outcomeStructure}
                facts={facts}
                onOpenEpisode={onOpenEpisode}
              />
              {report.outcomeDiagnostics && (
                <OutcomeDiagnostics
                  report={report.outcomeDiagnostics}
                  facts={facts}
                  onOpenEpisode={onOpenEpisode}
                />
              )}
            </div>
          )}

          {activeOutcomeView === "ipo" && report.ipoBreakdown && (
            <div
              role="tabpanel"
              id="outcome-view-panel-ipo"
              aria-labelledby="outcome-view-tab-ipo"
            >
              <IpoBreakdown
                report={report.ipoBreakdown}
                facts={facts}
                onOpenEpisode={onOpenEpisode}
              />
            </div>
          )}

          {activeOutcomeView === "market" && report.marketBreakdown && (
            <div
              role="tabpanel"
              id="outcome-view-panel-market"
              aria-labelledby="outcome-view-tab-market"
            >
              <MarketBreakdown
                report={report.marketBreakdown}
                facts={facts}
                onOpenEpisode={onOpenEpisode}
              />
            </div>
          )}
        </section>
      )}

      <details className="insight-suggestions"><summary>待确认规则建议（{suggestions.filter(item => item.status === "suggested").length}）</summary>
      <TagSuggestionPanel
        suggestions={suggestions}
        episodeContexts={episodeContexts}
        onConfirm={onConfirmSuggestion}
        onEdit={onEditSuggestion}
        onReject={onRejectSuggestion}
        onRevoke={onRevokeSuggestion}
        onOpenEpisode={onOpenEpisode}
      />

      </details>

      <nav className="insight-category-tabs" aria-label="洞察分类">
        {CATEGORY_OPTIONS.map((option) => (
          <button
            type="button"
            key={option.id}
            className={category === option.id ? "active" : ""}
            aria-label={option.ariaLabel}
            aria-current={category === option.id ? "page" : undefined}
            onClick={() => changeCategory(option.id)}
          >
            {option.label}
          </button>
        ))}
      </nav>

      {!hasAny && (
        <section className="insights-empty">
          <BarChart3 size={22} />
          <h2>还没有足够样本形成模式</h2>
          <p>至少需要 3 个可比较回合才会显示早期线索。</p>
        </section>
      )}

      {formal.length > 0 && (
        <section className="insight-section" aria-label="已收录观察">
          <header>
            <BookOpenCheck size={16} />
            <h2>已收录观察</h2>
            <span>描述性结果；首页最多显示 5 条</span>
          </header>
          <div className={`${styles.observationList} insight-card-list`}>
            {formal.map((item) => (
              <InsightCard
                key={item.id}
                insight={item}
                factsByEpisode={factsByEpisode}
                onOpenEpisode={onOpenEpisode}
              />
            ))}
          </div>
        </section>
      )}

      {early.length > 0 && (
        <section className="insight-section" aria-label="早期线索">
          <header>
            <BarChart3 size={16} />
            <h2>早期线索</h2>
            <span>3–4 个样本</span>
          </header>
          <div className={`${styles.observationList} insight-card-list`}>
            {early.map((item) => (
              <InsightCard
                key={item.id}
                insight={item}
                factsByEpisode={factsByEpisode}
                onOpenEpisode={onOpenEpisode}
                early
              />
            ))}
          </div>
        </section>
      )}

      {descriptive.length > 0 && (
        <section className="insight-section" aria-label="描述统计">
          <header>
            <Database size={16} />
            <h2>描述统计</h2>
            <span>基准样本少于 3，不比较差异</span>
          </header>
          <div className="insight-card-list">
            {descriptive.map((item) => (
              <InsightCard
                key={item.id}
                insight={item}
                factsByEpisode={factsByEpisode}
                onOpenEpisode={onOpenEpisode}
                descriptive
              />
            ))}
          </div>
        </section>
      )}

      <ExclusionList exclusions={exclusions} onOpenEpisode={onOpenEpisode} />
    </section>
  );
}
