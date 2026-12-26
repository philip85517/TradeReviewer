import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const chevrons = vi.hoisted(() => ({ renders: 0 }));
vi.mock("lucide-react", async (original) => {
  const actual = await original<typeof import("lucide-react")>();
  return { ...actual, ChevronRight: (props: React.ComponentProps<typeof actual.ChevronRight>) => {
    chevrons.renders++;
    return <actual.ChevronRight {...props} />;
  } };
});

import type { FxSnapshot } from "../../lib/fx/contracts";
import { summarizeLibraryPerformance } from "../../lib/reviews/library-performance";
import type { TradeLibraryEntry, TradeLibraryEpisode } from "../../lib/trades/library";
import type { ReviewQueueItem, ReviewQueueSort } from "../../lib/reviews/review-queue";
import type { Instrument } from "../../lib/trades/types";
import {
  buildTradeLibraryStockGroups,
  LibraryStockRounds,
  type TradeLibraryStockGroup,
} from "./library-stock-rounds";

afterEach(() => cleanup());

const instrument: Instrument = {
  id: "US:ABC",
  symbol: "ABC",
  name: "Alpha Beta",
  market: "US",
  currency: "USD",
};

function item(
  id: string,
  startedAt: string,
  options: {
    nature?: "live" | "simulation" | "unknown";
    runId?: string;
    accountId?: string;
    accountLabel?: string;
    completed?: boolean;
    currency?: string;
    netPnl?: string | null;
    grossExposure?: string;
    status?: "open" | "closed";
    unrealizedPnl?: string | null;
  } = {},
): TradeLibraryEpisode {
  const rowInstrument = { ...instrument, currency: options.currency ?? instrument.currency };
  const status = options.status ?? "closed";
  const netPnl = options.netPnl === undefined ? "1" : options.netPnl;
  const execution = {
    id: `${id}-fill`,
    source: { platform: options.nature === "simulation" ? "tradingview" : "futu", row: 1, tradingNature: options.nature ?? "live", simulationRunId: options.runId },
    accountId: options.accountId ?? "account-a",
    accountLabel: options.accountLabel ?? "共享账户",
    instrument: rowInstrument,
    side: "buy" as const,
    executedAt: startedAt,
    quantity: "1",
    price: "10",
    fee: "0",
  };
  return {
    episode: {
      id,
      instrument: rowInstrument,
      executions: [execution],
      accountId: execution.accountId,
      accountLabel: execution.accountLabel,
      startedAt,
      ...(status === "closed" ? { endedAt: `${startedAt.slice(0, 10)}T16:00:00Z` } : {}),
      status,
      direction: "long",
      tradeNature: options.nature ?? "live",
      ...(options.runId ? { simulationRunId: options.runId } : {}),
      openingQuantity: "1",
      remainingQuantity: status === "closed" ? "0" : "1",
    },
    metrics: {
      buyCount: 1,
      sellCount: 1,
      boughtQuantity: "1",
      soldQuantity: "1",
      grossExposure: options.grossExposure ?? "10",
      fees: "0",
      realizedPnl: netPnl ?? "0",
      unrealizedPnl: options.unrealizedPnl ?? null,
      netPnl: status === "closed" ? netPnl : null,
      returnPercent: status === "closed" && netPnl !== null ? "10" : "99",
      holdingMilliseconds: status === "closed" ? 3_600_000 : null,
    },
    review: options.completed ? { review: { completed: true } } as TradeLibraryEpisode["review"] : undefined,
    reviewStatus: options.completed ? "completed" : "pending",
    confirmedTagIds: [],
    tagDictionaryVersion: 1,
    rMultiple: null,
  } as TradeLibraryEpisode;
}

function entry(items: TradeLibraryEpisode[]): TradeLibraryEntry {
  const executions = items.flatMap((item) => item.episode.executions);
  const first = items[0];
  return {
    groupId: `${first?.episode.instrument.id ?? instrument.id}|live`,
    tradeNature: first?.episode.tradeNature ?? "live",
    instrument: first?.episode.instrument ?? instrument,
    executions,
    episodes: items,
    accountCount: new Set(executions.map((execution) => execution.accountId)).size,
    tradeCount: executions.length,
    episodeCount: items.length,
    firstTradeAt: items[0]?.episode.startedAt ?? "2026-01-01T00:00:00Z",
    lastTradeAt: items.at(-1)?.episode.endedAt ?? items.at(-1)?.episode.startedAt ?? "2026-01-01T00:00:00Z",
    status: "closed",
    netPnl: first?.metrics.netPnl ?? null,
    returnPercent: first?.metrics.returnPercent ?? null,
    reviewedEpisodeCount: items.filter((item) => item.reviewStatus === "completed").length,
    confirmedTagIds: [],
    cumulativeR: null,
  };
}

function sourceDateEpisode(): TradeLibraryEpisode {
  const base = item("source-date-episode", "2026-09-10T01:00:00.000Z");
  const usInstrument = {
    ...instrument,
    id: "US:NVDA",
    symbol: "NVDA",
    name: "英伟达",
    currency: "USD",
  };
  const opening = {
    ...base.episode.executions[0]!,
    id: "source-date-open",
    instrument: usInstrument,
    executedAt: "2026-09-10T01:00:00.000Z",
    source: { ...base.episode.executions[0]!.source, tradingDate: "2026-09-10" },
  };
  const closing = {
    ...opening,
    id: "source-date-close",
    side: "sell" as const,
    executedAt: "2026-09-18T01:00:00.000Z",
    source: { ...opening.source, tradingDate: "2026-09-18" },
  };
  return {
    ...base,
    episode: {
      ...base.episode,
      instrument: usInstrument,
      startedAt: opening.executedAt,
      endedAt: closing.executedAt,
      executions: [opening, closing],
    },
  };
}

