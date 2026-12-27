import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
const dateCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../lib/replay/format-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/replay/format-time")>();
  return {...actual, formatBeijingDate: (...args: Parameters<typeof actual.formatBeijingDate>) => { dateCalls.count++; return actual.formatBeijingDate(...args); }};
});
import { EpisodeSidebar } from "./episode-sidebar";

afterEach(cleanup);

function summaryFor(
  id: string,
  symbol: string,
  name: string,
): InstrumentTradeSummary {
  return {
    instrument: {
      id,
      symbol,
      name,
      market: "HK",
      currency: "HKD",
    },
    executions: [],
    tradeCount: 2,
    firstTradeAt: "2021-05-28T06:40:12.000Z",
    lastTradeAt: "2021-06-07T06:40:12.000Z",
  };
}

const baseProps = {
  importedInstruments: [],
  importing: false,
  importError: null,
  onImport: () => {},
  onScreenshotImport: () => {},
  onOpenHistory: () => {},
  revealedDemoExecutions: [],
  selectedInstrumentId: "",
  onSelectInstrument: () => {},
  marketDataStatuses: {},
  onUpdateMarketData: () => {},
  onUpdateAllMarketData: () => {},
  marketDataRefresh: {
    running: false,
    total: 0,
    completed: 0,
    partial: 0,
    failed: 0,
  },
};

