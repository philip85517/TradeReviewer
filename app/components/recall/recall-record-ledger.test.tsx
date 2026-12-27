import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RecallPlanSidebar, emptyRecallPlanInput } from "./recall-plan-sidebar";

afterEach(cleanup);

it("offers all visible fills without replacing the record panel", () => {
  const onOpenLedger = vi.fn();
  render(<RecallPlanSidebar
    input={emptyRecallPlanInput("USD")}
    phase="holding"
    readOnly={false}
    recordLabel="全局总结"
    latestExecution={{
      id: "fill-2", accountId: "account", accountLabel: "账户", side: "buy", executedAt: "2026-04-10T15:00:00.000Z",
      quantity: "2", price: "100", fee: "0", source: { platform: "test", row: 2 },
      instrument: { id: "FB", symbol: "FB", name: "Meta", market: "US", currency: "USD" },
    }}
    revealedCount={2}
    onOpenLedger={onOpenLedger}
    onChange={() => {}}
    onClose={() => {}}
  />);
  fireEvent.click(screen.getByRole("button", { name: "查看全部已显示成交（2）" }));
  expect(onOpenLedger).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { name: "复盘记录" })).toBeInTheDocument();
});