function row(entryValue: TradeLibraryEntry, episode: TradeLibraryEpisode): ReviewQueueItem {
  return { entry: entryValue, item: episode };
}

function fxSnapshot(rates: Partial<FxSnapshot["rates"]> = {}): FxSnapshot {
  return {
    version: 1,
    baseCurrency: "CNY",
    rates: { CNY: 1, HKD: 0.9, USD: 7, ...rates },
    source: {
      id: "frankfurter-ecb",
      label: "fixture",
      url: "https://example.test/fx",
      attributionUrl: "https://example.test/fx/about",
    },
    rateDate: "2026-01-01",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    lastAttemptedAt: "2026-01-01T00:00:00.000Z",
    cacheStatus: "fresh",
  };
}

function performanceFor(rows: ReviewQueueItem[], snapshot?: FxSnapshot | null) {
  return summarizeLibraryPerformance(rows, snapshot ?? undefined);
}

function renderGroups(rows: ReviewQueueItem[], allRows = rows, stocks = [rows[0]!.entry]) {
  const onOpenRound = vi.fn();
  const groups = buildTradeLibraryStockGroups(rows, allRows, stocks);
  function Harness() {
    const [expandedStockIds, setExpandedStockIds] = useState<string[]>([]);
    return <LibraryStockRounds
      groups={groups}
      expandedStockIds={expandedStockIds}
      includeReviewedStockIds={[]}
      reviewStatus="all"
      marketDataStatuses={{}}
      onToggleExpanded={(id) => setExpandedStockIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id])}
      onToggleIncludeReviewed={vi.fn()}
      onOpenRound={onOpenRound}
      money={(value) => value ?? "待核对"}
      natureLabel={(nature) => nature === "simulation" ? "模拟盘" : nature === "live" ? "实盘" : "来源未知"}
      marketDataStatusLabel={() => "行情待补齐"}
      reviewTagLabel={(tag) => tag}
    />;
  }
  const rendered = render(<Harness />);
  return { onOpenRound, groups, container: rendered.container };
}

