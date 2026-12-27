import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import { RecallLedger } from "./recall-ledger";

afterEach(cleanup);

function fill(): TradeExecution {
  return {
    id: "fill-1",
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

function episode(execution: TradeExecution): TradeEpisode {
  return {
    id: "episode-1",
    accountId: execution.accountId,
    accountLabel: execution.accountLabel,
    instrument: execution.instrument,
    direction: "long",
    status: "closed",
    startedAt: execution.executedAt,
    endedAt: execution.executedAt,
    openingQuantity: execution.quantity,
    remainingQuantity: "0",
    executions: [execution],
  };
}

it("inspects a fill without replacing the active list", () => {
  const execution = fill();
  const sourceEpisode = episode(execution);
  const props = {
    open: true,
    episode: sourceEpisode,
    episodes: [sourceEpisode],
    roundNumber: () => 1,
    onEpisodeChange: vi.fn(),
    market: "US",
    fills: [execution],
    onClose: vi.fn(),
    onSelect: vi.fn(),
    selectedId: execution.id,
    children: <p>决策评论</p>,
  };
  render(<RecallLedger {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /买入.*复盘评论/ }));
  expect(props.onSelect).toHaveBeenCalledWith(execution.id);
  expect(screen.getByRole("button", { name: "成交明细" })).toHaveAttribute("aria-pressed", "true");
});
