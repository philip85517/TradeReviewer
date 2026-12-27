import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TradeExecution } from "../../lib/trades/types";
import { RecallPlanSidebar, emptyRecallPlanInput } from "./recall-plan-sidebar";

afterEach(cleanup);

function execution(): TradeExecution {
  return {
    id: "execution-1",
    accountId: "account-1",
    accountLabel: "测试账户",
    side: "buy",
    executedAt: "2025-04-15T15:54:09.000Z",
    quantity: "15",
    price: "82.68",
    fee: "0",
    source: { platform: "test", row: 1 },
    instrument: { id: "FB", symbol: "FB", name: "Meta Platforms", market: "US", currency: "USD" },
  };
}

const baseProps = {
  input: emptyRecallPlanInput("USD"),
  phase: "pre-entry" as const,
  readOnly: false,
  onChange: () => {},
  onClose: () => {},
};

it("keeps the stage-plan accessibility name while showing the current owner and latest visible execution", () => {
  render(<RecallPlanSidebar {...baseProps} recordLabel="决策 2" latestExecution={execution()} />);

  expect(screen.getByRole("complementary", { name: "阶段计划" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "复盘记录" })).toBeInTheDocument();
  expect(screen.getByText("正在编辑对象")).toBeInTheDocument();
  expect(screen.getByText("决策 2")).toBeInTheDocument();
  expect(screen.getByText("最近可见成交")).toBeInTheDocument();
  expect(screen.getByText("买 15 @ 82.68")).toBeInTheDocument();
  expect(screen.getByText(/2025-04-15/)).toBeInTheDocument();
  expect(screen.getByLabelText("计划入场")).toBeInTheDocument();
});

it("opens the existing text tool without creating a second note field", () => {
  const onAddText = vi.fn();
  render(<RecallPlanSidebar {...baseProps} recordLabel="全局" onAddText={onAddText} />);

  fireEvent.click(screen.getByRole("button", { name: "添加图上文字" }));
  expect(onAddText).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("textbox", { name: /记录|观察|判断/ })).not.toBeInTheDocument();
});

it("keeps collapsed holding content mounted while the sidebar owns the only scroll surface", () => {
  render(<RecallPlanSidebar
    {...baseProps}
    phase="holding"
    recordLabel="决策 1"
    secondaryContent={<section aria-label="持仓修订内容"><p>修订内容仍在 DOM</p></section>}
  />);

  const sidebar = screen.getByRole("complementary", { name: "阶段计划" });
  const details = sidebar.querySelector(".recall-plan-secondary-content");
  expect(details).not.toBeNull();
  expect(screen.getByRole("region", { name: "持仓修订内容" })).toBeInTheDocument();
  expect(sidebar).toHaveClass("recall-record-panel");
  expect(details).toHaveClass("recall-plan-secondary-content");
});

it("retains the explicit post-review entry and evaluation empty state", () => {
  render(<RecallPlanSidebar {...baseProps} phase="post-review" recordLabel="决策 1" input={null} />);

  expect(screen.getByRole("heading", { name: "事后复盘" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "执行评价" })).toBeInTheDocument();
  expect(screen.getByText("原计划未记录")).toBeInTheDocument();
});