describe("LibraryStockRounds", () => {
  it("reuses unchanged stock presentation while updating one market label", () => {
    const first = item("a", "2026-01-01T10:00:00Z");
    const second = item("b", "2026-02-01T10:00:00Z");
    const a = entry([first]);
    const b = { ...entry([second]), instrument: { ...instrument, id: "US:DEF", symbol: "DEF", name: "Delta" } };
    const groups = [{ entry: a, rows: [row(a, first)], allRows: [row(a, first)] }, { entry: b, rows: [row(b, second)], allRows: [row(b, second)] }];
    const props = { groups, expandedStockIds: [], includeReviewedStockIds: [], reviewStatus: "all" as const, marketDataStatuses: {}, onToggleExpanded: vi.fn(), onToggleIncludeReviewed: vi.fn(), onOpenRound: vi.fn(), money: (v: string | null) => v ?? "—", natureLabel: () => "实盘", marketDataStatusLabel: () => "等待", reviewTagLabel: (v: string) => v };
    const labels = { "US:ABC": "旧行情", "US:DEF": "不变" };
    const view = render(<LibraryStockRounds {...props} marketDataLabels={labels} />);
    chevrons.renders = 0;
    view.rerender(<LibraryStockRounds {...props} marketDataLabels={labels} />);
    expect(chevrons.renders).toBe(0);
    view.rerender(<LibraryStockRounds {...props} groups={groups.map(g => ({ ...g, entry: { ...g.entry }, rows: [...g.rows], allRows: [...g.allRows] }))} marketDataLabels={labels} />);
    expect(chevrons.renders).toBe(0);
    view.rerender(<LibraryStockRounds {...props} marketDataLabels={{ ...labels, "US:ABC": "新行情" }} />);
    expect(chevrons.renders).toBe(1);
    expect(screen.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ })).toHaveTextContent("新行情");
    expect(screen.getByRole("button", { name: /^展开Delta交易回合（[^，]+，[^）]+）$/ })).toHaveTextContent("不变");
  });

  it("updates presentation and uses current callbacks and queue after equivalent rerenders", async () => {
    const pending = item("pending-new", "2026-01-01T10:00:00Z");
    const completed = item("completed-new", "2026-02-01T10:00:00Z", { completed: true });
    const stock = entry([pending, completed]);
    const oldRows = [row(stock, pending), row(stock, completed)];
    const oldOpen = vi.fn(), oldToggle = vi.fn(), oldInclude = vi.fn();
    const newOpen = vi.fn(), newToggle = vi.fn(), newInclude = vi.fn();
    const base = { expandedStockIds: [] as string[], includeReviewedStockIds: [] as string[], reviewStatus: "pending" as const, marketDataStatuses: {}, money: (v: string | null) => v ?? "—", natureLabel: () => "实盘", marketDataStatusLabel: () => "等待", reviewTagLabel: (v: string) => v };
    const oldGroup = { entry: stock, rows: [oldRows[0]!], allRows: oldRows };
    const view = render(<LibraryStockRounds {...base} groups={[oldGroup]} onToggleExpanded={oldToggle} onToggleIncludeReviewed={oldInclude} onOpenRound={oldOpen} />);
    const freshRows = [row(stock, { ...completed, episode: { ...completed.episode, accountLabel: "新账户" } }), row(stock, pending)];
    const freshGroup = { entry: stock, rows: [freshRows[1]!], allRows: freshRows };
    view.rerender(<LibraryStockRounds {...base} groups={[freshGroup]} onToggleExpanded={newToggle} onToggleIncludeReviewed={newInclude} onOpenRound={newOpen} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ }));
    expect(newToggle).toHaveBeenCalledWith(instrument.id);
    expect(oldToggle).not.toHaveBeenCalled();
    view.rerender(<LibraryStockRounds {...base} expandedStockIds={[instrument.id]} includeReviewedStockIds={[instrument.id]} groups={[freshGroup]} onToggleExpanded={newToggle} onToggleIncludeReviewed={newInclude} onOpenRound={newOpen} />);
    await user.click(screen.getByRole("button", { name: "收起已复盘回合" }));
    expect(newInclude).toHaveBeenCalledWith(instrument.id);
    expect(oldInclude).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /打开Alpha Beta第1次交易 新账户/ }));
    expect(newOpen).toHaveBeenCalledWith(freshRows[0], ["completed-new", "pending-new"]);
    expect(oldOpen).not.toHaveBeenCalled();

    const changed = { ...stock, instrument: { ...stock.instrument, name: "Updated" }, accountCount: 0, tradeCount: 0, cumulativeR: "0", confirmedTagIds: ["新标签"], episodes: [{ ...pending, valuationNote: "估值提示" }, completed] };
    view.rerender(<LibraryStockRounds {...base} groups={[{ ...freshGroup, entry: changed }]} marketDataLabels={{ [instrument.id]: "行情更新" }} performanceByInstrument={new Map([[instrument.id, performanceFor(freshRows, fxSnapshot())]])} onToggleExpanded={newToggle} onToggleIncludeReviewed={newInclude} onOpenRound={newOpen} />);
    const button = screen.getByRole("button", { name: /^展开Updated交易回合（[^，]+，[^）]+）$/ });
    expect(button).toHaveTextContent("0 个账户 · 0 笔成交");
    expect(button).toHaveTextContent("累计 0R · 新标签");
    expect(button).toHaveTextContent("行情更新");
    expect(button).toHaveTextContent("估值提示");
    view.rerender(<LibraryStockRounds {...base} groups={[{ ...freshGroup, entry: { ...changed, cumulativeR: null, episodes: [pending, completed] } }]} onToggleExpanded={newToggle} onToggleIncludeReviewed={newInclude} onOpenRound={newOpen} />);
    expect(button).toHaveTextContent("累计 R —");
    expect(button).not.toHaveTextContent("估值提示");
  });

  it("updates source-date windows, review progress and multiple-run cues on the same stock", () => {
    const dated = (completed: boolean, start: string, end: string) => {
      const original = item("dated", "2026-01-01T10:00:00Z", { completed });
      const first = { ...original.episode.executions[0]!, source: { ...original.episode.executions[0]!.source, tradingDate: start } };
      const last = { ...first, id: "dated-last", executedAt: "2026-01-03T10:00:00Z", source: { ...first.source, tradingDate: end } };
      return { ...original, episode: { ...original.episode, executions: [first, last] } };
    };
    const pending = dated(false, "2026-01-01", "2026-01-03");
    const props = { expandedStockIds: [], includeReviewedStockIds: [], reviewStatus: "all" as const, marketDataStatuses: {}, onToggleExpanded: vi.fn(), onToggleIncludeReviewed: vi.fn(), onOpenRound: vi.fn(), money: (v: string | null) => v ?? "—", natureLabel: (v: string | undefined) => v === "simulation" ? "模拟盘" : "实盘", marketDataStatusLabel: () => "等待", reviewTagLabel: (v: string) => v };
    const group = (items: TradeLibraryEpisode[]) => { const stock = entry(items); const rows = items.map(value => row(stock, value)); return { entry: stock, rows, allRows: rows }; };
    const view = render(<LibraryStockRounds {...props} groups={[group([pending])]} />);
    const button = screen.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ });
    expect(button).toHaveTextContent("2026/1/1—2026/1/3");
    expect(button).toHaveTextContent("复盘进度 0/1");
    const completed = dated(true, "2026-02-04", "2026-02-08");
    view.rerender(<LibraryStockRounds {...props} groups={[group([completed])]} />);
    expect(button).toHaveTextContent("2026/2/4—2026/2/8");
    expect(button).toHaveTextContent("复盘进度 1/1");
    const runA = item("run-update-a", "2026-03-01T10:00:00Z", { nature: "simulation", runId: "run-a" });
    const runB = item("run-update-b", "2026-03-02T10:00:00Z", { nature: "simulation", runId: "run-b" });
    view.rerender(<LibraryStockRounds {...props} groups={[group([runA, runB])]} />);
    expect(button).toHaveTextContent("模拟盘");
    expect(button).not.toHaveTextContent("模拟运行 · 展开查看");
    view.rerender(<LibraryStockRounds {...props} groups={[group([completed])]} />);
    expect(button).toHaveTextContent("实盘");
    expect(button).not.toHaveTextContent("2 个模拟运行");
  });

  it("refreshes closed performance, currency and open amounts on the same stock", () => {
    const snapshot = fxSnapshot({ HKD: 1 });
    const props = { expandedStockIds: [], includeReviewedStockIds: [], reviewStatus: "all" as const, marketDataStatuses: {}, onToggleExpanded: vi.fn(), onToggleIncludeReviewed: vi.fn(), onOpenRound: vi.fn(), money: (v: string | null, currency: string) => v === null ? "不可用" : `${currency} ${v}`, natureLabel: () => "实盘", marketDataStatusLabel: () => "等待", reviewTagLabel: (v: string) => v };
    const make = (netPnl: string | null, includeOpen: boolean, currency: "CNY" | "original" | "HKD") => {
      const closed = item("closed-update", "2026-04-01T10:00:00Z", { netPnl, grossExposure: "1000" });
      const items = includeOpen ? [closed, item("open-update", "2026-04-02T10:00:00Z", { status: "open", unrealizedPnl: "12" })] : [closed];
      const stock = entry(items); const rows = items.map(value => row(stock, value));
      const summary = summarizeLibraryPerformance(rows, snapshot, currency === "HKD" ? "HKD" : "CNY");
      return <LibraryStockRounds {...props} groups={[{ entry: stock, rows, allRows: rows }]} reportCurrency={currency} fxSnapshot={snapshot} performanceByInstrument={new Map([[instrument.id, summary]])} />;
    };
    const view = render(make("-100", true, "CNY"));
    const button = screen.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ });
    const pnl = () => button.querySelector(".library-stock-pnl strong")!;
    expect(pnl()).toHaveTextContent("CNY -700");
    expect(pnl()).toHaveClass("negative");
    expect(button).toHaveTextContent("净盈亏样本 1 · 收益率样本 1");
    expect(button).toHaveTextContent("持仓中 1 个回合 · USD浮盈亏 USD 12");
    view.rerender(make("-100", true, "original"));
    expect(pnl()).toHaveTextContent("USD -100");
    expect(button).toHaveTextContent("USD原币已平仓净盈亏");
    expect(button).toHaveTextContent("加权收益率（按开仓金额）：-10.00% · USD");
    view.rerender(make("-100", true, "HKD"));
    expect(pnl()).toHaveTextContent("HKD -700");
    expect(button).toHaveTextContent("HKD已平仓净盈亏");
    expect(button).toHaveTextContent("原币金额：USD USD -100");
    view.rerender(make("0.0047", false, "original"));
    expect(pnl()).toHaveClass("library-money-zero");
    view.rerender(make("0.0047", false, "HKD"));
    expect(pnl()).toHaveClass("positive");
    view.rerender(make("-0.005", false, "original"));
    expect(pnl()).toHaveClass("negative");
    view.rerender(make("0", false, "HKD"));
    expect(pnl()).toHaveTextContent("HKD 0");
    expect(pnl()).toHaveClass("library-money-zero");
    expect(button).not.toHaveTextContent("持仓中 1 个回合");
    expect(button).toHaveTextContent("净盈亏样本 1 · 收益率样本 1");
    view.rerender(make(null, false, "HKD"));
    expect(pnl()).toHaveTextContent("已平仓净盈亏暂不可用");
    expect(pnl()).not.toHaveAttribute("class");
    expect(button).toHaveTextContent("净盈亏样本 0 · 收益率样本 0");
  });

  it("keeps long negative holding values and market identity intact", () => {
    // 750 × (3.217 − 27.778) = −18,420.75 before fees.
    const base = item("cn-holding", "2026-06-01T06:00:00Z", {
      status: "open",
      netPnl: null,
      unrealizedPnl: "-18420.75",
      grossExposure: "20833.50",
      currency: "CNY",
    });
    const cnInstrument: Instrument = {
      ...base.episode.instrument,
      id: "CN-SH:990141",
      market: "CN-SH",
      symbol: "990141",
      name: "星河ETF",
      currency: "CNY",
    };
    const episode = {
      ...base,
      metrics: { ...base.metrics, boughtQuantity: "750", soldQuantity: "0", fees: "0" },
      episode: {
        ...base.episode,
        instrument: cnInstrument,
        openingQuantity: "750",
        remainingQuantity: "750",
        executions: base.episode.executions.map(execution => ({ ...execution, instrument: cnInstrument, quantity: "750", price: "27.778", fee: "0" })),
      },
    };
    const stock = { ...entry([episode]), instrument: cnInstrument, status: "open" as const };
    const rows = [row(stock, episode)];
    render(
      <LibraryStockRounds
        groups={[{ entry: stock, rows, allRows: rows }]}
        performanceByInstrument={new Map([[stock.instrument.id, summarizeLibraryPerformance(rows)]])}
        expandedStockIds={[]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={value => value === "-18420.75" ? "-¥18,420.75" : value ?? "待核对"}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={tag => tag}
      />,
    );

    const button = screen.getByRole("button", { name: /^展开星河ETF交易回合（[^，]+，[^）]+）$/ });
    expect(button).toHaveAccessibleName("展开星河ETF交易回合（沪市，990141）");
    expect(within(button).getByText("CN-SH", { exact: true })).toBeInTheDocument();
    expect(within(button).getByText("-¥18,420.75", { exact: true })).toBeInTheDocument();
    expect(button).toHaveTextContent("持仓中 1 个回合 · CNY浮盈亏 -¥18,420.75");
  });

  it("keeps market and code in the expanded and collapsed stock control name", async () => {
    const base = item("star-toggle", "2026-06-01T06:00:00Z");
    const goldInstrument: Instrument = {
      ...base.episode.instrument,
      id: "CN-SH:990141",
      market: "CN-SH",
      symbol: "990141",
      name: "星河ETF",
      currency: "CNY",
    };
    const episode = {
      ...base,
      episode: {
        ...base.episode,
        instrument: goldInstrument,
        executions: base.episode.executions.map(execution => ({ ...execution, instrument: goldInstrument })),
      },
    };
    const stock = { ...entry([episode]), instrument: goldInstrument };
    const { container } = renderGroups([row(stock, episode)]);
    const user = userEvent.setup();
    const collapsed = within(container).getByRole("button", { name: "展开星河ETF交易回合（沪市，990141）" });
    await user.click(collapsed);
    expect(within(container).getByRole("button", { name: "收起星河ETF交易回合（沪市，990141）" })).toBeInTheDocument();
  });

  it("gives the desktop stock toggle an explicit state cue without changing its accessible name", async () => {
    const episode = item("stock-toggle-cue", "2026-06-01T06:00:00Z");
    const stock = entry([episode]);
    const { container } = renderGroups([row(stock, episode)]);
    const user = userEvent.setup();
    const collapsed = within(container).getByRole("button", { name: "展开Alpha Beta交易回合（美股，ABC）" });

    expect(within(collapsed).getByText("展开", { exact: true })).toBeInTheDocument();
    expect(collapsed).toHaveAccessibleName("展开Alpha Beta交易回合（美股，ABC）");
    await user.click(collapsed);

    const expanded = within(container).getByRole("button", { name: "收起Alpha Beta交易回合（美股，ABC）" });
    expect(within(expanded).getByText("收起", { exact: true })).toBeInTheDocument();
    expect(expanded).toHaveAccessibleName("收起Alpha Beta交易回合（美股，ABC）");
  });

  it("uses source trading dates for stock and round date windows", async () => {
    const sourceEpisode = sourceDateEpisode();
    const stock = entry([sourceEpisode]);
    const rows = [row(stock, sourceEpisode)];
    const { container } = renderGroups(rows);

    const stockRow = within(container).getByRole("button", { name: /^展开英伟达交易回合（[^，]+，[^）]+）$/ });
    expect(stockRow).toHaveTextContent("2026/9/10—2026/9/18");
    await userEvent.setup().click(stockRow);
    expect(within(container).getByRole("button", { name: /打开英伟达第1次交易/ })).toHaveTextContent("2026/9/10—2026/9/18");
  });

  it("groups simulation rounds by run and opens the exact child episode", async () => {
    const live = item("live-episode", "2026-01-01T10:00:00Z");
    const runA = item("run-a-episode", "2026-02-01T10:00:00Z", { nature: "simulation", runId: "tradingview:alpha" });
    const runB = item("run-b-episode", "2026-03-01T10:00:00Z", { nature: "simulation", runId: "tradingview:beta" });
    const liveScope = entry([live]);
    const runAScope = { ...entry([runA]), tradeNature: "simulation" as const, simulationRunId: "tradingview:alpha" };
    const runBScope = { ...entry([runB]), tradeNature: "simulation" as const, simulationRunId: "tradingview:beta" };
    const rows = [row(liveScope, live), row(runAScope, runA), row(runBScope, runB)];
    const { onOpenRound } = renderGroups(rows);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ }));
    expect(screen.getAllByRole("heading", { name: "模拟回合" })).toHaveLength(2);
    expect(screen.getAllByText("进入复盘 →")).toHaveLength(3);
    await user.click(screen.getAllByRole("button", { name: "打开Alpha Beta第1次交易 共享账户" })[1]);
    expect(onOpenRound).toHaveBeenCalledWith(rows[1], ["live-episode", "run-a-episode", "run-b-episode"]);
  });

  it("relaxes review status for one stock and labels the local scope", async () => {
    const pending = item("pending-episode", "2026-01-01T10:00:00Z");
    const completed = item("completed-episode", "2026-02-01T10:00:00Z", { completed: true });
    const stock = entry([pending, completed]);
    const rows = [row(stock, pending)];
    const allRows = [row(stock, pending), row(stock, completed)];
    const onToggleIncludeReviewed = vi.fn();
    const groups = buildTradeLibraryStockGroups(rows, allRows, [stock]);
    const user = userEvent.setup();
    render(
      <LibraryStockRounds
        groups={groups}
        expandedStockIds={[instrument.id]}
        includeReviewedStockIds={[instrument.id]}
        reviewStatus="pending"
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={onToggleIncludeReviewed}
        onOpenRound={vi.fn()}
        money={(value) => value ?? "待核对"}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.getByText("仅此标的范围；全局统计与开始复盘不变。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "收起已复盘回合" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /打开Alpha Beta第2次交易/ })).toBeInTheDocument();
    expect(screen.getByText("局部额外显示 · 不计入当前统计")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "收起已复盘回合" }));
    expect(onToggleIncludeReviewed).toHaveBeenCalledWith(instrument.id);
  });

  it("keeps child ordinals from the source entry when the visible rows are filtered", async () => {
    const newest = item("newest-episode", "2026-03-01T10:00:00Z");
    const middle = item("middle-episode", "2026-02-01T10:00:00Z");
    const oldest = item("oldest-episode", "2026-01-01T10:00:00Z");
    const sourceEntry = entry([newest, middle, oldest]);
    const filteredAggregate = entry([newest, oldest]);
    const rows = [row(sourceEntry, newest), row(sourceEntry, oldest)];
    const { container } = renderGroups(rows, rows, [filteredAggregate]);
    const user = userEvent.setup();

    const view = within(container);
    await user.click(view.getByRole("button", { name: /^展开Alpha Beta交易回合（[^，]+，[^）]+）$/ }));
    expect(view.getByRole("button", { name: /打开Alpha Beta第3次交易/ })).toBeInTheDocument();
    expect(view.getByRole("button", { name: /打开Alpha Beta第1次交易/ })).toBeInTheDocument();
  });

  it("uses the new performance model without falling back to legacy stock totals", () => {
    const usdEpisode = item("usd-episode", "2026-04-01T10:00:00Z", {
      currency: "USD",
      netPnl: "-100",
      grossExposure: "1000",
    });
    const stock = {
      ...entry([usdEpisode]),
      netPnl: "999",
      returnPercent: "99",
    };
    const rows = [row(stock, usdEpisode)];
    const performance = performanceFor(rows);

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
        expandedStockIds={[]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        performanceByInstrument={new Map([[instrument.id, performance]])}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => value === null ? "不可用" : `${currency} ${value}`}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.getByText("USD -100")).toBeInTheDocument();
    expect(screen.getByText(/人民币暂无法折算/)).toBeInTheDocument();
    expect(screen.queryByText("USD 999")).not.toBeInTheDocument();
    expect(screen.queryByText("99.00%")).not.toBeInTheDocument();
  });

  it("keeps original-currency amounts visible after CNY conversion", () => {
    const usdEpisode = item("converted-usd", "2026-04-01T10:00:00Z", {
      currency: "USD",
      netPnl: "100",
      grossExposure: "1000",
    });
    const stock = entry([usdEpisode]);
    const rows = [row(stock, usdEpisode)];
    const snapshot = fxSnapshot();

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
        expandedStockIds={[]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        fxSnapshot={snapshot}
        performanceByInstrument={new Map([[instrument.id, performanceFor(rows, snapshot)]])}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => value === null ? "不可用" : `${currency} ${value}`}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.getByText("CNY 700")).toBeInTheDocument();
    expect(screen.getByText(/原币金额：/)).toHaveTextContent(/原币金额：.*USD/);
    expect(screen.getByText(/加权收益率（按开仓金额）：10\.00% · CNY/)).toBeInTheDocument();
  });

  it("labels the canonical TradingView account without inventing a source run", () => {
    const canonical = item("canonical", "2026-02-01T10:00:00Z", {
      nature: "simulation", accountId: "tradingview:simulation:default",
      accountLabel: "TradingView · 模拟盘", netPnl: "-7900.6",
    });
    canonical.episode.executions[0].source = {
      ...canonical.episode.executions[0].source,
      tradeNature: "simulation", tradingNature: "simulated", simulationRunId: "source-a",
    };
    const stock = { ...entry([canonical]), tradeNature: "simulation" as const };
    const rows = [row(stock, canonical)];
    render(<LibraryStockRounds
      groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
      expandedStockIds={[instrument.id]} includeReviewedStockIds={[]} reviewStatus="all"
      marketDataStatuses={{}} onToggleExpanded={vi.fn()} onToggleIncludeReviewed={vi.fn()}
      onOpenRound={vi.fn()} money={(value, currency) => `${currency} ${value}`}
      natureLabel={() => "模拟盘"} marketDataStatusLabel={() => "行情待补齐"} reviewTagLabel={tag => tag}
    />);
    expect(screen.getByRole("heading", { name: "TradingView · 模拟盘" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /模拟运行/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/UABD/)).not.toBeInTheDocument();
  });

  it("keeps canonical account rounds together even when episode run fields differ", () => {
    const canonicalEpisode = (id: string, startedAt: string, sourceRunId: string) => {
      const value = item(id, startedAt, { nature: "simulation" });
      const accountId = "tradingview:simulation:default";
      return {
        ...value,
        episode: {
          ...value.episode,
          accountId,
          accountLabel: "TradingView · 模拟盘",
          simulationRunId: sourceRunId,
          executions: value.episode.executions.map(execution => ({
            ...execution,
            accountId,
            accountLabel: "TradingView · 模拟盘",
            source: {
              ...execution.source,
              tradingNature: "simulated" as const,
              simulationRunId: sourceRunId,
            },
          })),
        },
      };
    };
    const first = canonicalEpisode("canonical-source-a", "2026-02-01T10:00:00Z", "source-a");
    const second = canonicalEpisode("canonical-source-b", "2026-03-01T10:00:00Z", "source-b");
    const stock = { ...entry([first, second]), tradeNature: "simulation" as const };
    const rows = [row(stock, first), row(stock, second)];

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
        expandedStockIds={[instrument.id]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => `${currency} ${value}`}
        natureLabel={() => "模拟盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={tag => tag}
      />,
    );

    expect(screen.getAllByRole("heading", { name: "TradingView · 模拟盘" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /打开Alpha Beta第/ })).toHaveLength(2);
  });

  it("separates a real unknown run, unknown source, and simulation row with no run", () => {
    const missing = item("missing-run", "2026-02-01T10:00:00Z", { nature: "simulation" });
    const realUnknown = item("real-unknown-run", "2026-03-01T10:00:00Z", { nature: "simulation", runId: "unknown" });
    const unknownSource = item("unknown-source", "2026-04-01T10:00:00Z", { nature: "unknown" });
    const missingEntry = { ...entry([missing]), tradeNature: "simulation" as const };
    const realUnknownEntry = { ...entry([realUnknown]), tradeNature: "simulation" as const, simulationRunId: "unknown" };
    const unknownEntry = { ...entry([unknownSource]), tradeNature: "unknown" as const };
    const rows = [row(missingEntry, missing), row(realUnknownEntry, realUnknown), row(unknownEntry, unknownSource)];
    const stock = { ...entry([missing, realUnknown, unknownSource]), tradeNature: "unknown" as const };

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
        expandedStockIds={[instrument.id]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => `${currency} ${value}`}
        natureLabel={() => "模拟盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={tag => tag}
      />,
    );

    expect(screen.getAllByRole("heading", { name: "来源未知回合" })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "模拟回合（来源待识别）" })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "模拟回合" })).toHaveLength(1);
  });

  it("shows separate per-run amounts and the multi-run expansion cue", async () => {
    const runAEpisode = item("run-a-episode", "2026-02-01T10:00:00Z", {
      nature: "simulation",
      runId: "run-a",
      currency: "CNY",
      netPnl: "10",
    });
    const runBEpisode = item("run-b-episode", "2026-03-01T10:00:00Z", {
      nature: "simulation",
      runId: "run-b",
      currency: "CNY",
      netPnl: "20",
    });
    const runAEntry = { ...entry([runAEpisode]), tradeNature: "simulation" as const, simulationRunId: "run-a" };
    const runBEntry = { ...entry([runBEpisode]), tradeNature: "simulation" as const, simulationRunId: "run-b" };
    const rows = [row(runAEntry, runAEpisode), row(runBEntry, runBEpisode)];
    const stock = entry([runAEpisode, runBEpisode]);
    const groups = buildTradeLibraryStockGroups(rows, rows, [{ ...stock, instrument: runAEpisode.episode.instrument }]);
    const user = userEvent.setup();

    render(
      <LibraryStockRounds
        groups={groups}
        expandedStockIds={[instrument.id]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        fxSnapshot={fxSnapshot()}
        performanceByInstrument={new Map([[instrument.id, performanceFor(rows, fxSnapshot())]])}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => value === null ? "不可用" : `${currency} ${value}`}
        natureLabel={() => "模拟盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.queryByText("2 个模拟运行 · 展开查看")).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "模拟回合" })).toHaveLength(2);
    expect(screen.getByText(/CNY 10/)).toBeInTheDocument();
    expect(screen.getByText(/CNY 20/)).toBeInTheDocument();
    expect(screen.queryByText(/CNY 30/)).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: /打开Alpha Beta第1次交易/ })[0]!);
  });

  it("keeps open children separate and does not label unrealized PnL as final return", () => {
    const openEpisode = item("open-episode", "2026-04-01T10:00:00Z", {
      currency: "USD",
      status: "open",
      unrealizedPnl: "12",
    });
    const stock = entry([openEpisode]);
    const rows = [row(stock, openEpisode)];
    const performance = performanceFor(rows, fxSnapshot());

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups(rows, rows, [stock])}
        expandedStockIds={[instrument.id]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        fxSnapshot={fxSnapshot()}
        performanceByInstrument={new Map([[instrument.id, performance]])}
        performanceByEpisode={new Map([[openEpisode.episode.id, performance]])}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value, currency) => value === null ? "不可用" : `${currency} ${value}`}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.getByText(/持仓中 1 个回合/)).toBeInTheDocument();
    expect(screen.getAllByText(/浮盈亏/).length).toBeGreaterThan(0);
    expect(screen.queryByText("99.00%")).not.toBeInTheDocument();
  });

  it("labels an open round with unknown direction as pending across stock, round and ledger views", async () => {
    const pending = item("pending-position", "2026-04-01T10:00:00Z", { status: "open" });
    pending.episode.directionKnown = false;
    const stock = { ...entry([pending]), status: "open" as const };
    const user = userEvent.setup();
    renderGroups([row(stock, pending)]);
    const toggle = screen.getByRole("button", { name: /展开Alpha Beta交易回合/ });
    expect(toggle).toHaveTextContent("持仓待核对");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: /打开Alpha Beta第1次交易/ })).toHaveTextContent("—持仓待核对");

    await user.click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    expect(within(screen.getByRole("table")).getByText("持仓待核对")).toBeInTheDocument();
  });

  it("exposes stock sort toggles and disables performance sorts with the gating reason", async () => {
    const live = item("sort-episode", "2026-04-01T10:00:00Z");
    const stock = entry([live]);
    const onSort = vi.fn<(sort: ReviewQueueSort) => void>();
    const user = userEvent.setup();

    render(
      <LibraryStockRounds
        groups={buildTradeLibraryStockGroups([row(stock, live)], [row(stock, live)], [stock])}
        expandedStockIds={[]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        sort="newest"
        onSort={onSort}
        performanceSortAvailability={{ allowed: false, reason: "请先选择模拟运行" }}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value) => value ?? "不可用"}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    const sortGroup = screen.getByRole("group", { name: "股票列表排序" });
    const newestButton = within(sortGroup).getByRole("button", { name: /最近成交.*降序/ });
    expect(newestButton).toHaveAttribute("aria-pressed", "true");
    expect(within(sortGroup).getByRole("button", { name: /净盈亏/ })).toBeDisabled();
    expect(screen.getByText(/绩效排序不可用：请先选择模拟运行/)).toBeInTheDocument();

    await user.click(newestButton);
    expect(onSort).toHaveBeenCalledWith("oldest");
  });

  it("renders one hundred stocks per page and clamps an out-of-range page", () => {
    const groups: TradeLibraryStockGroup[] = Array.from({ length: 101 }, (_, index) => {
      const episode = item(`page-${index}`, `2026-01-${String((index % 28) + 1).padStart(2, "0")}T10:00:00Z`);
      const stock = entry([episode]);
      const stockInstrument = {
        ...stock.instrument,
        id: `US:ABC-${index}`,
        symbol: `ABC-${index}`,
        name: `Alpha Beta ${index}`,
      };
      const stockEntry = { ...stock, instrument: stockInstrument };
      const stockRow = row(stockEntry, episode);
      return { entry: stockEntry, rows: [stockRow], allRows: [stockRow] };
    });
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <LibraryStockRounds
        groups={groups}
        expandedStockIds={[]}
        includeReviewedStockIds={[]}
        reviewStatus="all"
        page={99}
        onPageChange={onPageChange}
        marketDataStatuses={{}}
        onToggleExpanded={vi.fn()}
        onToggleIncludeReviewed={vi.fn()}
        onOpenRound={vi.fn()}
        money={(value) => value ?? "不可用"}
        natureLabel={() => "实盘"}
        marketDataStatusLabel={() => "行情待补齐"}
        reviewTagLabel={(tag) => tag}
      />,
    );

    expect(screen.getByText("显示 101-101/101")).toBeInTheDocument();
    expect(screen.queryByText("Alpha Beta 0")).not.toBeInTheDocument();
    expect(screen.getByText("Alpha Beta 100")).toBeInTheDocument();
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(screen.getByRole("button", { name: "上一页" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  });
});