describe("EpisodeSidebar", () => {
  it("finds and selects a stock among 81 entries without refreshing market data", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onRefresh = vi.fn();
    const entries = Array.from({ length: 81 }, (_, index) => ({
      ...summaryFor(`HK:${index}`, String(index), `股票${index}`),
      lastTradeAt: index === 80 ? "2026-01-01T00:00:00Z" : "2025-01-01T00:00:00Z",
    }));
    const { rerender } = render(<EpisodeSidebar {...baseProps} showDemo={false} importedInstruments={entries} pendingReviewInstrumentIds={["HK:80"]} onSelectInstrument={onSelect} onUpdateMarketData={onRefresh} />);
    expect(screen.getAllByRole("button", { pressed: false })[0]).toHaveTextContent("股票80");
    await user.type(screen.getByRole("searchbox", { name: "查找复盘股票" }), "不存在");
    expect(screen.getByText("没有符合条件的股票")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    await user.click(screen.getByRole("checkbox", { name: "仅看待复盘" }));
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(1);
    await user.click(screen.getByRole("button", { pressed: false }));
    expect(onSelect).toHaveBeenCalledWith("HK:80");
    expect(onRefresh).not.toHaveBeenCalled();
    rerender(<EpisodeSidebar {...baseProps} showDemo={false} importedInstruments={entries} pendingReviewInstrumentIds={[]} onSelectInstrument={onSelect} onUpdateMarketData={onRefresh} />);
    expect(screen.getByText("没有符合条件的股票")).toBeInTheDocument();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("keeps a large sidebar bounded while making an externally selected tail item visible", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const entries = Array.from({ length: 300 }, (_, index) => ({
      ...summaryFor(`HK:${index}`, String(index), `股票${index}`),
      lastTradeAt: `2025-01-${String((index % 28) + 1).padStart(2, "0")}T00:00:00Z`,
    }));
    const sorted = [...entries].sort((a, b) => b.lastTradeAt.localeCompare(a.lastTradeAt) || a.instrument.id.localeCompare(b.instrument.id));
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
        importedInstruments={entries}
        selectedInstrumentId="HK:299"
        onSelectInstrument={onSelect}
      />,
    );

    expect(document.querySelectorAll(".stock-card")).toHaveLength(80);
    expect(screen.getByText("股票299")).toBeInTheDocument();
    const selected = screen.getByRole("button", { pressed: true });
    selected.focus();
    await user.keyboard("{ArrowDown}");
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/^HK:/));
    expect(selected).toBeInTheDocument();
    const expectedPage = Math.floor(sorted.findIndex((item) => item.instrument.id === "HK:299") / 80) + 1;
    expect(screen.getByRole("navigation", { name: "复盘股票列表分页" })).toHaveTextContent(`第 ${expectedPage} / 4 页`);
  });

  it("pages through all filtered rows while keeping the demo inside the 80-card bound", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const entries = Array.from({ length: 161 }, (_, index) => summaryFor(`HK:${index}`, String(index), `股票${index}`));
    const ordered = [...entries].sort((a, b) => a.instrument.id.localeCompare(b.instrument.id));
    render(
      <EpisodeSidebar
        {...baseProps}
        importedInstruments={entries}
        selectedInstrumentId="demo"
        onSelectInstrument={onSelect}
      />,
    );

    expect(document.querySelectorAll(".stock-card")).toHaveLength(80);
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getByRole("navigation", { name: "复盘股票列表分页" })).toHaveTextContent("第 2 / 3 页");
    expect(screen.getByText(ordered[80]!.instrument.name)).toBeInTheDocument();
    expect(document.querySelectorAll(".stock-card")).toHaveLength(80);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves selection and focus together with arrow keys", async () => {
    const user = userEvent.setup();
    const entries = Array.from({ length: 3 }, (_, index) => summaryFor(`HK:${index}`, String(index), `股票${index}`));
    function StatefulSidebar() {
      const [selected, setSelected] = useState("HK:0");
      return <EpisodeSidebar {...baseProps} showDemo={false} importedInstruments={entries} selectedInstrumentId={selected} onSelectInstrument={setSelected} />;
    }
    render(<StatefulSidebar />);
    const first = screen.getByRole("button", { pressed: true });
    first.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("股票1").closest("button")).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(screen.getByText("股票1").closest("button"));
  });

  it("clears a search after a bounded window has moved to a selected item", async () => {
    const user = userEvent.setup();
    const entries = Array.from({ length: 300 }, (_, index) => summaryFor(`HK:${index}`, String(index), `股票${index}`));
    render(<EpisodeSidebar {...baseProps} showDemo={false} importedInstruments={entries} selectedInstrumentId="HK:250" />);
    const search = screen.getByRole("searchbox", { name: "查找复盘股票" });
    await user.type(search, "股票250");
    expect(search).toHaveValue("股票250");
    expect(search).toHaveFocus();
    await user.clear(search);
    await user.type(search, "不存在");
    expect(document.querySelectorAll(".stock-card")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(document.querySelectorAll(".stock-card")).toHaveLength(80);
    expect(screen.getByText("股票250")).toBeInTheDocument();
  });

  it("hides the bundled demo and reports zero stocks when demo is disabled", () => {
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
      />,
    );

    expect(screen.queryByText("小鹏汽车")).not.toBeInTheDocument();
    expect(screen.getByText("0 只股票")).toBeInTheDocument();
    expect(
      screen.getByText("暂无导入股票，请先导入交易记录。"),
    ).toBeInTheDocument();
  });

  it("renders imported stocks without adding the bundled demo", () => {
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
        importedInstruments={[summaryFor("HK:1585", "1585", "雅迪控股")]}
      />,
    );

    expect(screen.getByText("雅迪控股")).toBeInTheDocument();
    expect(screen.queryByText("小鹏汽车")).not.toBeInTheDocument();
    expect(screen.getByText("1 只股票")).toBeInTheDocument();
  });

  it("offers a one-click refresh for all imported market data", async () => {
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
        importedInstruments={[summaryFor("HK:1585", "1585", "雅迪控股")]}
        onUpdateAllMarketData={() => {}}
        marketDataRefresh={{
          running: false,
          total: 1,
          completed: 0,
          partial: 0,
          failed: 0,
        }}
      />,
    );

    await userEvent.click(screen.getByText("行情维护"));
    expect(
      screen
        .getAllByRole("button", { name: "一键更新全部行情" })
        .at(-1),
    ).toBeEnabled();
  });

  it("keeps every processed result visible and retries all retryable instruments", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
        importedInstruments={[
          summaryFor("HK:1", "1", "第一股票"),
          summaryFor("HK:2", "2", "第二股票"),
        ]}
        onRetryFailedMarketData={onRetry}
        marketDataRefresh={{
          running: false,
          total: 2,
          processed: 2,
          completed: 0,
          partial: 1,
          failed: 1,
          retryable: 2,
        }}
      />,
    );

    await user.click(screen.getByText("行情维护"));
    expect(screen.getByRole("status")).toHaveTextContent("已处理 2/2");
    expect(screen.getByRole("status")).toHaveTextContent("完整可用 0");
    expect(screen.getByRole("status")).toHaveTextContent("部分可用 1");
    expect(screen.getByRole("status")).toHaveTextContent("失败 1");
    await user.click(screen.getByRole("button", { name: "重试未更新成功的行情（2）" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows a retry action when only a partial result is retryable", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <EpisodeSidebar
        {...baseProps}
        showDemo={false}
        importedInstruments={[summaryFor("HK:1", "1", "第一股票")]}
        onRetryFailedMarketData={onRetry}
        marketDataRefresh={{
          running: false,
          total: 1,
          processed: 1,
          completed: 0,
          partial: 1,
          failed: 0,
          retryable: 1,
        }}
      />,
    );

    await user.click(screen.getByText("行情维护"));
    expect(screen.getByRole("status")).toHaveTextContent("已处理 1/1");
    expect(screen.getByRole("status")).toHaveTextContent("部分可用 1");
    expect(screen.getByRole("button", { name: "重试未更新成功的行情（1）" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重试未更新成功的行情（1）" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

it("preserves filters while hidden and updates on reopen", async () => {
  const user = userEvent.setup();
  const select = vi.fn(); const refresh = vi.fn();
  const item = summaryFor("HK:1", "1", "第一股票");
  const props = {...baseProps, showDemo:false, importedInstruments:[item], pendingReviewInstrumentIds:["HK:1"], onSelectInstrument:select, onUpdateMarketData:refresh};
  const {rerender} = render(<EpisodeSidebar {...props} visible />);
  await user.type(screen.getByRole("searchbox"), "第一");
  await user.click(screen.getByRole("checkbox", {name:"仅看待复盘"}));
  rerender(<EpisodeSidebar {...props} visible={false} />);
  expect(screen.queryByText("第一股票")).not.toBeInTheDocument();
  const changed = {...item, tradeCount: 7};
  rerender(<EpisodeSidebar {...props} importedInstruments={[changed]} visible={false} />);
  rerender(<EpisodeSidebar {...props} importedInstruments={[changed]} visible />);
  expect(screen.getByRole("searchbox")).toHaveValue("第一");
  expect(screen.getByRole("checkbox", {name:"仅看待复盘"})).toBeChecked();
  expect(screen.getByText("7 笔成交")).toBeInTheDocument();
  await user.click(screen.getByRole("button", {pressed:false}));
  await user.click(screen.getByRole("button", {name:"更新第一股票行情"}));
  expect(select).toHaveBeenCalledWith("HK:1"); expect(refresh).toHaveBeenCalledWith("HK:1");
});

it("skips hidden date formatting and renders latest data on reopen", () => {
  const item = summaryFor("HK:1", "1", "第一股票");
  dateCalls.count = 0;
  const props = {...baseProps, showDemo:false, importedInstruments:[item]};
  const {rerender} = render(<EpisodeSidebar {...props} visible={false} />);
  expect(dateCalls.count).toBe(0);
  const changed = {...item, tradeCount: 7, lastTradeAt:"2022-03-04T00:00:00Z"};
  rerender(<EpisodeSidebar {...props} importedInstruments={[changed]} visible={false} />);
  expect(dateCalls.count).toBe(0);
  rerender(<EpisodeSidebar {...props} importedInstruments={[changed]} visible />);
  expect(dateCalls.count).toBeGreaterThan(0);
  expect(screen.getByText("7 笔成交")).toBeInTheDocument();
});
