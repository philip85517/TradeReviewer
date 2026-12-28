import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Replay, ReplayDay } from "../../lib/contracts/strategy-replay";
import { newDraft, type Experiment } from "../../lib/contracts/strategy-experiments";
import { executeResearchDay, initialBook } from "../../lib/strategy/research-execution";
import { ReplayInspector } from "./replay-inspector";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
});
const item: Experiment = { draft: newDraft(), runs: [], status: "暂停", updatedAt: "" };
const start: ReplayDay = {
  revision: 0,
  date: "2024-06-14",
  at: "",
  executionThrough: null,
  book: initialBook("100000"),
  plan: {
    state: {},
    targets: [{ instrumentId: "B", quantity: 100 }],
    candidates: [{ instrumentId: "B", reason: "首日领先" }],
  },
};
const base: Replay = {
  id: "exp",
  group: 0,
  version: 0,
  common: 0,
  progress: [],
  days: [start],
  seen: null,
  bars: { B: [{ date: start.date, open: "20", high: "21", low: "19", close: "20", weekEnd: true }] },
};
const props = { item, onPause: vi.fn(), onSelect: vi.fn(), busy: false };
it("keeps plan focus through same-day requests without repeating selection or reclaiming focus", async () => {
  const user = userEvent.setup();
  const day = {
    ...start,
    revision: 1,
    date: "2024-06-17",
    book: { ...initialBook("98000"), holdings: { B: { mark: "20", quantity: 100, cost: "20" } } },
  };
  const sale = { ...day, revision: 2, date: "2024-06-18", plan: { ...day.plan, targets: [] } };
  const inspector = (busy: boolean, days = [start, day]) => (
    <ReplayInspector {...props} busy={busy} data={{ ...base, days }} />
  );
  const { rerender } = render(inspector(false));
  const keep = screen.getByRole("button", { name: "保持 B 100 股" });
  keep.focus();
  await user.keyboard("{Enter}");
  expect(props.onSelect).toHaveBeenCalledWith(1, undefined, "B");
  rerender(inspector(true));
  expect(keep).not.toHaveAttribute("disabled");
  expect(keep).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Enter} ");
  expect(props.onSelect).toHaveBeenCalledTimes(1);
  rerender(inspector(false));
  expect(keep).toHaveFocus();

  const days = [start, day, sale];
  rerender(inspector(false, days));
  const sell = screen.getByRole("button", { name: "卖出 B 100 股" });
  await user.click(sell);
  expect(props.onSelect).toHaveBeenLastCalledWith(2, undefined, "B");
  rerender(inspector(true, days));
  await user.click(sell);
  expect(props.onSelect).toHaveBeenCalledTimes(2);
  const rules = screen.getByText(/查看规则与原因 · 2024-06-18/);
  rules.focus();
  rerender(inspector(false, days));
  expect(rules).toHaveFocus();
});

