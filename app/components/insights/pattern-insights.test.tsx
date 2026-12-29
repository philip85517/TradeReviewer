import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InsightEpisodeExclusion, InsightEpisodeFact } from "../../lib/insights/episode-facts";
import type {
  PatternInsight,
  PatternInsightReport,
} from "../../lib/insights/insight-engine";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { buildPatternInsightReport } from "../../lib/insights/insight-engine";
import { buildOutcomeStructureReport } from "../../lib/insights/outcome-structure";
import { PatternInsights, type Category } from "./pattern-insights";
import { readGlobalStyles } from "../../../tests/read-global-styles";

const globalStyles = readGlobalStyles();

function fact(
  episodeId: string,
  instrumentName: string,
  symbol: string,
  returnPercent: string,
  overrides: Partial<InsightEpisodeFact> = {},
): InsightEpisodeFact {
  return {
    episodeId,
    instrumentId: `US:${symbol}`,
    instrumentSymbol: symbol,
    instrumentName,
    market: "US",
    direction: "long",
    startedAt: "2025-01-02T15:00:00Z",
    endedAt: "2025-01-05T15:00:00Z",
    netPnl: returnPercent,
    returnPercent,
    rMultiple: returnPercent,
    holdingMilliseconds: 259_200_000,
    holdingDays: "3",
    averageEntryPrice: "10",
    openingExecutionCount: 1,
    addOnCount: 0,
    mfePercent: "8",
    maePercent: "-3",
    givebackPercent: "2",
    confirmedTagIds: ["breakout"],
    tagDictionaryVersion: 1,
    confirmedRuleVersions: [],
    calculationVersion: 1,
    ...overrides,
  };
}

function insight(
  overrides: Partial<PatternInsight> = {},
): PatternInsight {
  return {
    id: "tag:breakout",
    category: "pattern",
    dimension: {
      kind: "confirmed-tag",
      id: "confirmed-tag",
      value: "breakout",
      label: "突破",
    },
    confidence: "usable",
    metricBasis: "r-multiple",
    sampleCount: 5,
    baselineCount: 3,
    timeRange: {
      start: "2025-01-02T15:00:00Z",
      end: "2025-06-02T15:00:00Z",
    },
    medianTagged: "1.8",
    medianBaseline: "0.6",
    medianDifference: "1.2",
    winRate: "60",
    netPnl: "850",
    pathSampleCount: 5,
    medianMfePercent: "8",
    medianMaePercent: "-3",
    medianGivebackPercent: "2",
    planAdherenceRate: "80",
    evidenceEpisodeIds: ["episode-win"],
    counterexampleEpisodeIds: ["episode-loss"],
    baselineEpisodeIds: ["episode-base"],
    conclusion:
      "突破样本的中位 R 为 1.8，与基准组相差 1.2；这是相关性描述，不代表因果。",
    tagDictionaryVersion: 1,
    ruleVersions: [
      { ruleId: "entry-20d-breakout", ruleVersion: 1 },
    ],
    calculationVersion: 1,
    ...overrides,
  };
}

const facts = [
  fact("episode-win", "小鹏汽车", "XPEV", "2"),
  fact("episode-loss", "英伟达", "NVDA", "-1"),
  fact("episode-base", "小米集团-W", "1810", "0.5"),
];

function report(
  overrides: Partial<PatternInsightReport> = {},
): PatternInsightReport {
  return {
    metricBasis: "r-multiple",
    formalInsights: [insight()],
    earlySignals: [],
    descriptiveStatistics: [],
    excluded: [
      {
        episodeId: "episode-open",
        instrumentId: "US:OPEN",
        instrumentName: "开放持仓股票",
        startedAt: "2025-07-01T15:00:00Z",
        endedAt: null,
        reason: "open-episode",
        reasonLabel: "持仓回合尚未结束",
      },
    ],
    calculationVersion: 1,
    ...overrides,
  };
}

