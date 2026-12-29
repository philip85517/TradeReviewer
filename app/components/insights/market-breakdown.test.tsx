import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InsightEpisodeFact } from "../../lib/insights/episode-facts";
import { buildMarketBreakdownReport } from "../../lib/insights/market-breakdown";
import { MarketBreakdown } from "./market-breakdown";

function fact(episodeId: string, market: string, returnPercent: string | null, currency?: string): InsightEpisodeFact {
  return {
    episodeId,
    instrumentId: `${market}:${episodeId}`,
    instrumentSymbol: episodeId,
    instrumentName: episodeId,
    market,
    direction: "long",
    startedAt: "2025-01-01T15:00:00Z",
    endedAt: "2025-01-02T15:00:00Z",
    netPnl: returnPercent ?? "0",
    returnPercent,
    currency,
    rMultiple: null,
    holdingMilliseconds: 86_400_000,
    holdingDays: "1",
    averageEntryPrice: "10",
    openingExecutionCount: 1,
    addOnCount: 0,
    mfePercent: null,
    maePercent: null,
    givebackPercent: null,
    confirmedTagIds: [],
    tagDictionaryVersion: 1,
    confirmedRuleVersions: [],
    calculationVersion: 1,
  };
}

describe("MarketBreakdown", () => {
  afterEach(cleanup);

  it("shows each market's sample count, shared core metrics, and descriptive-only warning", () => {
    const facts = [fact("us-a", "US", "12"), fact("us-b", "US", "-1"), fact("hk-a", "HK", "2")];
    render(
      <MarketBreakdown
        report={buildMarketBreakdownReport(facts, [])}
        facts={facts}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByRole("region", { name: "分市场收益结构" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "分市场表现" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "美股" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "港股" })).toBeInTheDocument();
    expect(screen.getByText("2 个合格回合")).toBeInTheDocument();
    expect(screen.getByText("1 个合格回合")).toBeInTheDocument();
    expect(screen.getAllByText("仅描述统计：样本少于 3，不生成诊断或排名。")).toHaveLength(5);
    expect(screen.getAllByText("口径：收益率口径")).toHaveLength(5);
    expect(screen.getByText("跨币种仅合并可比较的收益率和比例指标；金额不可用时显示未知。")).toBeInTheDocument();
    const hk = within(screen.getByRole("article", { name: "港股收益结构" }));
    const us = within(screen.getByRole("article", { name: "美股收益结构" }));
    expect(us.getByText("有效样本胜率（含持平）").nextElementSibling).toHaveTextContent("50%");
    expect(us.getByRole("button", { name: "美股，非持平胜率 50%，赔率 12，2 个回合" }))
      .toHaveStyle({ left: "50%", top: "0%" });
    expect(hk.getByRole("img", { name: /胜率—赔率/ })).toBeInTheDocument();
    expect(hk.queryByText(/点击点可打开/)).not.toBeInTheDocument();
  });

  it("keeps metrics, exclusions and bucket details when no returns qualify for the plot", async () => {
    const user = userEvent.setup();
    const facts = [{ ...fact("us-a", "US", "3"), returnPercent: null }];
    render(<MarketBreakdown report={buildMarketBreakdownReport(facts, [])} facts={facts} onOpenEpisode={vi.fn()} />);
    const us = within(screen.getByRole("article", { name: "美股收益结构" }));
    expect(us.getByText(/另有 1 个回合排除/)).toBeInTheDocument();
    expect(within(us.getByLabelText("美股核心指标")).getAllByRole("definition")).toHaveLength(11);
    expect(us.getByText("0 / 0 / 0")).toBeInTheDocument();
    expect(us.getByText(/无法绘制胜率—赔率关系图/)).toBeInTheDocument();
    expect(us.queryByRole("img")).not.toBeInTheDocument();
    expect(us.getByText(/结果分布/)).toBeInTheDocument();
    await user.click(us.getByText("收益桶明细"));
    expect(us.getByRole("table", { name: "美股收益桶及回合入口" })).toBeVisible();
  });

  it("opens a market episode from its plot and accessible transaction list", async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const facts = [fact("us-a", "US", "3"), fact("us-b", "US", "-1")];
    render(
      <MarketBreakdown
        report={buildMarketBreakdownReport(facts, [])}
        facts={facts}
        onOpenEpisode={onOpenEpisode}
      />,
    );

    const us = within(screen.getByRole("article", { name: "美股收益结构" }));
    expect(us.getByRole("table", { name: "胜率—赔率关系的可读替代表格" })).toBeInTheDocument();
    const point = us.getByRole("button", { name: "美股，非持平胜率 50%，赔率 3，2 个回合" });
    expect(point).toHaveStyle({ left: "50%" });
    expect(Number.parseFloat(point.style.top)).toBeCloseTo(100 - 3 / 9 * 100);
    await user.click(point);
    point.focus();
    await user.keyboard("{Enter} ");
    expect(onOpenEpisode).toHaveBeenCalledTimes(3);
    expect(onOpenEpisode).toHaveBeenLastCalledWith("US:us-a", "us-a");
    onOpenEpisode.mockClear();
    await user.click(screen.getByRole("button", {
      name: "查看美股 us-a us-a，2025-01-01 23:00 · 第1笔，收益 3%",
    }));
    expect(onOpenEpisode).toHaveBeenCalledWith("US:us-a", "us-a");
  });

  it("shows unknown market and unavailable metric as unknown, not zero", () => {
    const facts = [fact("other", "OTC", "1")];
    render(
      <MarketBreakdown
        report={buildMarketBreakdownReport(facts, [])}
        facts={facts}
        onOpenEpisode={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "未知市场" })).toBeInTheDocument();
    expect(screen.getByText("未知市场字段，保留在未知组，不参与市场排名。")).toBeInTheDocument();
    const odds = within(screen.getByRole("article", { name: "未知市场收益结构" })).getByText("赔率", { selector: "dt" });
    expect(odds).toBeInTheDocument();
    expect(odds.nextElementSibling?.tagName).toBe("DD");
    expect(odds.nextElementSibling).toHaveTextContent(/^—$/);
  });

  it("puts the only active market first, including a zero-qualified market, without hiding empty groups", () => {
    const facts = [fact("hk-excluded", "HK", null)];
    render(
      <MarketBreakdown
        report={buildMarketBreakdownReport(facts, [])}
        facts={facts}
        onOpenEpisode={vi.fn()}
      />,
    );

    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-insight-market]"));
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveAttribute("data-insight-market", "HK");
    expect(cards[0]).toHaveAttribute("data-market-priority", "true");
    expect(cards[0]).toHaveTextContent("当前市场");
    expect(cards[0]).toHaveTextContent("0 个合格回合");
    expect(screen.getByRole("article", { name: "美股收益结构" })).toHaveTextContent("0 个合格回合");
  });

  it("labels a fully empty range separately and keeps mixed markets in stable order", () => {
    const view = render(
      <MarketBreakdown report={buildMarketBreakdownReport([], [])} facts={[]} onOpenEpisode={vi.fn()} />,
    );
    expect(screen.getByLabelText("当前市场范围")).toHaveTextContent("当前范围无数据");

    const mixedFacts = [fact("us-a", "US", "1"), fact("hk-a", "HK", "2")];
    view.rerender(
      <MarketBreakdown report={buildMarketBreakdownReport(mixedFacts, [])} facts={mixedFacts} onOpenEpisode={vi.fn()} />,
    );
    expect(screen.getByLabelText("当前市场范围")).toHaveTextContent("混合市场范围");
    expect(Array.from(document.querySelectorAll<HTMLElement>("[data-insight-market]"))
      .slice(0, 2).map((card) => card.dataset.insightMarket)).toEqual(["US", "HK"]);
  });

  it("keeps original-currency amount and return state in a market card", async () => {
    const facts = [
      fact("hk-win", "HK", "3", "HKD"),
      fact("hk-loss", "HK", "-1", "HKD"),
    ];
    render(
      <MarketBreakdown
        report={buildMarketBreakdownReport(facts, [])}
        facts={facts}
        onOpenEpisode={vi.fn()}
      />,
    );

    const hk = screen.getByRole("article", { name: "港股收益结构" });
    expect(hk).toHaveTextContent("金额口径：跨币种不合并金额");
    await within(hk).findByText("查看港股交易回合（2）");
    expect(hk).toHaveTextContent("hk-win · 3%");
    expect(hk).toHaveTextContent("hk-loss · -1%");
  });
});