it("separates planned shares from positions and restores an independent tab per group", () => {
  const { rerender } = render(<ReplayInspector {...props} data={base} />);
  expect(screen.getByText(/无持仓/)).toBeInTheDocument();
  expect(screen.getByText(/买入 B 100 股/)).toBeInTheDocument();
  expect(screen.getByText(/2.00%/)).toBeInTheDocument();
  const overview = screen.getByRole("button", { name: "概览" });
  const stats = screen.getByRole("button", { name: "统计指标" });
  overview.focus();
  fireEvent.keyDown(overview, { key: "ArrowLeft" });
  expect(stats).toHaveFocus();
  expect(overview).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(stats, { key: "ArrowRight" });
  expect(overview).toHaveFocus();
  fireEvent.click(stats);
  rerender(<ReplayInspector {...props} data={{ ...base, group: 1 }} />);
  expect(screen.getByRole("heading", { name: "持仓概览" })).toBeInTheDocument();
  rerender(<ReplayInspector {...props} data={base} />);
  expect(screen.getByRole("button", { name: "统计指标" })).toHaveAttribute("aria-pressed", "true");
  expect(props.onSelect).not.toHaveBeenCalled();
});
it("selects the exact fill and compares the previous decision against close, not the pending end plan", () => {
  const fill = {
    instrumentId: "B",
    quantity: 100,
    amount: "2000",
    price: "20",
    fee: "0",
    tax: "0",
    slippageCost: "0",
    side: "buy" as const,
  };
  const day: ReplayDay = {
    ...start,
    revision: 1,
    date: "2024-06-17",
    executionThrough: "2024-06-17",
    pendingReason: "end-of-window",
    plan: { state: {}, targets: [], candidates: [] },
    book: {
      ...initialBook("96000"),
      netAsset: "100100",
      holdings: {
        B: { mark: "21", quantity: 100, cost: "20" },
        A: { mark: "20", quantity: 100, cost: "20" },
      },
      fills: [{ ...fill, instrumentId: "A" }, fill],
    },
  };
  const { rerender } = render(<ReplayInspector {...props} data={base} />);
  const data = {
    ...base,
    version: 1,
    days: [
      {
        ...start,
        plan: {
          ...start.plan,
          targets: [
            { instrumentId: "A", quantity: 100 },
            { instrumentId: "B", quantity: 100 },
          ],
        },
      },
      day,
    ],
    event: 1,
  };
  rerender(<ReplayInspector {...props} data={data} />);
  expect(screen.getByRole("button", { name: /第 2 笔.*B/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/2.10%/)).toBeInTheDocument();
  expect(screen.getAllByText(/首日领先/)[0]).toBeInTheDocument();
  expect(screen.getByText(/期末/)).toBeInTheDocument();
  const body = screen.getByRole("region", { name: "调仓记录内容" });
  const plan = screen.getByRole("button", { name: "卖出 B 100 股" });
  body.scrollTop = 420;
  plan.focus();
  fireEvent.click(plan);
  expect(props.onSelect).toHaveBeenCalledWith(1, undefined, "B");
  rerender(<ReplayInspector {...props} data={{ ...data, version: 2, event: undefined }} />);
  expect(body.scrollTop).toBe(420);
  expect(plan).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: /第 1 笔.*A/ }));
  expect(props.onSelect).toHaveBeenCalledWith(1, 0, "A");
  rerender(<ReplayInspector {...props} data={{ ...data, version: 3, event: 0 }} />);
  expect(body.scrollTop).toBe(0);
  const close = vi.fn();
  const detail = { source: "比较", summary: "买入 B × 100 · ¥20", close };
  rerender(<ReplayInspector {...props} data={data} detail={detail} />);
  expect(screen.getByText("比较 · 组合 1 · 2024-06-17")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(detail.summary);
  expect(screen.queryByRole("button", { name: "概览" })).toBeNull();
  const first = screen.getByRole("button", { name: /第 1 笔.*A/ });
  first.focus();
  rerender(<ReplayInspector {...props} busy data={data} detail={detail} />);
  expect(first).toHaveFocus();
  props.onSelect.mockClear();
  fireEvent.click(first);
  expect(props.onSelect).not.toHaveBeenCalled();
  rerender(
    <ReplayInspector {...props} data={{ ...data, event: 0 }} detail={{ ...detail, summary: undefined }} />,
  );
  expect(first).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("第 1 笔成交");
  fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
  expect(close).toHaveBeenCalledOnce();
  expect(props.onSelect).not.toHaveBeenCalled();

  const many = { ...day, book: { ...day.book, fills: Array.from({ length: 20 }, () => fill) } };
  const longDay = { ...data, days: [start, many], event: 0 };
  rerender(<ReplayInspector {...props} data={longDay} detail={detail} />);
  const last = screen.getByRole("button", { name: /第 20 笔/ });
  // JSDOM has no layout. Model the final row at y=800 in a 300px scrollport.
  Object.defineProperty(body, "clientHeight", { configurable: true, value: 300 });
  vi.spyOn(last, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 800 - body.scrollTop, 240, 36),
  );
  last.focus();
  body.scrollTop = 560;
  fireEvent.click(last);
  expect(props.onSelect).toHaveBeenCalledWith(1, 19, "B");
  const end = { ...longDay, event: 19 };
  rerender(<ReplayInspector {...props} data={end} detail={{ ...detail, summary: undefined }} />);
  expect(last).toHaveFocus();
  expect(last).toHaveAttribute("aria-pressed", "true");
  expect(body.scrollTop).toBe(560);
  screen.getByRole("button", { name: "关闭详情" }).focus();
  rerender(<ReplayInspector {...props} data={end} />);
  expect(body.scrollTop).toBe(536);
  expect(last.getBoundingClientRect().bottom).toBe(body.clientHeight);
  Reflect.deleteProperty(body, "clientHeight");
  body.scrollTop = 120;
  rerender(<ReplayInspector {...props} data={base} />);
  expect(body.scrollTop).toBe(0);
  body.scrollTop = 80;
  fireEvent.click(screen.getByRole("button", { name: "概览" }));
  expect(body.scrollTop).toBe(0);
});

