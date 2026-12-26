import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import { buildTradeLibraryEntries } from "../../lib/trades/library";
import type { Instrument, TradeExecution } from "../../lib/trades/types";
import { TradingRoomGlobalSearch, TradingRoomGlobalUtilities } from "./trading-room-global-tools";

afterEach(cleanup);

const instrument: Instrument = { id: "HK:0005", symbol: "0005", name: "汇丰控股", market: "HK", currency: "HKD" };
const scope = { nature: "live" as const, accountIds: [], simulationRunId: null };

function entries() {
  const execution: TradeExecution = {
    id: "slot-test:buy", accountId: "account-1", accountLabel: "主账户", instrument,
    side: "buy", executedAt: "2026-01-04T00:00:00.000Z", quantity: "1", price: "10", fee: "0",
    source: { platform: "fixture", row: 1, tradeNature: "live" },
  };
  return buildTradeLibraryEntries(buildInstrumentTradeSummaries([execution]), {}, {});
}

function keyboardEntries() {
  const instruments: Instrument[] = [
    instrument,
    { id: "HK:0700", symbol: "0700", name: "腾讯控股", market: "HK", currency: "HKD" },
    { id: "HK:1299", symbol: "1299", name: "友邦保险", market: "HK", currency: "HKD" },
  ];
  const executions: TradeExecution[] = instruments.map((current, index) => ({
    id: `slot-keyboard:${index}`,
    accountId: "account-1", accountLabel: "主账户", instrument: current,
    side: "buy", executedAt: `2026-01-0${index + 4}T00:00:00.000Z`, quantity: "1", price: "10", fee: "0",
    source: { platform: "fixture", row: index + 1, tradeNature: "live" },
  }));
  return buildTradeLibraryEntries(buildInstrumentTradeSummaries(executions), {}, {});
}

describe("split global header slots", () => {
  it("lets Tab reach results and dismisses them when focus leaves without stealing focus", async () => {
    const user = userEvent.setup();
    render(<><button>统计</button><TradingRoomGlobalSearch entries={entries()} scope={scope} onOpenSearchResult={vi.fn()} /></>);
    const tab = screen.getByRole("button", { name: "统计" });
    const input = screen.getByRole("searchbox");
    await user.type(input, "汇丰");
    await user.tab();
    await user.tab();
    expect(screen.getByRole("option", { name: /汇丰控股/ })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(input).toHaveFocus();
    await user.tab({ shift: true });
    expect(tab).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.tab();
    expect(input).toHaveValue("汇丰");
    expect(screen.getByRole("option", { name: /汇丰控股/ })).toBeVisible();
  });

  it("keeps the result list closed after Escape focuses the search input", () => {
    const view = render(<TradingRoomGlobalSearch entries={entries()} scope={scope} onOpenSearchResult={vi.fn()} />);
    const input = screen.getByRole("searchbox", { name: "搜索已导入标的" });
    fireEvent.change(input, { target: { value: "汇丰" } });
    const result = screen.getByRole("option", { name: /汇丰控股/ });
    result.focus();
    fireEvent.keyDown(result, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "标的搜索结果" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(input);
    view.unmount();
  });

  it("does not dismiss the search while Escape is composing", () => {
    render(<TradingRoomGlobalSearch entries={entries()} scope={scope} onOpenSearchResult={vi.fn()} />);
    const input = screen.getByRole("searchbox", { name: "搜索已导入标的" });
    fireEvent.change(input, { target: { value: "汇丰" } });
    fireEvent.keyDown(document, { key: "Escape", isComposing: true, keyCode: 229 });
    expect(screen.getByRole("listbox", { name: "标的搜索结果" })).toBeInTheDocument();
    expect(input).toHaveValue("汇丰");
  });

  it("keeps a stale result notice when the input receives focus", () => {
    const source = entries();
    const view = render(<TradingRoomGlobalSearch entries={source} scope={scope} onOpenSearchResult={vi.fn()} />);
    const input = screen.getByRole("searchbox", { name: "搜索已导入标的" });
    fireEvent.change(input, { target: { value: "汇丰" } });
    const result = screen.getByRole("option", { name: /汇丰控股/ });
    source.splice(0);
    view.rerender(<TradingRoomGlobalSearch entries={source} scope={scope} onOpenSearchResult={vi.fn()} />);
    fireEvent.click(result);
    fireEvent.blur(input);
    fireEvent.focus(input);
    expect(screen.getByRole("status")).toHaveTextContent("当前身份下的标的已变化");
  });

  it("closes an open search popover and restores focus on outside pointer", () => {
    render(<TradingRoomGlobalSearch entries={entries()} scope={scope} onOpenSearchResult={vi.fn()} />);
    const input = screen.getByRole("searchbox", { name: "搜索已导入标的" });
    fireEvent.change(input, { target: { value: "汇丰" } });
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox", { name: "标的搜索结果" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(input);
  });

  it("keeps one Tab stop for results and supports roving keyboard traversal", async () => {
    const user = userEvent.setup();
    render(<><TradingRoomGlobalSearch entries={keyboardEntries()} scope={scope} onOpenSearchResult={vi.fn()} /><button>下一个控件</button></>);
    const input = screen.getByRole("searchbox");
    input.focus();
    fireEvent.focus(input);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options.filter(option => option.getAttribute("tabindex") === "0")).toHaveLength(1);

    await user.tab();
    expect(options[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(options[1]).toHaveFocus();
    await user.keyboard("{End}");
    expect(options[2]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(options[0]).toHaveFocus();
    await user.tab({ shift: true });
    expect(input).toHaveFocus();

    await user.tab();
    await user.keyboard("{End}");
    await user.tab();
    expect(screen.getByRole("button", { name: "下一个控件" })).toHaveFocus();
  });

  it("shows loading state without a misleading zero notification count", () => {
    render(<TradingRoomGlobalUtilities entries={[]} scope={scope} status="loading" onOpenNotification={vi.fn()} onOpenAccountAndCurrency={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "打开待处理事项" }));
    const dialog = screen.getByRole("dialog", { name: "待处理事项" });
    expect(dialog).toHaveTextContent("读取中");
    expect(dialog).not.toHaveTextContent("0 项");
  });
});
