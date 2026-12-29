import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingRoomQualityModel } from "../../lib/reviews/trading-room-quality";
import { QualityDetails, qualityReadProgress } from "./quality-details";

afterEach(cleanup);

function model(): TradingRoomQualityModel {
  return {
    scopeKey: "live|all|month",
    scope: {
      nature: "live",
      assetCategory: "all",
      period: { preset: "month", startDate: "2026-09-01", endDate: "2026-09-19" },
      simulationRunId: null,
      accountIds: [],
      instrumentIds: [],
      markets: [],
      currencies: [],
      reviewStatuses: [],
    },
    status: "needs-check",
    summary: "数据待检查",
    dimensions: [
      {
        id: "transaction",
        label: "交易盈亏可信度",
        status: "limited",
        totalCount: 2,
        availableCount: 1,
        affectedCount: 1,
        impact: "影响 1 个已平仓回合的收益统计。",
        reason: "费用未知",
        asOf: "2026-09-19",
        action: "open-data-check",
        actionLabel: "查看数据",
        affectedInstrumentIds: ["US:AAPL"],
        affectedEpisodeIds: ["ep-1"],
        retryableInstrumentIds: [],
        issues: [{
          id: "transaction:ep-1",
          label: "AAPL（AAPL）",
          instrumentId: "US:AAPL",
          episodeId: "ep-1",
          status: "needs-check",
          reason: "费用未知",
          action: "open-data-check",
          at: "2026-09-19",
          accountSuffix: "9002",
        }],
      },
      {
        id: "holdings",
        label: "持仓估值行情",
        status: "available",
        totalCount: 1,
        availableCount: 1,
        affectedCount: 0,
        impact: "持仓浮盈亏可用。",
        reason: "当前范围的持仓行情完整",
        asOf: "2026-09-19",
        action: "none",
        actionLabel: "",
        affectedInstrumentIds: [],
        affectedEpisodeIds: [],
        retryableInstrumentIds: [],
        issues: [],
      },
      {
        id: "historical",
        label: "历史复盘 K 线",
        status: "needs-check",
        totalCount: 1,
        availableCount: 0,
        affectedCount: 1,
        impact: "影响历史复盘 K 线，不影响可信已平仓盈亏。",
        reason: "行情源不支持",
        asOf: "2026-09-18",
        action: "source-unsupported",
        actionLabel: "查看数据源",
        affectedInstrumentIds: ["HK:0700"],
        affectedEpisodeIds: [],
        retryableInstrumentIds: [],
        issues: [{
          id: "historical:HK:0700",
          label: "腾讯（0700）",
          instrumentId: "HK:0700",
          status: "needs-check",
          reason: "行情源不支持",
          action: "source-unsupported",
          at: "2026-09-18",
        }],
      },
      {
        id: "fx",
        label: "人民币估算汇率",
        status: "limited",
        totalCount: 1,
        availableCount: 1,
        affectedCount: 0,
        impact: "跨币种人民币估算沿用旧汇率。",
        reason: "本次更新失败，沿用 2026-09-18 汇率",
        asOf: "2026-09-18",
        action: "retry",
        actionLabel: "重试汇率",
        affectedInstrumentIds: [],
        affectedEpisodeIds: [],
        retryableInstrumentIds: [],
        issues: [{
          id: "fx:refresh",
          label: "USD/CNY",
          status: "limited",
          reason: "本次更新失败，沿用 2026-09-18 汇率",
          action: "retry",
          at: "2026-09-18",
        }],
      },
    ],
    unknownAssetCount: 0,
    unknownAssetEpisodeCount: 0,
    retryQueue: [],
    supplementQueue: [],
    sourceUnsupportedQueue: [],
  };
}

