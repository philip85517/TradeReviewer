import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { TradeEpisode } from "../../lib/trades/types";
import { buildReviewQueue, type ReviewQueueSort } from "../../lib/reviews/review-queue";
import { summarizeLibraryPerformance } from "../../lib/reviews/library-performance";
import { LibraryPerformanceSummaryView } from "./library-performance-summary";
import { ReviewQueue } from "./review-queue";

afterEach(cleanup);

const instrument = {
  id: "HK:700",
  symbol: "700",
  name: "腾讯控股",
  market: "HK",
  currency: "HKD",
};

function entry(warnings: TradeEpisode["warnings"]): TradeLibraryEntry {
  const episode: TradeEpisode = {
    id: "episode-coverage-gap",
    accountId: "account-1",
    accountLabel: "港股账户",
    instrument,
    direction: "long",
    status: "closed",
    startedAt: "2025-01-06T02:30:00.000Z",
    endedAt: "2025-01-08T02:30:00.000Z",
    openingQuantity: "100",
    remainingQuantity: "0",
    executions: [
      {
        id: "buy-1",
        accountId: "account-1",
        accountLabel: "港股账户",
        instrument,
        side: "buy",
        executedAt: "2025-01-06T02:30:00.000Z",
        quantity: "100",
        price: "10",
        fee: "1",
        source: { platform: "futu", row: 1 },
      },
      {
        id: "sell-1",
        accountId: "account-1",
        accountLabel: "港股账户",
        instrument,
        side: "sell",
        executedAt: "2025-01-08T02:30:00.000Z",
        quantity: "100",
        price: "23",
        fee: "1",
        source: { platform: "futu", row: 2 },
      },
    ],
    ...(warnings === undefined ? {} : { warnings }),
  };

  return {
    instrument,
    executions: episode.executions,
    episodes: [{
      episode,
      metrics: {
        buyCount: 1,
        sellCount: 1,
        boughtQuantity: "100",
        soldQuantity: "100",
        grossExposure: "1000",
        fees: "2",
        realizedPnl: "1300",
        unrealizedPnl: "0",
        netPnl: "1298",
        returnPercent: "129.8",
        holdingMilliseconds: 172800000,
      },
      reviewStatus: "pending",
      confirmedTagIds: [],
      tagDictionaryVersion: 1,
      rMultiple: null,
    }],
    accountCount: 1,
    tradeCount: 2,
    episodeCount: 1,
    firstTradeAt: episode.startedAt,
    lastTradeAt: episode.endedAt ?? episode.startedAt,
    status: "closed",
    netPnl: "1298",
    returnPercent: "129.8",
    reviewedEpisodeCount: 0,
    confirmedTagIds: [],
    cumulativeR: null,
  };
}

function renderQueue(warnings: TradeEpisode["warnings"]) {
  const source = entry(warnings);
  const rows = buildReviewQueue([source], { status: "all", sort: "newest" });
  // Provide FX so the CNY exclusion count isolates the statement warning.
  const summary = summarizeLibraryPerformance(rows, {
    id: "coverage-fx", baseCurrency: "CNY", asOf: "2025-01-08", source: "BOC",
    status: "complete", rates: { "HKD/CNY": "0.9" },
  });
  render(
    <>
      <LibraryPerformanceSummaryView
        summary={summary}
        reportCurrency="CNY"
        stockCount={new Set(rows.map(row => row.entry.instrument.id)).size}
        roundCount={rows.length}
        reviewedCount={rows.filter(row => row.item.reviewStatus === "completed").length}
        progressTotal={rows.length}
      />
      <ReviewQueue
        entries={[source]}
        reportCurrency="original"
        rows={rows}
        sort="newest"
        onSort={() => {}}
        onOpen={() => {}}
      />
    </>,
  );
  return summary;
}

function sourceDateEntry(): TradeLibraryEntry {
  const base = entry([]);
  const usInstrument = {
    id: "US:NVDA",
    symbol: "NVDA",
    name: "英伟达",
    market: "US" as const,
    currency: "USD" as const,
  };
  const sourceEpisode = base.episodes[0]!;
  const executions = sourceEpisode.episode.executions.map((execution, index) => ({
    ...execution,
    id: `source-date-${index}`,
    instrument: usInstrument,
    executedAt: index === 0 ? "2026-09-10T01:00:00.000Z" : "2026-09-18T01:00:00.000Z",
    source: {
      ...execution.source,
      tradingDate: index === 0 ? "2026-09-10" : "2026-09-18",
    },
  }));
  const episode = {
    ...sourceEpisode.episode,
    instrument: usInstrument,
    startedAt: "2026-09-10T01:00:00.000Z",
    endedAt: "2026-09-18T01:00:00.000Z",
    executions,
  };
  return {
    ...base,
    instrument: usInstrument,
    executions,
    episodes: [{ ...sourceEpisode, episode }],
    firstTradeAt: episode.startedAt,
    lastTradeAt: episode.endedAt,
  };
}

