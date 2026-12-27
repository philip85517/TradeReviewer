import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { summarizeGlobalMarketRefresh } from "../lib/market/refresh-summary";
import { EMPTY_GLOBAL_MARKET_REFRESH } from "./global-market-refresh";
import type { MarketRecoveryActions } from "./workspace/market-refresh-recovery";
import { RecoveryPanel } from "./market-recovery-panel";

afterEach(cleanup);

const summary = summarizeGlobalMarketRefresh({
  total: 119,
  processed: 111,
  completed: 108,
  partial: 0,
  failed: 3,
  retryable: 3,
  cancelled: 8,
});

function recovery(overrides: Partial<MarketRecoveryActions> = {}) {
  return {
    phase: "cancelled" as const,
    scopeKey: "scope-a",
    start: vi.fn(async () => undefined),
    confirm: vi.fn(async () => true),
    cancel: vi.fn(),
    exit: vi.fn(),
    ...overrides,
  } satisfies MarketRecoveryActions;
}

describe("RecoveryPanel", () => {
  it("keeps the stopped state read-only until the durable list is re-read", async () => {
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    render(
      <RecoveryPanel
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          cancelled: 8,
          unfinishedDetails: [{
            instrumentId: "CN-SZ:002610",
            symbol: "002610",
            market: "CN-SZ",
            requestedAt: "2026-12-26T09:00:00.000Z",
            status: "syncing",
            reason: "取消状态未保存",
            attemptedWithoutSave: true,
          }],
        }}
        summary={summary}
        recovery={recovery({
          start,
          snapshot: {
            scopeKey: "scope-a",
            readAt: "2026-12-26T09:00:00.000Z",
            jobVersion: "v1",
            taskIdentity: "tasks",
            ledgerIdentity: "ledger",
            inventoryIds: [],
            unfinishedIds: ["CN-SZ:002610", "HK:100", "HK:1021"],
            savedIds: ["CN-SZ:002610"],
            unsavedIds: ["HK:100", "HK:1021"],
            temporaryIds: ["CN-SZ:002610", "HK:100", "US:ZM"],
            temporaryOnlyIds: ["US:ZM"],
            currentOnlyIds: ["HK:1021"],
            retryableCount: 3,
            jobs: [],
          },
        })}
      />,
    );

    expect(screen.queryByText(/116|8 只/)).not.toBeInTheDocument();
    expect(screen.getByText(/停止时的名单仅供查阅。先重新读取，再确认要恢复的标的/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /恢复已核对/ })).not.toBeInTheDocument();
    const title = screen.getByText("已停止本次更新 · 取消状态未保存");
    title.focus();
    await user.keyboard("{Enter}");
    expect(start).not.toHaveBeenCalled();
  });

  it("shows complete code sets and warns when equal counts changed identity", () => {
    render(
      <RecoveryPanel
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, cancelled: 1 }}
        summary={summary}
        recovery={recovery({
          phase: "verified" as const,
          snapshot: {
            scopeKey: "scope-a",
            readAt: "2026-12-26T09:00:00.000Z",
            jobVersion: "v2",
            taskIdentity: "tasks",
            ledgerIdentity: "ledger",
            inventoryIds: [],
            unfinishedIds: ["CN-SZ:002602", "CN-SH:600938", "US:USO", "HK:1021", "US:ZM"],
            savedIds: ["HK:1021", "US:ZM"],
            unsavedIds: ["CN-SZ:002602", "CN-SH:600938", "US:USO"],
            temporaryIds: ["CN-SZ:002610", "HK:100", "HK:1021", "CN-SZ:002602", "US:USO"],
            temporaryOnlyIds: ["CN-SZ:002610", "HK:100"],
            currentOnlyIds: ["CN-SH:600938", "US:ZM"],
            retryableCount: 2,
            jobs: [],
          },
        })}
      />,
    );

    expect(screen.getByText(/数量相同但标的身份已变化/)).toBeVisible();
    expect(screen.getByText("CN-SZ:002610").closest("ul")).toHaveTextContent("HK:100");
    expect(screen.getByText("CN-SZ:002602").closest("li")).toHaveTextContent("无任务记录 · 仍执行");
    expect(screen.getByText("CN-SH:600938").closest("li")).toHaveTextContent("无任务记录 · 仍执行");
    expect(screen.getByText("US:USO").closest("li")).toHaveTextContent("无任务记录 · 仍执行");
    expect(screen.getByText("US:ZM").closest("li")).toHaveTextContent("仅在新名单");
    expect(screen.getByText("HK:1021").closest("li")).not.toHaveTextContent("仍执行");
    expect(screen.getByRole("heading", { name: "执行（5）" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "排除（2）" })).toBeVisible();
    expect(screen.getByRole("button", { name: "恢复已核对的 5 只" })).toBeEnabled();
  });

  it("keeps a failed re-read actionable and does not expose confirmation", async () => {
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    const exit = vi.fn();
    render(
      <RecoveryPanel
        state={EMPTY_GLOBAL_MARKET_REFRESH}
        summary={summary}
        recovery={recovery({
          phase: "read-failed" as const,
          error: "读取已保存任务失败，请重试。",
          start,
          exit,
        })}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
    expect(screen.getByText("读取已保存任务失败，请重试。")).toBeVisible();
    expect(screen.queryByRole("button", { name: /恢复已核对/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试读取名单" }));
    expect(start).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "退出核对" }));
    expect(exit).toHaveBeenCalledOnce();
  });

  it("separates the unverified screen from the saved cache after cancellation", () => {
    render(
      <RecoveryPanel
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, cancelled: 8 }}
        summary={summary}
        recovery={recovery({
          snapshot: {
            scopeKey: "scope-a",
            readAt: "2026-12-26T09:00:00.000Z",
            jobVersion: "v1",
            taskIdentity: "tasks",
            ledgerIdentity: "ledger",
            inventoryIds: [],
            unfinishedIds: [],
            savedIds: [],
            unsavedIds: [],
            temporaryIds: ["CN-SZ:002610", "HK:100", "HK:1021", "CN-SZ:002602", "US:USO"],
            temporaryOnlyIds: ["CN-SZ:002610", "HK:100"],
            currentOnlyIds: [],
            retryableCount: 3,
            jobs: [],
          },
        })}
      />,
    );

    expect(screen.getByText(/已保存/)).toBeVisible();
    expect(screen.getByText(/先重新读取，再确认要恢复的标的/)).toBeVisible();
    expect(screen.getByText(/停止时的名单仅供查阅。先重新读取，再确认要恢复的标的/)).toBeVisible();
    expect(screen.queryByText(/无任务记录/)).not.toBeInTheDocument();
  });
});