it("distinguishes the partial fill from the expired quantity and never reprices a target at today's close", () => {
  const order = { ...start, plan: { ...start.plan, targets: [{ instrumentId: "B", quantity: 200 }] } };
  const book = executeResearchDay(
    order.book,
    order.plan.targets,
    [
      {
        instrumentId: "B",
        open: "20",
        close: "21",
        lot: 100,
        maxVolume: 100,
        status: "trading",
        actions: [],
      },
    ],
    { version: "sample-v1", market: "CN-SH", currency: "CNY", feeRate: "0", slippage: "0", sellTaxRate: "0" },
  );
  const day = {
    ...order,
    book,
    date: "2024-06-17",
    executionThrough: "2024-06-17",
    revision: 1,
    plan: { ...order.plan, targets: null },
  };
  render(
    <ReplayInspector
      {...props}
      data={{
        ...base,
        days: [order, day],
        bars: { B: [...base.bars.B, { ...base.bars.B[0], date: day.date, close: "21" }] },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "调仓记录" }));
  expect(screen.getByText("买入 B 100 股未成交，可成交量不足。")).toBeInTheDocument();
  expect(screen.getByText("¥4,000.00")).toBeInTheDocument();
  expect(screen.getByText("¥2,100.00")).toBeInTheDocument();
  fireEvent.click(screen.getByText("查看规则与原因 · 2024-06-14"));
  expect(screen.getByText("查看规则与原因 · 2024-06-14").parentElement).toHaveAttribute("open");
  expect(props.onPause).toHaveBeenCalled();
});

it("offers a single recovery next to the failed plan and preserves intentional focus changes", async () => {
  const user = userEvent.setup();
  const onPlanSelect = vi.fn();
  const reload = vi.fn();
  const retry = vi.fn();
  const failure = { symbol: "B", message: "计划读取失败样本", reload };
  const inspector = (busy: boolean, planError?: typeof failure & { retry?: () => void }) => (
    <ReplayInspector {...props} data={base} busy={busy} onPlanSelect={onPlanSelect} planError={planError} />
  );
  const { rerender } = render(inspector(false));
  const plan = screen.getByRole("button", { name: "买入 B 100 股" });
  await user.click(plan);
  expect(onPlanSelect).toHaveBeenCalledWith("B");
  rerender(inspector(true, failure));
  expect(plan).toHaveFocus();
  expect(plan).toHaveAccessibleDescription(/计划读取失败样本/);
  expect(screen.getByRole("alert")).toHaveTextContent(failure.message);
  await user.keyboard("{Enter} ");
  expect(onPlanSelect).toHaveBeenCalledTimes(1);
  await user.tab();
  expect(screen.getByRole("button", { name: "重新读取" })).toHaveFocus();
  await user.keyboard("{Enter}");
  rerender(inspector(true));
  expect(plan).toHaveFocus();
  await user.keyboard("{Enter} ");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(onPlanSelect).toHaveBeenCalledTimes(1);
  const rules = screen.getByText(/查看规则与原因/);
  rules.focus();
  rerender(inspector(false));
  expect(rules).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();

  rerender(inspector(true, { ...failure, retry }));
  expect(rules).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "统计指标" }));
  expect(screen.getByRole("alert")).toHaveTextContent(failure.message);
  await user.click(screen.getByRole("button", { name: "重新读取" }));
  rerender(inspector(true));
  expect(screen.getByRole("region", { name: "统计指标内容" })).toHaveFocus();
  expect(reload).toHaveBeenCalledTimes(2);
  rerender(inspector(true, { ...failure, retry }));
  await user.click(screen.getByRole("button", { name: "调仓记录" }));
  await user.click(screen.getByRole("button", { name: "重试原请求" }));
  rerender(inspector(false));
  expect(screen.getByRole("button", { name: "买入 B 100 股" })).toHaveFocus();
  expect(retry).toHaveBeenCalledTimes(1);
  expect(props.onSelect).not.toHaveBeenCalled();
});
