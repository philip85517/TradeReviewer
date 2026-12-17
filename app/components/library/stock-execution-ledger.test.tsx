import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { ReviewQueueItem } from "../../lib/reviews/review-queue";
import type { TradeLibraryEntry, TradeLibraryEpisode } from "../../lib/trades/library";
import type { Instrument, TradeExecution } from "../../lib/trades/types";
import { StockExecutionLedger } from "./stock-execution-ledger";

afterEach(() => cleanup());

const instrument: Instrument = {
  id: "CN-SH:518880",
  symbol: "518880",
  name: "黄金ETF",
  market: "CN-SH",
  currency: "CNY",
};

function execution(id: string, date: string, options: Partial<TradeExecution> = {}): TradeExecution {
  return {
    id,
    source: { platform: "fixture", row: Number(id.replace(/\D/g, "")) || 1, tradingDate: date, feeStatus: "reported" },
    accountId: "account-9001",
    accountLabel: "尾号9001",
    instrument,
    side: "buy",
    executedAt: `${date}T02:00:00.000Z`,
    quantity: "100",
    price: "4.81",
    fee: "5.00",
    ...options,
  };
}

function row(episodes: TradeLibraryEpisode[], sourceExecutions = episodes.flatMap(({ episode }) => episode.executions)): ReviewQueueItem {
  const entry: TradeLibraryEntry = {
    groupId: `${instrument.id}|live`,
    tradeNature: "live",
    instrument,
    executions: sourceExecutions,
    episodes,
    accountCount: 1,
    tradeCount: sourceExecutions.length,
    episodeCount: episodes.length,
    firstTradeAt: episodes[0]?.episode.startedAt ?? "2026-01-01T00:00:00Z",
    lastTradeAt: episodes.at(-1)?.episode.startedAt ?? "2026-01-01T00:00:00Z",
    status: "open",
    netPnl: null,
    returnPercent: null,
    reviewedEpisodeCount: 0,
    confirmedTagIds: [],
    cumulativeR: null,
  };
  return { entry, item: episodes[0]! };
}

function episode(id: string, fills: TradeExecution[], status: "open" | "closed" = "closed"): TradeLibraryEpisode {
  return {
    episode: {
      id,
      accountId: "account-9001",
      accountLabel: "尾号9001",
      instrument,
      direction: "long",
      status,
      startedAt: fills[0]?.executedAt ?? "2026-01-01T02:00:00.000Z",
      openingQuantity: "100",
      remainingQuantity: status === "open" ? "100" : "0",
      executions: fills,
    },
    metrics: {
      buyCount: fills.filter(({ side }) => side === "buy").length,
      sellCount: fills.filter(({ side }) => side === "sell").length,
      boughtQuantity: "100",
      soldQuantity: "0",
      grossExposure: "481",
      fees: "5",
      realizedPnl: "0",
      unrealizedPnl: status === "open" ? "1" : null,
      netPnl: status === "closed" ? "0" : null,
      returnPercent: null,
      holdingMilliseconds: null,
    },
    reviewStatus: "pending",
    confirmedTagIds: [],
    tagDictionaryVersion: 1,
    rMultiple: null,
  };
}

describe("StockExecutionLedger", () => {
  it("renders source-backed episode fills once, keeps open status, and never turns unknown fees into zero", async () => {
    const first = execution("fill-1", "2026-09-08");
    const duplicateSplit = { ...first, id: "fill-1:close", quantity: "999", price: "99.99", fee: "999", source: { ...first.source, row: 99 } };
    const holding = execution("fill-2", "2026-01-23", {
      side: "sell",
      fee: "0",
      source: { ...first.source, tradingDate: "2026-01-23", feeStatus: "unknown", row: 2 },
    });
    const closed = episode("closed-round", [first]);
    const open = episode("open-round", [duplicateSplit, holding], "open");
    const source = [first, holding];
    const baseRow = row([closed, open], source);
    render(<StockExecutionLedger rows={[{ ...baseRow, item: closed }, { ...baseRow, item: open }]} />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getAllByText("2026/09/08")).toHaveLength(1);
    expect(within(table).getByText("2026/01/23")).toBeVisible();
    expect(screen.getAllByText("100")).toHaveLength(2);
    expect(screen.queryByText("999")).toBeNull();
    expect(screen.getAllByText("4.81 CNY")).toHaveLength(2);
    expect(screen.queryByText("99.99 CNY")).toBeNull();
    expect(screen.getAllByText("持仓中")).toHaveLength(2);
    expect(screen.getByText("费用待核对")).toBeVisible();
    expect(screen.queryByText("0 CNY")).toBeNull();
    expect(screen.getByText("仅显示当前标的匹配回合的原始成交，不影响统计。"))
      .toBeVisible();
  });

  it("applies inclusive local date bounds, supports reset, and reports an empty range", async () => {
    const fills = [execution("fill-1", "2026-09-08"), execution("fill-2", "2026-09-09"), execution("fill-3", "2026-09-10")];
    render(<StockExecutionLedger rows={[row([episode("round", fills)])]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    fireEvent.change(screen.getByLabelText("成交日期起"), { target: { value: "2026-09-09" } });
    fireEvent.change(screen.getByLabelText("成交日期止"), { target: { value: "2026-09-09" } });
    expect(screen.getByText("1 笔")).toBeVisible();
    expect(screen.getByText("2026/09/09")).toBeVisible();
    expect(screen.queryByText("2026/09/08")).toBeNull();
    await user.click(screen.getByRole("button", { name: "重置成交日期" }));
    expect(screen.getByText("3 笔")).toBeVisible();

    fireEvent.change(screen.getByLabelText("成交日期起"), { target: { value: "2027-01-01" } });
    expect(screen.getByRole("status")).toHaveTextContent("当前日期范围没有成交");
    expect(screen.getByText("0 笔")).toBeVisible();
  });

  it("does not render episode splits that have no matching source record", async () => {
    const split = execution("episode-only:close", "2026-09-08");
    const source = execution("different-source", "2026-09-08");
    render(<StockExecutionLedger rows={[row([episode("round", [split])], [source])]} />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    expect(screen.getByText("0 笔")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("暂无可核对的源成交记录");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("warns when the source can only be checked for part of a round", async () => {
    const found = execution("fill-1", "2026-09-08");
    const other = execution("fill-2", "2026-09-08", { accountId: "other" });
    render(<StockExecutionLedger rows={[row([episode("round", [found, other])], [found, { ...other, accountId: "account-9001" }])]} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    expect(screen.getByText("1 笔")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("部分成交无法匹配原始记录");
  });

  it("does no work when the expanded stock is cancelled and rows are removed", async () => {
    const fill = execution("fill-1", "2026-09-08");
    const view = render(<StockExecutionLedger rows={[row([episode("round", [fill])])]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /逐笔成交.*展开核对/ }));
    expect(screen.getByText("1 笔")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /逐笔成交.*收起/ }));
    view.rerender(<StockExecutionLedger rows={[]} />);
    expect(screen.queryByText("0 笔")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