describe("PatternInsights", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps insights usable and retries an attribution response missing its episodes", async () => {
    const user = userEvent.setup();
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ version: 1, episodes: [], groups: [], exclusions: [] }));
    vi.stubGlobal("fetch", request);
    render(
      <PatternInsights
        report={report()}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
        scopedEpisodeIds={new Set(["episode-win"])}
        strategyReturn={{ current: null }}
      />,
    );
    const panel = within(screen.getByRole("region", { name: "策略执行归因" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("无法读取策略归因");
    expect(panel.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: /查看回合 开放持仓股票/ })).toBeEnabled();
    await user.click(panel.getByRole("button", { name: "重试" }));
    expect(await panel.findByText("当前范围没有匹配的已完成实盘复盘。")).toBeVisible();
    expect(panel.getByRole("combobox")).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps excluded episode navigation available when facts omit the episode", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    render(
      <PatternInsights
        report={report()}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={onOpenEpisode}
      />,
    );
    await user.click(screen.getByRole("button", { name: /查看回合 开放持仓股票/ }));
    expect(onOpenEpisode).toHaveBeenCalledWith("US:OPEN", "episode-open");
    const card = document.querySelector('[data-insight-card="tag:breakout"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('details[data-insight-section=\'["tag:breakout","evidence"]\']')).toBeInTheDocument();
    expect(card?.querySelector('details[data-insight-section=\'["tag:breakout","counterexamples"]\']')).toBeInTheDocument();
    expect(card?.querySelector('details[data-insight-section=\'["tag:breakout","baseline"]\']')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /查看证据 小鹏汽车 XPEV/ })).toHaveAttribute("data-insight-target", "episode-win");
    expect(screen.getByRole("button", { name: /查看回合 开放持仓股票/ })).toHaveAttribute("data-insight-target", "episode-open");
  });

  it("jumps to exclusion details with Enter and restores focus to the sample explanation", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const excluded: InsightEpisodeExclusion = {
      episodeId: "episode-missing",
      instrumentId: "US:MISSING",
      instrumentName: "缺失数据股票",
      startedAt: "2025-07-01T15:00:00Z",
      endedAt: "2025-07-02T15:00:00Z",
      reason: "missing-comparison-metric",
      reasonLabel: "缺失成本基础",
    };
    render(
      <PatternInsights
        report={report({
          sampleChain: {
            rangeCount: 3,
            eligibleCount: 2,
            excludedCount: 2,
            eligibleEpisodeIds: ["episode-win", "episode-loss"],
            excluded: [
              excluded,
              { ...excluded, reason: "ipo-cost-incomplete", reasonLabel: "缺失持有时长" },
            ],
          },
        })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={onOpenEpisode}
      />,
    );

    const sampleLink = screen.getByRole("button", { name: "查看排除明细" });
    sampleLink.focus();
    await user.keyboard("{Enter}");
    expect(document.querySelector("[data-insight-exclusion]")).toHaveFocus();
    const returnButton = screen.getByRole("button", { name: "返回样本说明" });
    await user.click(returnButton);
    expect(sampleLink).toHaveFocus();
    expect(screen.getByText(/缺失成本基础 1 个回合 · 缺失持有时长 1 个回合/)).toBeVisible();
    expect(returnButton).toBeInTheDocument();
  });

  it.each([
    ["r-multiple", "净盈亏 ÷ 计划风险金额"],
    ["return-percent", "净盈亏 ÷ 累计开仓金额"],
  ] as const)("explains %s separately from the tagged win rate", (metricBasis, formula) => {
    render(
      <PatternInsights
        report={report({ formalInsights: [insight({ metricBasis })] })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByText(/胜率为 5 个标签样本中该指标大于 0 的回合占比/)).toHaveTextContent(formula);
  });

  it("shows the return structure summary, accessible distribution table, and opens a bucket episode", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const outcomeFacts = [
      fact("episode-win", "小鹏汽车", "XPEV", "2"),
      fact("episode-loss", "英伟达", "NVDA", "-1"),
      fact("episode-base", "小米集团-W", "1810", "0.5"),
      fact("episode-profit-small", "腾讯控股", "0700", "1"),
      fact("episode-loss-2", "苹果", "AAPL", "-2"),
      fact("episode-loss-3", "微软", "MSFT", "-3"),
    ];

    render(
      <PatternInsights
        report={report({
          outcomeStructure: buildOutcomeStructureReport(outcomeFacts, []),
        })}
        facts={outcomeFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={onOpenEpisode}
      />,
    );

    expect(screen.getByRole("region", { name: "收益结构" })).toBeInTheDocument();
    expect(screen.getByText("主口径：已平仓且费用后收益率可用的回合；描述统计不代表因果或交易建议。")).toBeInTheDocument();
    expect(screen.getByText("盈利 / 亏损 / 持平")).toBeInTheDocument();
    expect(screen.getByText("有效样本胜率（含持平）")).toBeInTheDocument();
    expect(screen.getByText("收益率分布的可读替代表格")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /收益率分布（零收益线：0%）/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "胜率—赔率散点图，含盈亏平衡线" })).toBeInTheDocument();
    expect(screen.getByLabelText("零收益参考线 0%")).toBeInTheDocument();
    expect(screen.getByText("胜率—赔率关系的可读替代表格")).toBeInTheDocument();
    expect(screen.getByText(/盈利侧：可可靠分类/)).toBeInTheDocument();

    await user.click(screen.getByText(/大赚 · 1 笔/));
    await user.click(screen.getByRole("button", { name: /查看大赚 小鹏汽车 XPEV，2025-01-02 23:00，收益 2%/ }));
    expect(onOpenEpisode).toHaveBeenCalledWith("US:XPEV", "episode-win");
  });

  it("shows the complete outcome analysis with diagnostics, IPO groups, and market groups", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const analysisFacts = [
      fact("profit-1", "盈利一", "P1", "1", { ipoClassification: "ipo", ipoEvidence: [{ id: "ipo-1", label: "配售" }] }),
      fact("profit-2", "盈利二", "P2", "2", { ipoClassification: "ipo", ipoEvidence: [{ id: "ipo-2", label: "获配" }] }),
      fact("profit-3", "盈利三", "P3", "3", { ipoClassification: "non-ipo" }),
      fact("profit-4", "盈利四", "P4", "4", { ipoClassification: "non-ipo" }),
      fact("profit-5", "盈利五", "P5", "5", { market: "JP", ipoClassification: "unknown", ipoClassificationReason: "库存来源不明确" }),
      fact("loss-1", "亏损一", "L1", "-1", { ipoClassification: "non-ipo" }),
      fact("loss-2", "亏损二", "L2", "-2", { ipoClassification: "non-ipo" }),
      fact("loss-3", "亏损三", "L3", "-3", { ipoClassification: "unknown", ipoClassificationReason: "历史缺口" }),
      fact("loss-4", "亏损四", "L4", "-4", { ipoClassification: "unknown", ipoClassificationReason: "库存冲突" }),
      fact("loss-5", "亏损五", "L5", "-20", { ipoClassification: "non-ipo" }),
    ];

    render(
      <PatternInsights
        report={buildPatternInsightReport(analysisFacts, [])}
        facts={analysisFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={onOpenEpisode}
      />,
    );

    expect(screen.getByRole("tablist", { name: "收益结构分析分组" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "总体" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "收益结构" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "尾部结构诊断" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "新股来源拆分" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "分市场收益结构" })).not.toBeInTheDocument();
    expect(screen.getAllByText(/不代表因果或交易建议/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("tab", { name: "IPO / 非新股" }));
    expect(screen.getByRole("tab", { name: "IPO / 非新股" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "新股来源拆分" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "新股 / 非新股来源拆分" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "无法判定" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "收益结构" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "市场" }));
    expect(screen.getByRole("tab", { name: "市场" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "分市场收益结构" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "分市场表现" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "新股来源拆分" })).not.toBeInTheDocument();

    await user.click(screen.getByText(/查看未知市场交易回合/));
    await user.click(screen.getByRole("button", {
      name: "查看未知市场 盈利五 P5，2025-01-02 23:00，收益 5%",
    }));
    expect(onOpenEpisode).toHaveBeenCalledWith("US:P5", "profit-5");
  });

  it("renders unavailable outcome metrics as a dash instead of zero", () => {
    const outcomeFacts = [fact("episode-win", "小鹏汽车", "XPEV", "2")];
    render(
      <PatternInsights
        report={report({
          outcomeStructure: buildOutcomeStructureReport(outcomeFacts, []),
        })}
        facts={outcomeFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    const odds = screen.getByText("赔率", { selector: "dt" }).parentElement;
    expect(odds).toHaveTextContent("赔率—");
    expect(odds).not.toHaveTextContent("赔率0");
  });

  it("distinguishes same-day distribution rows with stable ordinals", async () => {
    const user = userEvent.setup();
    const duplicateDayFacts = [
      fact("profit-1", "盈利一", "P1", "1"),
      fact("profit-2", "盈利二", "P2", "2"),
      fact("profit-3", "盈利三", "P3", "3"),
      fact("profit-4", "盈利四", "P4", "4"),
      fact("loss-1", "亏损一", "L1", "-1"),
      fact("loss-2", "亏损二", "L2", "-2"),
      fact("loss-3", "亏损三", "L3", "-3"),
      fact("loss-4", "亏损四", "L4", "-4"),
    ];
    render(
      <PatternInsights
        report={report({ outcomeStructure: buildOutcomeStructureReport(duplicateDayFacts, []) })}
        facts={duplicateDayFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    await user.click(screen.getByText(/大赚 · 2 笔/));
    const largeProfitRows = screen.getAllByRole("button", { name: /查看大赚/ });
    expect(largeProfitRows.map(row => row.getAttribute("aria-label"))).toEqual([
      "查看大赚 盈利三 P3，2025-01-02 23:00 · 第1笔，收益 3%",
      "查看大赚 盈利四 P4，2025-01-02 23:00 · 第2笔，收益 4%",
    ]);
  });

  it("keeps segmented choices scoped and supports keyboard focus without committing", async () => {
    const user = userEvent.setup();
    const analysisFacts = [fact("episode-win", "小鹏汽车", "XPEV", "2")];
    const page = (data: PatternInsightReport) => (
      <PatternInsights
        report={data}
        facts={analysisFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />
    );
    const { rerender } = render(page(report({ outcomeStructure: buildOutcomeStructureReport(analysisFacts, []) })));
    const overall = screen.getByRole("tab", { name: "总体" });
    const ipo = screen.getByRole("tab", { name: "IPO / 非新股" });
    expect(overall).toHaveAttribute("aria-selected", "true");
    expect(ipo).toBeDisabled();
    expect(screen.getByText("IPO / 非新股、市场暂无分析数据，暂不可选。")).toBeVisible();
    await user.click(overall);
    await user.keyboard("{ArrowRight}");
    expect(overall).toHaveFocus();
    expect(overall).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(overall).toHaveFocus();
    const viewReturn = screen.getByRole("button", { name: "收益率" });
    const viewPnl = screen.getByRole("button", { name: "净盈亏贡献" });
    expect(viewReturn).toHaveAttribute("aria-pressed", "true");
    await user.click(viewReturn);
    await user.keyboard("{ArrowRight}");
    expect(viewPnl).toHaveFocus();
    expect(viewReturn).toHaveAttribute("aria-pressed", "true");
    expect(viewPnl).toHaveAttribute("aria-pressed", "false");
    await user.keyboard("{Escape}");
    expect(viewReturn).toHaveFocus();
    await user.keyboard("{End}{Enter}");
    expect(viewPnl).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "逐回合净盈亏贡献" })).toBeVisible();
    expect(overall).toHaveAttribute("aria-selected", "true");

    const { marketBreakdown } = buildPatternInsightReport(analysisFacts, []);
    rerender(page(report({ marketBreakdown })));
    expect(overall).toBeDisabled();
    expect(screen.getByRole("tab", { name: "市场" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "市场" })).toBeVisible();
  });

  it("shows explainable formal metrics, evidence, counterexamples, and exclusions", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <PatternInsights
        report={report()}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={onOpenEpisode}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "模式洞察" }),
    ).toBeInTheDocument();
    expect(screen.getByText("可比较样本")).toBeInTheDocument();
    expect(screen.getByText("5 个标签样本 · 3 个基准样本")).toBeInTheDocument();
    expect(screen.getByText("口径：计划风险 R")).toBeInTheDocument();
    expect(screen.getByText("中位 1.8R")).toBeInTheDocument();
    expect(screen.getByText("基准 0.6R")).toBeInTheDocument();
    expect(screen.getByText("胜率 60%")).toBeInTheDocument();
    expect(screen.getByText("净盈亏 币种未知 +850")).toBeInTheDocument();
    expect(screen.getByText("金额覆盖：标签样本 5 · 币种未知 原币")).toBeInTheDocument();
    expect(screen.getByText("MFE 8%")).toBeInTheDocument();
    expect(screen.getByText("MAE -3%")).toBeInTheDocument();
    expect(screen.getByText("回吐 2%")).toBeInTheDocument();
    expect(screen.getByText("计划遵守 80%")).toBeInTheDocument();
    expect(
      screen.getByText("标签字典 v1 · 计算 v1 · entry-20d-breakout v1"),
    ).toBeInTheDocument();
    expect(screen.getByText("小鹏汽车（XPEV）")).toBeInTheDocument();
    expect(screen.getByText("英伟达（NVDA）")).toBeInTheDocument();
    expect(screen.getByText("持仓回合尚未结束")).toBeInTheDocument();

    await user.click(screen.getByText("证据交易（1）"));
    await user.click(
      screen.getByRole("button", {
        name: /^查看证据 小鹏汽车 XPEV，.+ 至 .+$/,
      }),
    );
    expect(onOpenEpisode).toHaveBeenCalledWith(
      "US:XPEV",
      "episode-win",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("marks the three evidence groups and disambiguates same-name same-day episodes", async () => {
    const user = userEvent.setup();
    const duplicateFacts = [
      fact("same-1", "同名标的", "SAME", "1", {
        startedAt: "2025-01-02T15:00:00Z",
        endedAt: "2025-01-05T15:00:00Z",
      }),
      fact("same-2", "同名标的", "SAME", "2", {
        startedAt: "2025-01-02T18:00:00Z",
        endedAt: "2025-01-05T18:00:00Z",
      }),
    ];
    render(
      <PatternInsights
        report={report({
          formalInsights: [insight({
            evidenceEpisodeIds: ["same-1", "same-2"],
            counterexampleEpisodeIds: [],
            baselineEpisodeIds: [],
          })],
        })}
        facts={duplicateFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    const card = document.querySelector('[data-insight-card="tag:breakout"]');
    expect(card).not.toBeNull();
    const groups = card?.querySelectorAll(".insight-evidence-grid > details") ?? [];
    expect(groups).toHaveLength(3);
    expect(Array.from(groups).map((group) => group.getAttribute("data-insight-group"))).toEqual([
      "evidence",
      "counterexamples",
      "baseline",
    ]);
    await user.click(screen.getByText("证据交易（2）"));
    const rows = screen.getAllByRole("button", { name: /查看证据 同名标的 SAME/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      expect.stringContaining("第1个回合"),
      expect.stringContaining("第2个回合"),
    ]);
  });

  it("shows unavailable path aggregates as unknown rather than zero", () => {
    render(
      <PatternInsights
        report={report({
          formalInsights: [insight({
            pathSampleCount: 0,
            medianMfePercent: null,
            medianMaePercent: null,
            medianGivebackPercent: null,
          })],
          excluded: [],
        })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByText("MFE —")).toBeInTheDocument();
    expect(screen.getByText("MAE —")).toBeInTheDocument();
    expect(screen.getByText("回吐 —")).toBeInTheDocument();
    expect(screen.getByText("路径样本 0 / 5 个标签样本 · 日线不完整")).toBeInTheDocument();
  });

  it("labels an incomplete path as loading while daily candles are hydrating", () => {
    render(
      <PatternInsights
        report={report({
          formalInsights: [insight({
            pathSampleCount: 0,
            medianMfePercent: null,
            medianMaePercent: null,
            medianGivebackPercent: null,
          })],
          excluded: [],
        })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
        pathDataState="loading"
      />,
    );

    expect(screen.getByText("路径样本 0 / 5 个标签样本 · 正在核对日线")).toBeInTheDocument();
    expect(screen.queryByText("路径样本 0 / 5 个标签样本 · 日线不完整")).not.toBeInTheDocument();
  });

  it("filters categories and labels early-only data without promoting it", async () => {
    const user = userEvent.setup();
    const early = insight({
      id: "tag:fomo",
      category: "execution-psychology",
      dimension: {
        kind: "confirmed-tag",
        id: "confirmed-tag",
        value: "fomo",
        label: "FOMO",
      },
      confidence: "early-signal",
      sampleCount: 3,
      baselineCount: 5,
      conclusion:
        "FOMO 当前仅有 3 个样本，这是相关性描述，不代表因果。",
    });
    render(
      <PatternInsights
        report={report({
          formalInsights: [
            insight(),
            insight({
              id: "direction:long",
              category: "condition",
              dimension: {
                kind: "direction",
                id: "direction",
                value: "long",
                label: "多头回合",
              },
              tagDictionaryVersion: null,
            }),
          ],
          earlySignals: [early],
          excluded: [],
        })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "只看交易条件" }),
    );
    expect(screen.getByText("多头回合")).toBeInTheDocument();
    expect(screen.queryByText("突破")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "只看执行与心理" }),
    );
    expect(screen.getByText("FOMO")).toBeInTheDocument();
    expect(screen.getByText("样本不足，仅供观察")).toBeInTheDocument();
    expect(screen.queryByText("可比较样本")).not.toBeInTheDocument();
  });

  it("uses the report basis for evidence rows even when R is available", () => {
    render(
      <PatternInsights
        report={report({
          metricBasis: "return-percent",
          formalInsights: [
            insight({
              metricBasis: "return-percent",
              medianTagged: "11.1111111111111",
              medianBaseline: "0.5555555555555",
              winRate: "66.6666666666667",
            }),
          ],
        })}
        facts={[
          {
            ...facts[0],
            rMultiple: "99",
            returnPercent: "10.4972375690608",
          },
          ...facts.slice(1),
        ]}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByText("中位 11.11%")).toBeInTheDocument();
    expect(screen.getByText("基准 0.56%")).toBeInTheDocument();
    expect(screen.getByText("胜率 66.67%")).toBeInTheDocument();
    expect(screen.getByText("10.5%", { selector: "b" })).toBeInTheDocument();
    expect(screen.queryByText("11.1111111111111%")).not.toBeInTheDocument();
    expect(screen.queryByText("99R")).not.toBeInTheDocument();
  });

  it("labels insufficient-baseline cards as descriptive statistics", () => {
    const descriptive = insight({
      id: "market:US",
      category: "condition",
      dimension: {
        kind: "market",
        id: "market",
        value: "US",
        label: "美股",
      },
      sampleCount: 8,
      baselineCount: 1,
      medianBaseline: null,
      medianDifference: null,
      tagDictionaryVersion: null,
    });
    const { container } = render(
      <PatternInsights
        report={report({
          formalInsights: [],
          descriptiveStatistics: [descriptive],
          excluded: [],
        })}
        facts={facts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(
      container.querySelector(".insight-confidence"),
    ).toHaveTextContent("描述统计");
  });

  it("uses an honest empty state when no candidate reaches three samples", () => {
    render(
      <PatternInsights
        report={report({
          formalInsights: [],
          earlySignals: [],
          descriptiveStatistics: [],
          excluded: [],
        })}
        facts={[]}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByText("还没有足够样本形成模式")).toBeInTheDocument();
    expect(
      screen.getByText("至少需要 3 个可比较回合才会显示早期线索。"),
    ).toBeInTheDocument();
    expect(screen.queryByText("不代表因果")).not.toBeInTheDocument();
  });

  it("keeps insight controls and summary content shrinkable at narrow widths", () => {
    expect(globalStyles).toMatch(/\.review-summary-controls select[^}]*\bwidth:\s*100%[^}]*\bmin-width:\s*0/);
    expect(globalStyles).toMatch(/\.review-summary-controls > label[^}]*\bmin-width:\s*0/);
    expect(globalStyles).toMatch(/\.insights-summary[^}]*\bmin-width:\s*0/);
    expect(globalStyles).toMatch(/@media \(max-width: 680px\)[\s\S]*\.insights-header[^}]*\bflex-direction:\s*column/);
  });

  it("keeps rule suggestions collapsed while category filtering remains available", async () => {
    const user = userEvent.setup();
    render(
      <PatternInsights
        report={report({ formalInsights: [], excluded: [] })}
        facts={facts}
        suggestions={[{
          version: 1,
          tagDictionaryVersion: 1,
          id: "suggestion-1",
          episodeId: "episode-win",
          instrumentId: "US:XPEV",
          tagId: "breakout",
          finalTagId: null,
          ruleId: "entry-20d-breakout",
          ruleVersion: 1,
          status: "suggested",
          suggestedAt: "2025-06-01T00:00:00Z",
          decidedAt: null,
          evidence: [],
        } satisfies TagSuggestionRecord]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );

    const rules = screen.getByText("待确认规则建议（1）").closest("details");
    expect(rules).not.toHaveAttribute("open");
    await user.click(screen.getByRole("button", { name: "只看交易条件" }));
    expect(screen.getByRole("button", { name: "只看交易条件" })).toHaveAttribute("aria-current", "page");
    expect(rules).not.toHaveAttribute("open");
  });

  it("supports a controlled category filter", async () => {
    const user = userEvent.setup();
    const onCategoryChange = vi.fn();
    function Host() {
      const [category, setCategory] = useState<Category>("all");
      return (
        <PatternInsights
          report={report({
            formalInsights: [
              insight(),
              insight({
                id: "direction:long",
                category: "condition",
                dimension: {
                  kind: "direction",
                  id: "direction",
                  value: "long",
                  label: "多头回合",
                },
              }),
            ],
            excluded: [],
          })}
          facts={facts}
          suggestions={[]}
          episodeContexts={{}}
          category={category}
          onCategoryChange={(next) => {
            onCategoryChange(next);
            setCategory(next);
          }}
          onConfirmSuggestion={vi.fn()}
          onEditSuggestion={vi.fn()}
          onRejectSuggestion={vi.fn()}
          onOpenEpisode={vi.fn()}
        />
      );
    }

    render(<Host />);
    await user.click(screen.getByRole("button", { name: "只看交易条件" }));
    expect(onCategoryChange).toHaveBeenCalledWith("condition");
    expect(screen.getByText("多头回合")).toBeInTheDocument();
    expect(screen.queryByText("突破")).not.toBeInTheDocument();
  });

  it("keeps net PnL units explicit and refuses to add mixed currencies", () => {
    const cnyFacts = facts.map((item) => ({ ...item, currency: "CNY" }));
    const { rerender } = render(
      <PatternInsights
        report={report()}
        facts={cnyFacts}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );
    expect(screen.getByText("净盈亏 CNY +850")).toBeInTheDocument();

    rerender(
      <PatternInsights
        report={report()}
        facts={cnyFacts.map((item, index) => ({ ...item, currency: index === 0 ? "USD" : "CNY" }))}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );
    expect(screen.getByText("净盈亏 多币种（不可合计）")).toBeInTheDocument();
    expect(screen.queryByText("净盈亏 多币种 +850")).not.toBeInTheDocument();

    rerender(
      <PatternInsights
        report={report()}
        facts={[
          { ...facts[0], currency: "USD" },
          { ...facts[1], currency: "USD" },
          { ...facts[2], currency: "HKD" },
        ]}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );
    expect(screen.getByText("净盈亏 USD +850")).toBeInTheDocument();

    rerender(
      <PatternInsights
        report={report({
          formalInsights: [insight({ evidenceEpisodeIds: ["episode-win"], counterexampleEpisodeIds: ["missing-2"] })],
        })}
        facts={facts.map((item) => ({ ...item, currency: "CNY" }))}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );
    expect(screen.getByText("净盈亏 币种未知 +850")).toBeInTheDocument();

    rerender(
      <PatternInsights
        report={report({ formalInsights: [insight({ netPnl: "", evidenceEpisodeIds: ["episode-win"], counterexampleEpisodeIds: ["episode-loss"] })] })}
        facts={facts.map((item) => ({ ...item, currency: " " }))}
        suggestions={[]}
        episodeContexts={{}}
        onConfirmSuggestion={vi.fn()}
        onEditSuggestion={vi.fn()}
        onRejectSuggestion={vi.fn()}
        onOpenEpisode={vi.fn()}
      />,
    );
    expect(screen.getByText("净盈亏 币种未知：数据不足")).toBeInTheDocument();
  });
});