function pagedEntries(count: number): TradeLibraryEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const source = entry([]);
    const sourceEpisode = source.episodes[0]!;
    const pagedInstrument = { ...instrument, id: `HK:700-${index}`, symbol: `700-${index}` };
    const executions = sourceEpisode.episode.executions.map((fill) => ({
      ...fill,
      id: `${fill.id}-${index}`,
      instrument: pagedInstrument,
    }));
    const episode = {
      ...sourceEpisode.episode,
      id: `episode-coverage-${index}`,
      instrument: pagedInstrument,
      executions,
    };
    return {
      ...source,
      instrument: pagedInstrument,
      executions,
      episodes: [{ ...sourceEpisode, episode }],
    };
  });
}

function expectRowNetPnl() {
  const row = screen.getByRole("button", { name: /复盘腾讯控股/ });
  expect(within(row).getByText("+HK$1,298.00")).toBeInTheDocument();
}

describe("ReviewQueue coverage warnings", () => {
  it("uses the restored controlled selection and reports clearing it", async () => {
    const user = userEvent.setup();
    const source = entry([]);
    const rows = buildReviewQueue([source], { status: "all", sort: "newest" });
    const onSelectionChange = vi.fn();
    render(
      <ReviewQueue
        entries={[source]}
        rows={rows}
        sort="newest"
        onSort={() => {}}
        onOpen={() => {}}
        selectedIds={new Set([rows[0]!.item.episode.id])}
        onSelectionChange={onSelectionChange}
      />,
    );

    expect(screen.getByText("已选 1 个回合")).toBeInTheDocument();
    const checkbox = within(screen.getByRole("button", { name: /复盘腾讯控股/ })).getByRole("checkbox");
    expect(checkbox).toBeChecked();
    await user.click(screen.getByRole("button", { name: "取消选择" }));
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect([...onSelectionChange.mock.calls[0]![0] as Set<string>]).toEqual([]);
  });

  it("keeps the restored row focusable and clears it when focus moves", async () => {
    const user = userEvent.setup();
    const entries = pagedEntries(2);
    const rows = buildReviewQueue(entries, { status: "all", sort: "newest" });
    render(<ReviewQueue entries={entries} rows={rows} sort="newest" onSort={() => {}} onOpen={() => {}} />);

    const target = screen.getAllByRole("button", { name: /复盘腾讯控股/ }).find(row => row.getAttribute("data-library-focus") === "queue-round:episode-coverage-1")!;
    await user.click(target);
    expect(document.activeElement).toBe(target);
    const other = screen.getAllByRole("button", { name: /复盘腾讯控股/ }).find(row => row !== target)!;
    await user.click(other);
    expect(document.activeElement).toBe(other);
    expect(target).not.toHaveFocus();
  });

  it("does not mark a row when its checkbox receives focus", async () => {
    const user = userEvent.setup();
    const source = entry([]);
    render(<ReviewQueue entries={[source]} rows={buildReviewQueue([source], { status: "all", sort: "newest" })} sort="newest" onSort={() => {}} onOpen={() => {}} />);
    const row = screen.getByRole("button", { name: /复盘腾讯控股/ });
    await user.click(row);
    await user.click(within(row).getByRole("checkbox"));
    expect(document.activeElement).toBe(within(row).getByRole("checkbox"));
    expect(row).not.toHaveFocus();
  });

  it("uses the displayed currency for a half-cent loss that converts to zero", () => {
    const stock = entry([]);
    stock.episodes[0]!.metrics.netPnl = "-0.005";
    const rows = buildReviewQueue([stock], { status: "all" });
    const summary = summarizeLibraryPerformance(rows, {
      id: "fx", baseCurrency: "CNY", asOf: "2026-01-01", source: "BOC", status: "complete", rates: { "HKD/CNY": "0.9" },
    });
    const queue = (reportCurrency: "original" | "CNY") => (
      <ReviewQueue
        entries={[stock]}
        rows={rows}
        sort="newest"
        onSort={vi.fn<(sort: ReviewQueueSort) => void>()}
        onOpen={vi.fn()}
        reportCurrency={reportCurrency}
        performanceByEpisode={new Map([[stock.episodes[0]!.episode.id, summary]])}
      />
    );
    const view = render(queue("original"));
    const result = view.container.querySelector(".review-queue-result")!;
    expect(result).toHaveTextContent("-HK$0.01");
    expect(result).toHaveClass("negative");
    view.rerender(queue("CNY"));
    expect(result.querySelector("strong")?.textContent).toBe("¥0.00");
    expect(result).toHaveClass("library-money-zero");
  });

  it("uses source trading dates for the queue window and accessible row labels", () => {
    const source = sourceDateEntry();
    render(
      <ReviewQueue
        entries={[source]}
        rows={buildReviewQueue([source], { status: "all", sort: "newest" })}
        sort="newest"
        onSort={() => {}}
        onOpen={() => {}}
      />,
    );

    const row = screen.getByRole("button", { name: /复盘英伟达 2026\/9\/10/ });
    expect(row).toHaveTextContent("2026/9/10—2026/9/18");
    expect(screen.getByRole("checkbox", { name: "选择复盘回合 英伟达 2026/9/10" })).toBeInTheDocument();
  });

  it("shows the short coverage warning and its missing-month range without hiding net PnL", () => {
    const summary = renderQueue([
      { code: "statement-coverage-gap", from: "2024-02", to: "2024-04" },
    ]);

    const warning = screen.getByText("账单缺月，持仓边界一致");
    expect(warning).toHaveAttribute("title", "账单缺月：2024-02 至 2024-04");
    expect(screen.getByLabelText("账单缺月，持仓边界一致；缺失区间：2024-02 至 2024-04")).toBeInTheDocument();
    expectRowNetPnl();
    expect(summary.cny.netPnlSampleCount).toBe(1);
    expect(summary.rawCurrencyGroups[0]).toMatchObject({ currency: "HKD", excludedCount: 0 });
    expect(screen.getByText("排除回合").nextElementSibling).toHaveTextContent("0 个");
  });

  it("does not show a coverage warning for an empty warnings array", () => {
    renderQueue([]);

    expect(screen.queryByText("账单缺月，持仓边界一致")).not.toBeInTheDocument();
    expectRowNetPnl();
  });

  it("exposes date, CNY PnL, and return sort headers with direction", async () => {
    const onSort = vi.fn<(sort: ReviewQueueSort) => void>();
    const source = entry([]);
    render(
      <ReviewQueue
        entries={[source]}
        rows={buildReviewQueue([source], { status: "all", sort: "newest" })}
        sort="newest"
        onSort={onSort}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "按成交时间排序（降序）" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "按 CNY 净盈亏排序（未排序）" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "按加权收益率排序（未排序）" })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "按成交时间排序（降序）" }));
    expect(onSort).toHaveBeenCalledWith("oldest");
  });

  it("selects rows independently from navigation and opens the selected review queue", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const source = entry([]);
    render(<ReviewQueue entries={[source]} rows={buildReviewQueue([source], { status: "all", sort: "newest" })} sort="newest" onSort={() => {}} onOpen={onOpen} />);
    await user.click(screen.getByRole("checkbox", { name: /选择复盘回合 腾讯控股/ }));
    expect(screen.getByText("已选 1 个回合")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "加入本次复盘队列" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ item: expect.objectContaining({ episode: expect.objectContaining({ id: "episode-coverage-gap" }) }) }), ["episode-coverage-gap"], "row");
  });

  it("routes child keyboard events separately from row activation", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const source = entry([]);
    render(<ReviewQueue entries={[source]} rows={buildReviewQueue([source], { status: "all", sort: "newest" })} sort="newest" onSort={() => {}} onOpen={onOpen} />);
    const checkbox = screen.getByRole("checkbox", { name: /选择复盘回合 腾讯控股/ });
    checkbox.focus();
    await user.keyboard(" ");
    expect(checkbox).toBeChecked();
    await user.keyboard("{Enter}");
    expect(onOpen).not.toHaveBeenCalled();
    const row = checkbox.closest<HTMLElement>(".review-queue-row")!;
    row.focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.keyboard(" ");
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("persists optional column preferences without changing the business row", async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem("tradereview:review-queue-columns:v1");
    renderQueue([]);
    await user.click(screen.getByText("列设置"));
    await user.click(screen.getByRole("checkbox", { name: "费用" }));
    expect(JSON.parse(window.localStorage.getItem("tradereview:review-queue-columns:v1") ?? "{}")).toMatchObject({ fees: true });
    expect(screen.getByRole("button", { name: /复盘腾讯控股/ })).toBeInTheDocument();
  });

  it("renders only one hundred rounds per page while keeping the total and page controls", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const rows = buildReviewQueue(pagedEntries(205), { status: "all", sort: "newest" });
    render(
      <ReviewQueue
        entries={pagedEntries(205)}
        rows={rows}
        sort="newest"
        onSort={() => {}}
        onOpen={() => {}}
        page={1}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getAllByRole("button", { name: /复盘腾讯控股/ })).toHaveLength(100);
    expect(screen.getByText("显示第 1–100 个，共 205 个回合")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "下一页" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("keeps a selected round available to the batch action after paging", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const entries = pagedEntries(101);
    render(<ReviewQueue entries={entries} rows={buildReviewQueue(entries, { status: "all", sort: "newest" })} sort="newest" onSort={() => {}} onOpen={onOpen} />);
    await user.click(screen.getAllByRole("checkbox", { name: /选择复盘回合/ })[0]!);
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getByText("已选 1 个回合")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "加入本次复盘队列" }));
    expect(onOpen).toHaveBeenCalledWith(expect.anything(), ["episode-coverage-0"], "columns");
  });
});
