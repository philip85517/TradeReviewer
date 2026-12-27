import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ImportHistoryPanel } from "./import-history-panel";

afterEach(cleanup);

it("binds evidence to the selected row, clears a stale result and returns focus after cancellation", async () => {
  const user = userEvent.setup();
  const first = {
    id: "a", sourceLabel: "截图", fileName: "账户123456789.png", importedAt: "2026-12-13T02:30:00Z",
    sourceKind: "screenshot" as const, tradeCount: 15, instrumentCount: 2, excludedRecordCount: 168,
    excludedInstrumentCount: 115, duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
  };
  const onFile = vi.fn();
  render(<ImportHistoryPanel entries={[first, {
    ...first, id: "b", fileName: "other.csv", sourceKind: "tradingview", sourceLabel: "TradingView",
    tradeCount: 32, excludedRecordCount: 0, importedAt: "2025-12-13T02:30:00Z",
  }]} actions={{ onFile, onScreenshot: vi.fn() }} />);
  const detail = () => screen.getByRole("complementary");
  expect(detail()).toHaveTextContent("排除 168 笔记录，涉及 115 个标的");
  const trigger = screen.getByRole("button", { name: "导入新文件或截图" });
  await user.click(trigger);
  expect(screen.getByRole("menu", { name: "导入方式" })).toBeInTheDocument();
  expect(screen.getAllByRole("menuitem")).toHaveLength(2);
  expect(screen.getByRole("cell", { name: /2026/ }).querySelector("time")).toHaveAttribute("dateTime", first.importedAt);
  await user.keyboard("{Tab}{Escape}");
  expect(trigger).toHaveFocus();
  expect(onFile).not.toHaveBeenCalled();
  await user.click(screen.getByRole("row", { name: /截图/ }));
  await user.keyboard("{End}{Enter}");
  expect(detail()).toHaveFocus();
  expect(detail()).toHaveTextContent("32 笔成交");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("row", { name: /TradingView/ })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "成交" }));
  expect(detail()).toHaveTextContent("32 笔成交");
  await user.type(screen.getByRole("searchbox"), "模拟盘x");
  expect(screen.queryByRole("complementary")).toBeNull();
  await user.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByRole("searchbox")).toHaveFocus();
  expect(detail()).toHaveTextContent("32 笔成交");
});

it("keeps the source chooser in the toolbar flow and exposes all three sources", async () => {
  const user = userEvent.setup();
  const onTradingView = vi.fn();
  render(<ImportHistoryPanel entries={[]} actions={{ onFile: vi.fn(), onScreenshot: vi.fn(), onTradingView }} />);

  const trigger = screen.getByRole("button", { name: "导入新文件或截图" });
  await user.click(trigger);

  const menu = screen.getByRole("menu", { name: "导入方式" });
  expect(menu).toHaveAttribute("data-inline", "true");
  expect(screen.getAllByRole("menuitem")).toHaveLength(3);
  expect(screen.getByRole("menuitem", { name: "导入记录 · PDF / Excel" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "截图恢复" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "导入 TradingView 模拟交易" })).toBeInTheDocument();
  expect(menu).toHaveTextContent("下方为历史记录，选择来源不会修改历史批次");
  expect(screen.getByText("还没有导入记录。可导入 PDF、Excel、成交截图或 TradingView 模拟交易。")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("menu")).toBeNull();
});