describe("QualityDetails", () => {
  it("reports checked instruments including terminal read failures without calling them successful", () => {
    const selected = [{ instrument: { id: "US:AAPL" } }, { instrument: { id: "HK:0700" } }, { instrument: { id: "US:MSFT" } }];
    const progress = qualityReadProgress(selected, new Set(["US:AAPL", "HK:0700"]), {
      "US:AAPL": {},
      "HK:0700": { dailyReadFailed: true },
    });
    expect(progress).toBe("已检查 2 / 3 个标的（其中 1 个读取失败）");
    expect(progress).not.toContain("成功");
  });

  it("shows independent denominators, impact, time, and the action for each dimension", async () => {
    const user = userEvent.setup();
    const onOpenDataManagement = vi.fn();
    const onRetryDataQuality = vi.fn();
    const onOpenDataCheck = vi.fn();
    const quality = model();

    render(
      <QualityDetails
        model={quality}
        accountLabelsByEpisode={new Map([["ep-1", "示例券商 · 尾号9001"]])}
        onOpenDataManagement={onOpenDataManagement}
        onRetryDataQuality={onRetryDataQuality}
        onOpenDataCheck={onOpenDataCheck}
      />,
    );

    expect(screen.getByRole("region", { name: "数据质量明细" })).toBeInTheDocument();
    expect(screen.getByText("交易盈亏可信度")).toBeInTheDocument();
    expect(screen.getByText("账户 · 示例券商 · 尾号9001")).toBeInTheDocument();
    expect(screen.queryByText(/9002/)).not.toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveTextContent("沿用旧汇率");
    expect(screen.getByText("已核实 1 / 1 个外币回合；全部沿用上次汇率估算")).toBeInTheDocument();
    expect(screen.getByText("已核实 1 / 2 个已平仓回合；待核实 1 个")).toBeInTheDocument();
    expect(screen.getAllByText("本次更新失败，沿用 2026-09-18 汇率").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("行情源不支持").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("button", { name: "重试历史复盘 K 线" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重试人民币估算汇率" }));
    expect(onRetryDataQuality).toHaveBeenCalledWith("fx", []);

    await user.click(screen.getByRole("button", { name: "查看数据 US:AAPL · 示例券商 · 尾号9001" }));
    expect(onOpenDataCheck).toHaveBeenCalledWith("transaction", ["US:AAPL"], "ep-1");
  });

  it("uses the management action for supplement and unsupported-source cases", async () => {
    const user = userEvent.setup();
    const onOpenDataManagement = vi.fn();
    const quality = model();
    render(<QualityDetails model={{ ...quality, dimensions: quality.dimensions.map(dimension => dimension.id === "transaction"
      ? { ...dimension, action: "supplement", actionLabel: "补充数据" }
      : dimension) }} onOpenDataManagement={onOpenDataManagement} />);

    await user.click(screen.getByRole("button", { name: "补充交易数据" }));
    await user.click(screen.getByRole("button", { name: "查看数据源" }));
    expect(onOpenDataManagement).toHaveBeenCalledTimes(2);
    expect(onOpenDataManagement).toHaveBeenNthCalledWith(1, expect.objectContaining({ status: "needs-check" }));
  });

  it("keeps same-instrument actions scoped to their account", async () => {
    const user = userEvent.setup();
    const onOpenDataCheck = vi.fn();
    const quality = model();
    const transaction = quality.dimensions.find(dimension => dimension.id === "transaction")!;
    const secondIssue = {
      ...transaction.issues[0],
      id: "transaction:ep-2",
      episodeId: "ep-2",
      accountSuffix: "2002",
    };
    const scoped = {
      ...quality,
      dimensions: quality.dimensions.map(dimension => dimension.id === "transaction"
        ? { ...dimension, issues: [...dimension.issues, secondIssue] }
        : dimension),
    };

    render(
      <QualityDetails
        model={scoped}
        accountLabelsByEpisode={new Map([
          ["ep-1", "券商甲 · 尾号1001"],
          ["ep-2", "券商乙 · 尾号2002"],
        ])}
        onOpenDataCheck={onOpenDataCheck}
      />,
    );

    const first = screen.getByRole("button", { name: "查看数据 US:AAPL · 券商甲 · 尾号1001" });
    const second = screen.getByRole("button", { name: "查看数据 US:AAPL · 券商乙 · 尾号2002" });
    expect(first).toBeInTheDocument();
    expect(second).toBeInTheDocument();
    await user.click(second);
    expect(onOpenDataCheck).toHaveBeenCalledWith("transaction", ["US:AAPL"], "ep-2");
  });

  it("uses the scoped data check for instrument-specific supplement and source diagnostics", async () => {
    const user = userEvent.setup();
    const onOpenDataManagement = vi.fn();
    const onOpenDataCheck = vi.fn();
    const quality = model();
    const scoped = {
      ...quality,
      dimensions: quality.dimensions.map(dimension => dimension.id === "transaction"
        ? {
            ...dimension,
            action: "supplement" as const,
            actionLabel: "补充交易数据",
            issues: dimension.issues.map(issue => ({ ...issue, action: "supplement" as const })),
          }
        : dimension),
    };

    render(
      <QualityDetails
        model={scoped}
        onOpenDataManagement={onOpenDataManagement}
        onOpenDataCheck={onOpenDataCheck}
      />,
    );

    await user.click(screen.getByRole("button", { name: "补充交易数据 · US:AAPL · 账户尾号9002" }));
    expect(onOpenDataCheck).toHaveBeenCalledWith("transaction", ["US:AAPL"], "ep-1");

    await user.click(screen.getByRole("button", { name: "查看数据源" }));
    expect(onOpenDataCheck).toHaveBeenCalledWith("historical", ["HK:0700"], undefined);
    expect(onOpenDataManagement).not.toHaveBeenCalled();
  });

  it("disables an issue retry while its async callback is pending", async () => {
    const user = userEvent.setup();
    let resolveRetry!: () => void;
    const onRetryDataQuality = vi.fn(() => new Promise<void>(resolve => { resolveRetry = resolve; }));

    render(<QualityDetails model={model()} onRetryDataQuality={onRetryDataQuality} />);

    const retryButton = screen.getByRole("button", { name: "重试人民币估算汇率" });
    await user.click(retryButton);

    expect(onRetryDataQuality).toHaveBeenCalledWith("fx", []);
    expect(retryButton).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("重试进行中…");
    expect(retryButton).toHaveAccessibleName("重试人民币估算汇率（进行中）");
    expect(onRetryDataQuality).toHaveBeenCalledTimes(1);

    resolveRetry();
    await waitFor(() => expect(retryButton).not.toBeDisabled());
    expect(screen.queryByText("重试失败，请稍后再试")).not.toBeInTheDocument();
  });

  it("shows failure feedback when a dimension retry rejects", async () => {
    const user = userEvent.setup();
    const onRetryDataQuality = vi.fn().mockRejectedValue(new Error("source down"));
    const quality = model();
    const retryableDimensionModel: TradingRoomQualityModel = {
      ...quality,
      dimensions: quality.dimensions.map(dimension => dimension.id === "transaction"
        ? {
            ...dimension,
            action: "retry",
            actionLabel: "重试交易盈亏可信度",
            retryableInstrumentIds: ["US:AAPL"],
          }
        : dimension),
    };

    render(<QualityDetails model={retryableDimensionModel} onRetryDataQuality={onRetryDataQuality} />);

    const retryButton = screen.getByRole("button", { name: "重试交易盈亏可信度" });
    await user.click(retryButton);

    expect(onRetryDataQuality).toHaveBeenCalledWith("transaction", ["US:AAPL"]);
    expect(await screen.findByRole("alert")).toHaveTextContent("重试失败，请稍后再试");
    expect(retryButton).not.toBeDisabled();
  });
});

it("distinguishes an inapplicable check from successful coverage and preserves date-only precision", () => {
  const base = model();
  render(<QualityDetails model={{ ...base, dimensions: base.dimensions.map(d =>
    d.id === "holdings" ? { ...d, totalCount: 0, availableCount: 0, reason: "当前范围没有持仓" } : d) }} />);
  expect(screen.getByRole("table")).toHaveTextContent("不适用");
  expect(screen.getByRole("table")).toHaveTextContent("当前范围没有持仓");
  expect(screen.getByRole("table")).not.toHaveTextContent("0/0");
  expect(screen.getByRole("table")).not.toHaveTextContent("08:00");
});

it("keeps health details inline and separates excluded episodes from coverage", async () => {
  const user = userEvent.setup();
  const base = model();
  render(<QualityDetails model={{ ...base, unknownAssetCount: 2, unknownAssetEpisodeCount: 3 }} />);

  const table = screen.getByRole("table");
  expect(table.querySelectorAll("tbody > tr")).toHaveLength(5);
  expect(document.querySelectorAll("details[data-quality-detail]")).toHaveLength(5);
  expect(screen.getAllByText("未纳入统计").length).toBeGreaterThanOrEqual(1);

  const transactionDetails = document.querySelector<HTMLDetailsElement>("details[data-quality-detail='transaction']");
  expect(transactionDetails).not.toBeNull();
  await user.click(transactionDetails!.querySelector("summary")!);
  expect(transactionDetails).toHaveAttribute("open");
  expect(screen.getByRole("button", { name: "查看数据 US:AAPL · 账户尾号9002" })).toBeInTheDocument();
});

it("keeps the full issue range in a keyboard-focusable native scroller", async () => {
  const user = userEvent.setup();
  const base = model();
  const transaction = base.dimensions.find(dimension => dimension.id === "transaction")!;
  const issues = Array.from({ length: 25 }, (_, index) => ({
    ...transaction.issues[0],
    id: `transaction:ep-${index + 1}`,
    episodeId: `ep-${index + 1}`,
    label: `AAPL（AAPL）· ${index + 1}`,
    at: `2026-09-${String((index % 9) + 1).padStart(2, "0")}`,
  }));
  const scoped = {
    ...base,
    dimensions: base.dimensions.map(dimension => dimension.id === "transaction"
      ? { ...dimension, totalCount: 728, availableCount: 703, affectedCount: 25, issues }
      : dimension),
  };

  render(<QualityDetails model={scoped} accountLabelsByEpisode={new Map(issues.map(issue => [issue.episodeId!, `账户-${issue.episodeId}`]))} />);
  const summary = document.querySelector<HTMLDetailsElement>("details[data-quality-detail='transaction'] summary")!;
  summary.focus();
  await user.keyboard("{Enter}");

  const list = screen.getByRole("list", { name: "待处理明细，25 个回合" });
  expect(list.children).toHaveLength(25);
  expect(list.parentElement!.querySelector("[data-quality-range]")).toBeInTheDocument();
  expect(screen.getByText("AAPL（AAPL）· 25")).toBeInTheDocument();
  expect(screen.getAllByText("2026-09-07").length).toBeGreaterThanOrEqual(1);

  list.focus();
  expect(list).toHaveFocus();
});

it("keeps same-code accounts and dates distinct in the aligned action column", async () => {
  const user = userEvent.setup();
  const onOpenDataCheck = vi.fn();
  const base = model();
  const transaction = base.dimensions.find(dimension => dimension.id === "transaction")!;
  const first = { ...transaction.issues[0], id: "transaction:first", episodeId: "first", at: "2026-08-25" };
  const second = { ...transaction.issues[0], id: "transaction:second", episodeId: "second", at: "2026-08-29" };
  const scoped = {
    ...base,
    dimensions: base.dimensions.map(dimension => dimension.id === "transaction"
      ? { ...dimension, issues: [first, second] }
      : dimension),
  };

  render(<QualityDetails
    model={scoped}
    accountLabelsByEpisode={new Map([
      ["first", "招商证券 · 尾号1849"],
      ["second", "招商证券 · 尾号6476"],
    ])}
    onOpenDataCheck={onOpenDataCheck}
  />);
  await user.click(document.querySelector("details[data-quality-detail='transaction'] summary")!);

  expect(screen.getByText("账户 · 招商证券 · 尾号1849")).toBeInTheDocument();
  expect(screen.getByText("账户 · 招商证券 · 尾号6476")).toBeInTheDocument();
  expect(screen.getByText("2026-08-25")).toBeInTheDocument();
  expect(screen.getByText("2026-08-29")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "查看数据 US:AAPL · 招商证券 · 尾号6476" }));
  expect(onOpenDataCheck).toHaveBeenCalledWith("transaction", ["US:AAPL"], "second");
});

it("advances through variable-height rows without skipping the final item", async () => {
  const user = userEvent.setup();
  const base = model();
  const transaction = base.dimensions.find(dimension => dimension.id === "transaction")!;
  const issues = Array.from({ length: 25 }, (_, index) => ({
    ...transaction.issues[0],
    id: `transaction:page-${index + 1}`,
    episodeId: `page-${index + 1}`,
    label: `AAPL（AAPL）· ${index + 1}`,
    // One longer row proves navigation is based on rendered geometry, not a
    // fixed row count.
    reason: index === 7 ? "费用未知；需要保留较长的核实说明" : "费用未知",
  }));
  const scoped = {
    ...base,
    dimensions: base.dimensions.map(dimension => dimension.id === "transaction"
      ? { ...dimension, totalCount: 728, availableCount: 703, affectedCount: 25, issues }
      : dimension),
  };

  render(<QualityDetails model={scoped} />);
  await user.click(document.querySelector("details[data-quality-detail='transaction'] summary")!);
  const list = screen.getByRole("list", { name: "待处理明细，25 个回合" });
  let scrollTop = 0;
  Object.defineProperty(list, "clientHeight", { configurable: true, value: 160 });
  Object.defineProperty(list, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: value => { scrollTop = Number(value); },
  });
  list.getBoundingClientRect = () => ({ top: 100, bottom: 260, height: 160, left: 0, right: 800, width: 800, x: 0, y: 100, toJSON: () => ({}) });
  Array.from(list.children).forEach((row, index) => {
    row.getBoundingClientRect = () => {
      const top = 100 + index * 40 - scrollTop;
      return { top, bottom: top + 40, height: 40, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) };
    };
  });
  fireEvent.scroll(list);

  const next = screen.getByRole("button", { name: "下一组，交易盈亏可信度明细" });
  await waitFor(() => expect(next).not.toBeDisabled());
  for (let click = 0; click < 6; click += 1) await user.click(next);

  expect(screen.getByText("AAPL（AAPL）· 25")).toBeInTheDocument();
  expect(screen.getByText(/当前所见 25–25 \/ 25 个回合/)).toBeInTheDocument();
  expect(next).toBeDisabled();
  expect(screen.getByRole("button", { name: "上一组，交易盈亏可信度明细" })).toHaveFocus();
});