describe("localized metadata failure notice", () => {

  it("presents localized overlay without rewriting the original code name and falls back safely", () => {
    const episode = item("metadata-overlay-episode", "2026-01-01T10:00:00Z");
    const original: Instrument = { ...instrument, id: "HK:2148", market: "HK", symbol: "2148", name: "02148", currency: "HKD" };
    const stock = { ...entry([episode]), instrument: original };
    const factsBefore = JSON.stringify(stock.executions);
    const notice = "证券名称暂未解析，当前显示代码。";
    const makeView = (localizedName?: Instrument["localizedName"], expanded = false) => <LibraryStockRounds
      groups={[{ entry: { ...stock, instrument: { ...original, ...(localizedName ? { localizedName } : {}) } }, rows: [], allRows: [] }]}
      expandedStockIds={expanded ? [original.id] : []} includeReviewedStockIds={[]} reviewStatus="all" marketDataStatuses={{}}
      localizedMetadataFailures={new Set(["HK:2148"])}
      onToggleExpanded={vi.fn()} onToggleIncludeReviewed={vi.fn()} onOpenRound={vi.fn()}
      money={value => value ?? "—"} natureLabel={() => "实盘"}
      marketDataStatusLabel={() => "行情部分可用"} reviewTagLabel={tag => tag}
    />;
    const view = render(makeView());
    expect(screen.getByRole("button", { name: /^展开02148交易回合（[^，]+，[^）]+）$/ })).toHaveAttribute("data-library-focus", "stock:HK:2148");
    expect(screen.getByText(notice)).toBeVisible();
    const localizedName: NonNullable<Instrument["localizedName"]> = {
      name: "测试证券（受控响应）", locale: "zh-CN", source: "hkex", resolvedAt: "2026-12-03T13:00:00.000Z",
    };
    view.rerender(makeView(localizedName, true));
    let row = screen.getByRole("button", { name: /^收起测试证券（受控响应）交易回合（[^，]+，[^）]+）$/ });
    expect(within(row).getByText("测试证券（受控响应）", { exact: true })).toBeVisible();
    expect(within(row).getByText("2148", { exact: true })).toBeVisible();
    expect(row).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    const assertExpandedName = (name: string) => {
      const panel = screen.getByRole("region", { name: `${name}交易回合` });
      expect(panel).toHaveAttribute("id", "stock-rounds-HK-2148");
      expect(within(panel).getByText(`${name} · 交易回合`, { exact: true }).tagName).toBe("STRONG");
      expect(panel.querySelector("header strong")?.textContent).toBe(`${name} · 交易回合`);
    };
    assertExpandedName(localizedName.name);
    const longName = "测试证券中文名称较长时仍保留市场代码与原始身份（受控响应）";
    view.rerender(makeView({ ...localizedName, name: longName }, true));
    row = screen.getByRole("button", { name: new RegExp(`^收起${longName}交易回合（[^，]+，[^）]+）$`) });
    expect(within(row).getByText(longName, { exact: true })).toBeVisible();
    expect(row).toHaveAttribute("data-library-focus", "stock:HK:2148");
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    assertExpandedName(longName);
    view.rerender(makeView({ ...localizedName, name: "Untranslated Fixture" }, true));
    row = screen.getByRole("button", { name: /^收起02148交易回合（[^，]+，[^）]+）$/ });
    expect(within(row).getByText("02148", { exact: true })).toBeVisible();
    expect(screen.queryByText("Untranslated Fixture")).not.toBeInTheDocument();
    expect(screen.getByText(notice)).toBeVisible();
    expect(row).toHaveAttribute("aria-describedby", screen.getByText(notice).id);
    assertExpandedName("02148");
    expect(stock.instrument).toEqual(original);
    expect(original).toEqual({ id: "HK:2148", market: "HK", symbol: "2148", name: "02148", currency: "HKD" });
    expect(JSON.stringify(stock.executions)).toBe(factsBefore);
  });
  it.each([
    ["02148", "证券名称暂未解析，当前显示代码。"],
    ["Example Company", "中文名称暂未解析，当前显示原始名称。"],
  ])("shows a scoped, noninteractive fallback for %s and hides stale feedback after resolution", (name, notice) => {
    const episode = item("metadata-episode", "2026-01-01T10:00:00Z");
    const stock = { ...entry([episode]), instrument: { ...instrument, id: "HK:2148", market: "HK" as const, symbol: "2148", name } };
    const makeView = (nameValue: string, failures: ReadonlySet<string>) => <LibraryStockRounds
      groups={[{ entry: { ...stock, instrument: { ...stock.instrument, name: nameValue } }, rows: [], allRows: [] }]}
      expandedStockIds={[]} includeReviewedStockIds={[]} reviewStatus="all" marketDataStatuses={{}}
      localizedMetadataFailures={failures}
      onToggleExpanded={vi.fn()} onToggleIncludeReviewed={vi.fn()} onOpenRound={vi.fn()}
      money={value => value ?? "—"} natureLabel={() => "实盘"}
      marketDataStatusLabel={() => "行情部分可用"} reviewTagLabel={tag => tag}
    />;
    const view = render(makeView(name, new Set(["HK:2148"])));
    const rowButton = screen.getByRole("button", { name: new RegExp(`^展开${name}交易回合（[^，]+，[^）]+）$`) });
    const status = screen.getByText(notice);
    expect(status).toHaveAttribute("role", "status");
    expect(rowButton).toHaveAttribute("aria-describedby", status.id);
    expect(rowButton.contains(status)).toBe(false);
    expect(screen.queryByText(/API|provider|hkex|502/)).not.toBeInTheDocument();
    expect(screen.getByText("行情部分可用")).toBeVisible();
    view.rerender(makeView("已解析证券", new Set(["HK:2148"])));
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    view.rerender(makeView(name, new Set()));
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`^展开${name}交易回合（[^，]+，[^）]+）$`) })).not.toHaveAttribute("aria-describedby");
  });
});
