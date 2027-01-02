import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EMPTY_GLOBAL_MARKET_REFRESH,
  GlobalMarketRefresh,
} from "./global-market-refresh";

afterEach(cleanup);

describe("GlobalMarketRefresh", () => {
  it("shows reviewed archived gaps in a collapsed, grouped disclosure", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 2,
          processed: 2,
          partial: 2,
          partialInstrumentIds: ["US:RUSS", "US:VGFC"],
          partialDetails: [
            {
              instrumentId: "US:RUSS",
              symbol: "RUSS",
              market: "US",
              requestedAt: "2027-01-02T03:00:00.000Z",
              intervals: [{
                interval: "1h",
                status: "partial",
                reason: "历史证券代码已无法查询",
                archive: {
                  category: "delisted-symbol",
                  reason: "历史行情接口返回 INVALID_SYMBOL",
                  reviewedAt: "2027-01-02T03:00:00.000Z",
                  keys: ["2016-08-08T13:30:00.000Z", "2016-08-08T14:30:00.000Z"],
                },
              }],
            },
            {
              instrumentId: "US:VGFC",
              symbol: "VGFC",
              market: "US",
              requestedAt: "2027-01-02T03:00:00.000Z",
              intervals: [{
                interval: "1D",
                status: "partial",
                reason: "历史价格缺口已核对",
                archive: {
                  category: "intraday-unavailable",
                  reason: "分时无可用记录且价格无法安全重建",
                  reviewedAt: "2027-01-02T03:00:00.000Z",
                  keys: ["2022-05-24"],
                },
              }],
            },
          ],
        }}
        onRefresh={vi.fn()}
      />,
    );

    const disclosure = screen.getByText("查看已归档缺口");
    expect(disclosure.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText(/已归档 2 只 · 3 个缺口，更新时跳过/)).toBeVisible();
    await user.click(disclosure);
    expect(screen.getByText("历史行情接口返回 INVALID_SYMBOL")).toBeVisible();
    expect(screen.getByText("分时无可用记录且价格无法安全重建")).toBeVisible();
    expect(screen.getByText("RUSS")).toBeVisible();
    expect(screen.getByText("VGFC")).toBeVisible();
    expect(screen.getAllByText(/2 个缺口/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/2016-08-08 09:30.*10:30 美东时间/)).toBeVisible();
    expect(screen.getByText(/1 个缺口.*2022-05-24/)).toBeVisible();
    expect(screen.getByText(/后续行情更新将跳过这些已归档缺口/)).toBeVisible();
  });

  it("keeps mixed retry actions while marking archived intervals as skipped", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 2,
          processed: 2,
          partial: 1,
          failed: 1,
          retryable: 1,
          partialInstrumentIds: ["US:WBAI"],
          retryableInstrumentIds: ["US:PLL"],
          partialDetails: [{
            instrumentId: "US:WBAI",
            symbol: "WBAI",
            market: "US",
            requestedAt: "2027-01-02T03:00:00.000Z",
            intervals: [{
              interval: "1D",
              status: "partial",
              reason: "历史证券代码已归档",
              archive: {
                category: "symbol-history",
                reason: "更名后原证券历史接口不再返回该日线",
                reviewedAt: "2027-01-02T03:00:00.000Z",
                keys: ["2014-07-16"],
              },
            }],
          }],
          failureDetails: [{
            instrumentId: "US:PLL",
            symbol: "PLL",
            market: "US",
            requestedAt: "2027-01-02T03:00:00.000Z",
            intervals: [{ interval: "1D", status: "error", reason: "网络暂时不可用" }],
          }],
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "重试队列中的 1 个标的" })).toBeEnabled();
    expect(screen.getByText(/已归档 1 只 · 1 个缺口，更新时跳过/)).toBeVisible();
    expect(screen.queryByText(/后续行情更新将跳过这些已归档缺口/)).not.toBeVisible();
    await user.click(screen.getByText("查看已归档缺口"));
    expect(screen.getByText(/后续行情更新将跳过这些已归档缺口/)).toBeVisible();
    expect(screen.getByText("收起")).toBeVisible();
  });

  it("requires a durable re-read before exposing a recovery execution range", async () => {
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    const confirm = vi.fn(async () => true);
    const legacyRecover = vi.fn();
    const recovery = {
      phase: "cancelled" as const,
      scopeKey: "scope-a",
      start,
      confirm,
      cancel: vi.fn(),
      exit: vi.fn(),
      snapshot: {
        scopeKey: "scope-a",
        readAt: "2026-12-26T09:00:00.000Z",
        jobVersion: "v1",
        taskIdentity: "tasks",
        ledgerIdentity: "ledger",
        inventoryIds: ["CN-SZ:002610"],
        unfinishedIds: ["CN-SZ:002610", "HK:100", "HK:1021", "US:ZM", "US:QQQ"],
        savedIds: ["CN-SZ:002610", "HK:100", "HK:1021", "US:ZM"],
        unsavedIds: ["US:QQQ"],
        temporaryIds: ["CN-SZ:002610", "HK:100", "HK:1021", "US:ZM", "US:QQQ", "US:USO"],
        temporaryOnlyIds: ["US:USO"],
        currentOnlyIds: ["US:QQQ"],
        jobs: [],
      },
    };

    render(
      <GlobalMarketRefresh
        instrumentCount={8}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, total: 8, cancelled: 8, unfinishedDetails: [] }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={legacyRecover}
        recovery={recovery}
      />,
    );

    expect(screen.getByText("已停止本次更新")).toBeVisible();
    expect(screen.getByText(/本次画面仅供查阅/)).toBeVisible();
    expect(screen.getByRole("button", { name: "重新读取名单" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /恢复已核对/ })).not.toBeInTheDocument();

    const disclosure = screen.getByText("查看停止时的明细");
    expect(disclosure.closest("details")).not.toHaveAttribute("open");
    await user.click(disclosure);
    expect(disclosure.closest("details")).toHaveAttribute("open");
    expect(start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "重新读取名单" }));
    expect(start).toHaveBeenCalledOnce();
    expect(legacyRecover).not.toHaveBeenCalled();
  });

  it("shows the verified saved range and starts only after explicit confirmation", async () => {
    const user = userEvent.setup();
    const confirm = vi.fn(async () => true);
    const recovery = {
      phase: "verified" as const,
      scopeKey: "scope-a",
      start: vi.fn(async () => undefined),
      confirm,
      cancel: vi.fn(),
      exit: vi.fn(),
      snapshot: {
        scopeKey: "scope-a",
        readAt: "2026-12-26T09:00:00.000Z",
        jobVersion: "v1",
        taskIdentity: "tasks",
        ledgerIdentity: "ledger",
        inventoryIds: [],
        unfinishedIds: ["CN-SZ:002610", "HK:100", "HK:1021", "US:ZM", "US:QQQ"],
        savedIds: ["CN-SZ:002610", "HK:1021", "US:ZM", "US:QQQ"],
        unsavedIds: ["HK:100"],
        temporaryIds: ["CN-SZ:002610", "HK:1021", "HK:101", "HK:1022"],
        temporaryOnlyIds: ["HK:101", "HK:1022"],
        currentOnlyIds: ["HK:100", "US:ZM", "US:QQQ"],
        jobs: [],
      },
    };
    render(
      <GlobalMarketRefresh
        instrumentCount={8}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, total: 8, cancelled: 1 }}
        onRefresh={vi.fn()}
        recovery={recovery}
      />,
    );

    expect(screen.getByText("已核实恢复范围")).toBeVisible();
    expect(screen.getByText(/重读名单确认 5 只未完成/)).toBeVisible();
    expect(screen.getByText(/排除（2）/).parentElement).toHaveTextContent("HK:101HK:1022");
    const confirmButton = screen.getByRole("button", { name: "恢复已核对的 5 只" });
    await user.click(confirmButton);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("keeps a failed or stale read recoverable without starting work", async () => {
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    const recovery = {
      phase: "stale" as const,
      scopeKey: "scope-a",
      error: "已保存的行情任务或当前账本已变化，请重新读取名单后再恢复。",
      start,
      confirm: vi.fn(async () => true),
      cancel: vi.fn(),
      exit: vi.fn(),
    };
    render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={EMPTY_GLOBAL_MARKET_REFRESH}
        onRefresh={vi.fn()}
        recovery={recovery}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("名单已变化，不能按旧范围恢复");
    expect(screen.getByRole("button", { name: "重试读取名单" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /恢复已核对/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试读取名单" }));
    expect(start).toHaveBeenCalledOnce();
  });

  it("exposes one update action with the snapshot scope in every idle view", async () => {
    const onRefresh = vi.fn();
    const user = userEvent.setup();

    render(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={EMPTY_GLOBAL_MARKET_REFRESH}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled();
    expect(screen.getByText("全部已导入 · 4 只")).toBeVisible();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更新全部数据" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("keeps the action disabled while showing progress and allows cancellation", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();

    render(
      <GlobalMarketRefresh
        instrumentCount={5}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          running: true,
          total: 5,
          completed: 2,
          processed: 2,
          active: 2,
          current: "腾讯控股",
        }}
        onRefresh={vi.fn()}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole("button", { name: "正在更新全部行情" })).toBeDisabled();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    expect(screen.getByText(/正在更新：腾讯控股/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消全部行情更新" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("offers the retry queue and reports cancelled work and new imports", async () => {
    const onRetryFailed = vi.fn();
    const user = userEvent.setup();

    render(
      <GlobalMarketRefresh
        instrumentCount={6}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 5,
          completed: 2,
          processed: 5,
          failed: 1,
          cancelled: 2,
          newlyImported: 1,
        }}
        onRefresh={vi.fn()}
        onRetryFailed={onRetryFailed}
      />,
    );

    expect(screen.getByText(/已取消/)).toBeVisible();
    expect(screen.getByText("本次取消了 2 个标的的更新任务。")).toBeVisible();
    expect(screen.getByText(/成功 2\/5；已处理 5\/5/)).toBeVisible();
    expect(screen.getByText(/新增 1 只股票/)).toBeVisible();
    await user.click(screen.getByText("查看待重试明细（1 个标的）"));
    expect(screen.getByText("同步状态写入后可查看待重试明细。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重试队列中的 1 个标的" }));
    expect(onRetryFailed).toHaveBeenCalledOnce();
  });

  it("states the saved object only when daily-save evidence accompanies an unfinished attempt", async () => {
    const user = userEvent.setup();

    render(
      <GlobalMarketRefresh
        instrumentCount={3}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 3,
          unfinishedInstrumentIds: ["CN-SZ:002602", "CN-SZ:000001", "CN-SZ:300750"],
          unfinishedDetails: [
            {
              instrumentId: "CN-SZ:002602",
              symbol: "002602",
              market: "CN-SZ",
              requestedAt: "2026-12-25T09:00:00.000Z",
              status: "syncing",
              reason: "更新状态写入返回 503",
              attemptedWithoutSave: true,
              dailySaved: true,
            },
            {
              instrumentId: "CN-SZ:000001",
              symbol: "000001",
              market: "CN-SZ",
              requestedAt: "2026-12-25T09:01:00.000Z",
              status: "syncing",
              reason: "更新状态写入失败，日线证据未返回",
              attemptedWithoutSave: true,
            },
            {
              instrumentId: "CN-SZ:300750",
              symbol: "300750",
              market: "CN-SZ",
              requestedAt: "",
              status: "not-requested",
              reason: "尚未开始",
              dailySaved: true,
            },
          ],
        }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看未完成明细（3 个标的）"));
    expect(screen.getByText(/002602 日线已保存，更新状态未确认/)).toBeVisible();
    expect(screen.getByText("日线已保存，更新状态未确认")).toBeVisible();
    expect(screen.getAllByText("可恢复未完成")).toHaveLength(2);
    expect(screen.getByText("保存对象：更新状态未保存；日线明细未核实")).toBeVisible();
    expect(screen.getAllByText("日线已保存，更新状态未确认")).toHaveLength(1);
  });

  it("keeps the result categories mutually exclusive when partial items are retryable", () => {
    render(
      <GlobalMarketRefresh
        instrumentCount={236}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 236,
          completed: 81,
          processed: 236,
          partial: 151,
          failed: 155,
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    // A partial result can be retryable, but it must remain in the usable
    // category. The failed category is the remaining four instruments; the
    // retry count is an independent action count and may overlap partial.
    expect(screen.getByLabelText("更新完成 81 个标的")).toBeVisible();
    expect(screen.getByLabelText("部分可用 151 个标的")).toBeVisible();
    expect(screen.getByLabelText("更新失败 4 个标的")).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText(/名单不全，暂时无法确认两组有多少相同标的/)).toBeVisible();
    expect(screen.getByText("待重试 155 个标的")).toBeVisible();
    expect(screen.getByText("查看待重试明细（155 个标的）")).toBeVisible();
    expect(screen.getByRole("button", { name: "重试队列中的 155 个标的" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector('[data-terminal-failure="true"]')).not.toBeInTheDocument();
  });

  it("promotes only current unfinished save or cancellation anomalies to recovery alerts", () => {
    const onRecoverUnfinished = vi.fn();
    render(
      <GlobalMarketRefresh
        instrumentCount={3}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 3,
          processed: 1,
          completed: 1,
          failed: 2,
          unfinishedDetails: [
            {
              instrumentId: "CN-SZ:002602",
              symbol: "002602",
              market: "CN-SZ",
              requestedAt: "2026-12-25T09:00:00.000Z",
              status: "syncing",
              reason: "更新状态写入返回 503",
              attemptedWithoutSave: true,
              dailySaved: true,
            },
            {
              instrumentId: "CN-SH:601689",
              symbol: "601689",
              market: "CN-SH",
              requestedAt: "2026-12-25T09:01:00.000Z",
              status: "not-requested",
              reason: "取消状态未保存",
              cancellationNotSaved: true,
            },
          ],
        }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={onRecoverUnfinished}
      />,
    );

    expect(screen.getByText(/002602 日线已保存，更新状态未确认/)).toBeVisible();
    expect(screen.getAllByText("取消状态未保存").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "恢复未完成行情" })).toHaveAttribute("data-alert", "true");
    expect(screen.getByLabelText("未完成行情明细")).toHaveAttribute("data-alert", "true");
    expect(document.querySelector('[data-terminal-failure="true"]')).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not infer an overlap from equal counts when identity sets are absent", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 4,
          processed: 4,
          completed: 0,
          partial: 2,
          failed: 2,
          retryable: 2,
          failureDetails: ["AAA", "BBB"].map(symbol => ({
            instrumentId: `US:${symbol}`,
            symbol,
            market: "US",
            requestedAt: "2026-12-24T09:00:00.000Z",
            intervals: [{ interval: "1D", status: "error", reason: "待重试" }],
          })),
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByText(/名单不全，暂时无法确认两组有多少相同标的/)).toBeVisible();
    await user.click(screen.getByText("查看待重试明细（2 个标的）"));
    expect(screen.getByText(/没有完整名单，不能仅凭数量判断两组是否相同/)).toBeVisible();
  });

  it("reports an identity-verified overlap and missing detail coverage separately", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 4,
          processed: 4,
          completed: 0,
          partial: 2,
          failed: 2,
          retryable: 2,
          retryableInstrumentIds: ["US:AAA", "US:BBB"],
          partialInstrumentIds: ["US:BBB", "US:CCC"],
          failureDetails: [{
            instrumentId: "US:AAA",
            symbol: "AAA",
            market: "US",
            requestedAt: "2026-12-24T09:00:00.000Z",
            intervals: [{ interval: "1D", status: "error", reason: "待重试" }],
          }],
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByText(/两组中有 1 个相同标的/)).toBeVisible();
    await user.click(screen.getByText("查看待重试明细（2 个标的）"));
    expect(screen.getByText(/已收到 1\/2 条待重试明细；其余 1 条原文暂未提供/)).toBeVisible();
  });

  it("keeps an empty, verified pair distinct from an unknown identity pair", () => {
    const { rerender } = render(
      <GlobalMarketRefresh
        instrumentCount={0}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 0,
          processed: 0,
          retryable: 0,
          partial: 0,
          retryableInstrumentIds: [],
          partialInstrumentIds: [],
        }}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.queryByText(/名单不全/)).not.toBeInTheDocument();

    rerender(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 4,
          processed: 4,
          partial: 2,
          retryable: 2,
          failureDetails: [],
        }}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/名单不全，暂时无法确认两组有多少相同标的/)).toBeVisible();
  });

  it("reports disjoint verified identities without inventing an overlap", () => {
    render(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 4,
          processed: 4,
          partial: 2,
          retryable: 2,
          retryableInstrumentIds: ["US:AAA", "US:BBB"],
          partialInstrumentIds: ["US:CCC", "US:DDD"],
        }}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/两组中有 0 个相同标的；待重试独有 2 个，部分可用独有 2 个/)).toBeVisible();
  });

  it("explains the 7/24 retry and partial-only split from saved interval evidence", async () => {
    const user = userEvent.setup();
    const retryableIds = Array.from({ length: 7 }, (_, index) => `CN-SZ:R${index + 1}`);
    const partialOnlyIds = Array.from({ length: 17 }, (_, index) => `CN-SZ:P${index + 1}`);
    const partialDetails = partialOnlyIds.map((instrumentId, index) => ({
      instrumentId,
      symbol: instrumentId.slice(-2),
      market: "CN-SZ",
      requestedAt: "2026-12-27T03:00:00.000Z",
      intervals: [{
        interval: "1h" as const,
        status: "partial" as const,
        reason: index < 15 ? `1 小时：仍缺 ${index + 1} 根，未通过核验或来源无记录` : "1 小时：仍有缺口",
      }],
    }));

    render(
      <GlobalMarketRefresh
        instrumentCount={238}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 238,
          processed: 238,
          completed: 214,
          partial: 24,
          failed: 0,
          retryable: 7,
          retryableInstrumentIds: retryableIds,
          partialInstrumentIds: [...retryableIds, ...partialOnlyIds],
          partialDetails,
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByText("待重试 7 个标的")).toBeVisible();
    expect(screen.getAllByText("其中 7 只行情部分可用，可查看受影响的周期与原因").length).toBeGreaterThan(0);
    expect(screen.getByText(/部分可用 24 只，7 只可重试，另 17 只暂不能重试/)).toBeVisible();
    expect(screen.getByRole("button", { name: "重试队列中的 7 个标的" })).toBeEnabled();

    await user.click(screen.getByText("查看各自独有标的（完整标识）"));
    expect(screen.getByText("CN-SZ:P1")).toBeVisible();
    expect(screen.getByText("1 小时 · 仍缺 1 根，未通过核验或来源无记录")).toBeVisible();
    expect(screen.getAllByText("1 小时 · 仍有缺口")).toHaveLength(2);
    expect(screen.getAllByRole("listitem")).toHaveLength(17);
  });

  it("keeps a partial-only saved item visible when the retry list is empty", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 1,
          processed: 1,
          partial: 1,
          retryable: 0,
          partialInstrumentIds: ["HK:7226"],
          partialDetails: [{
            instrumentId: "HK:7226",
            symbol: "7226",
            market: "HK",
            requestedAt: "2026-12-27T03:00:00.000Z",
            intervals: [{ interval: "1h", status: "partial", reason: "1 小时：仍有缺口" }],
          }],
        }}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/部分可用 1 只，当前待重试名单为 0 只/)).toBeVisible();
    await user.click(screen.getByText("查看各自独有标的（完整标识）"));
    expect(screen.getByText("HK:7226")).toBeVisible();
    expect(screen.getByText("1 小时 · 仍有缺口")).toBeVisible();
  });

  it("names each side's unique instruments when complete 119-item identities prove a 116-item overlap", async () => {
    const user = userEvent.setup();
    const retryableIds = Array.from({ length: 116 }, (_, index) => `CN-SZ:${String(index + 1).padStart(6, "0")}`)
      .concat(["CN-SZ:900001", "CN-SZ:900002", "CN-SZ:900003"]);
    const partialIds = retryableIds.slice(0, 116)
      .concat(["CN-SZ:800001", "CN-SZ:800002", "CN-SZ:800003"]);

    render(
      <GlobalMarketRefresh
        instrumentCount={119}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 119,
          processed: 119,
          completed: 0,
          partial: 119,
          failed: 0,
          retryable: 119,
          retryableInstrumentIds: retryableIds,
          partialInstrumentIds: partialIds,
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByText(/两组中有 116 个相同标的；待重试独有 3 个，部分可用独有 3 个/)).toBeVisible();
    await user.click(screen.getByText("查看各自独有标的（完整标识）"));
    expect(screen.getByText("CN-SZ:900001")).toBeVisible();
    expect(screen.getByText("CN-SZ:900002")).toBeVisible();
    expect(screen.getByText("CN-SZ:900003")).toBeVisible();
    expect(screen.getByText("CN-SZ:800001")).toBeVisible();
    expect(screen.getByText("CN-SZ:800002")).toBeVisible();
    expect(screen.getByText("CN-SZ:800003")).toBeVisible();
  });

  it("keeps both queue disclosures readable and their recovery actions available", async () => {
    const user = userEvent.setup();

    render(
      <GlobalMarketRefresh
        instrumentCount={4}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 4,
          processed: 2,
          completed: 2,
          retryable: 2,
          failed: 2,
          failureDetails: [
            {
              instrumentId: "CN-SZ:512400",
              symbol: "512400",
              market: "CN-SZ",
              requestedAt: "2026-12-24T09:00:00.000Z",
              intervals: [{
                interval: "1D",
                status: "error",
                reason: "行情源暂不可用，稍后可重试。",
              }],
            },
            {
              instrumentId: "CN-SH:601001",
              symbol: "601001",
              market: "CN-SH",
              requestedAt: "2026-12-24T09:00:00.000Z",
              intervals: [{
                interval: "1h",
                status: "source-rate-limited",
                reason: "限流或网络异常，请稍后重试。",
              }],
            },
          ],
          unfinishedDetails: [
            {
              instrumentId: "CN-SZ:002602",
              symbol: "002602",
              market: "CN-SZ",
              requestedAt: "2026-12-24T09:00:00.000Z",
              status: "syncing",
              reason: "取消状态未保存，原有行情缓存已保留。",
              cancellationNotSaved: true,
            },
            {
              instrumentId: "CN-SH:601689",
              symbol: "601689",
              market: "CN-SH",
              requestedAt: "",
              status: "not-requested",
              reason: "尚未记录行情更新任务",
            },
          ],
          unfinishedInstrumentIds: ["CN-SZ:002602", "CN-SH:601689"],
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看待重试明细（2 个标的）"));
    await user.click(screen.getByText(/查看未完成明细（2 个标的）/));

    expect(screen.getByText("512400")).toBeVisible();
    expect(screen.getByText("601001")).toBeVisible();
    expect(screen.getByText("002602")).toBeVisible();
    expect(screen.getByText("601689")).toBeVisible();
    expect(screen.getByText(/限流或网络异常，请稍后重试/)).toBeVisible();
    expect(screen.getByText("取消状态未保存，原有行情缓存已保留。")).toBeVisible();
    expect(screen.getByRole("button", { name: "重试队列中的 2 个标的" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "恢复未完成行情" })).toBeEnabled();
  });

  it("filters three available details while keeping all five retry targets", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={5}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 5,
          processed: 5,
          completed: 0,
          failed: 5,
          retryable: 5,
          failureDetails: ["000001", "600000", "300750"].map((symbol) => ({
            instrumentId: `CN:${symbol}`,
            symbol,
            market: symbol.startsWith("6") ? "CN-SH" : "CN-SZ",
            requestedAt: "2026-12-24T09:00:00.000Z",
            intervals: [{ interval: "1D", status: "error", reason: "待重试" }],
          })),
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看待重试明细（5 个标的）"));
    const filter = screen.getByRole("searchbox", { name: "按代码查找待重试明细" });
    expect(screen.getByText("仅筛选明细展示。重试按钮范围仍为全部 5 个标的。"))
      .toBeVisible();
    await user.type(filter, "600000");
    expect(screen.getByText("600000")).toBeVisible();
    expect(screen.queryByText("000001")).not.toBeInTheDocument();
    expect(screen.queryByText("300750")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试队列中的 5 个标的" })).toBeEnabled();

    const clear = screen.getByRole("button", { name: "清空待重试明细筛选" });
    await user.click(clear);
    expect(filter).toHaveFocus();
    expect(screen.getByText("000001")).toBeVisible();
    expect(screen.getByText("300750")).toBeVisible();
  });

  it("summarizes long retry errors and reveals one selected original without a tab trap", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={119}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 119,
          processed: 119,
          failed: 119,
          retryable: 119,
          failureDetails: ["ZM", "USO", "QQQ"].map((symbol) => ({
            instrumentId: `US:${symbol}`,
            symbol,
            market: "US",
            requestedAt: "2026-12-24T09:00:00.000Z",
            intervals: [
              {
                interval: "1h" as const,
                status: "source-unavailable" as const,
                coverageStart: "2024-11-27T16:07:00.000Z",
                coverageEnd: "2024-12-04T20:30:00.000Z",
                reason: "行情源暂不可用；原始供应商响应包含很长的诊断文本，必须保持原文可查。2024-11-29T17:30:00.001Z 至 2024-12-02T14:29:59.999Z、2024-12-02T20:30:00.001Z 至 2024-12-03T14:29:59.999Z",
              },
              {
                interval: "1D" as const,
                status: "source-rate-limited" as const,
                reason: "稍后重试",
              },
            ],
          })),
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看待重试明细（119 个标的）"));
    expect(screen.getAllByText(/个周期受影响/)).toHaveLength(3);
    expect(screen.queryByText(/2024-11-27T16:07:00.000Z/)).not.toBeInTheDocument();
    expect(screen.queryByText(/完整原文/)).not.toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "按代码查找待重试明细" }), "ZM");
    const rawSummary = screen.getByText("查看 ZM 的完整原文");
    expect(rawSummary).toBeVisible();
    expect(screen.getAllByRole("button", { name: /重试队列中的 119/ })).toHaveLength(1);
    expect(rawSummary.closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/2024-11-27T16:07:00.000Z/)).toBeVisible();
    expect(screen.getByText(/原始供应商响应包含很长的诊断文本/)).toBeVisible();
    const original = screen.getByRole("region", { name: /US:ZM 原文/ });
    const ranges = "2024-11-29T17:30:00.001Z 至 2024-12-02T14:29:59.999Z、2024-12-02T20:30:00.001Z 至 2024-12-03T14:29:59.999Z";
    expect(original).toHaveTextContent("2024 年 · UTC");
    expect(original).toHaveTextContent("11-29 17:30:00.001 → 12-02 14:29:59.999");
    await user.click(screen.getByRole("button", { name: "逐字原文" }));
    expect(screen.getByRole("region", { name: /US:ZM 原文/ }).textContent).toContain(ranges);
    await user.click(screen.getByRole("button", { name: "复制完整原文" }));
    expect(await navigator.clipboard.readText()).toContain(ranges);
    expect(screen.getByText("已复制")).toBeVisible();

    await user.clear(screen.getByRole("searchbox", { name: "按代码查找待重试明细" }));
    expect(screen.queryByText(/2024-11-27T16:07:00.000Z/)).not.toBeInTheDocument();
    expect(screen.queryByText("查看 ZM 的完整原文")).not.toBeInTheDocument();
  });

  it("opens long-queue originals by row or one keyboard list stop without 119 tab stops", async () => {
    const user = userEvent.setup();
    const failures = Array.from({ length: 119 }, (_, index) => {
      const symbol = index === 0 ? "ZM" : `US${index}`;
      return {
        instrumentId: `US:${symbol}`,
        symbol,
        market: "US",
        requestedAt: "2026-12-24T09:00:00.000Z",
        intervals: [{
          interval: "1D" as const,
          status: "source-unavailable" as const,
          reason: `${symbol} 原始供应商响应`,
        }],
      };
    });
    const unfinished = Array.from({ length: 5 }, (_, index) => ({
      instrumentId: `US:PENDING${index}`,
      symbol: `PENDING${index}`,
      market: "US",
      requestedAt: "2026-12-24T09:00:00.000Z",
      status: "syncing" as const,
      reason: `PENDING${index} 原始尝试记录`,
    }));

    render(
      <GlobalMarketRefresh
        instrumentCount={124}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 124,
          processed: 119,
          failed: 119,
          retryable: 119,
          unfinishedDetails: unfinished,
          failureDetails: failures,
        }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看待重试明细（119 个标的）"));
    const retryList = screen.getByRole("listbox", { name: /待重试明细列表/ });
    expect(retryList).toHaveAttribute("tabindex", "0");
    expect(screen.getAllByRole("option")).toHaveLength(124);
    expect(screen.getAllByRole("option").every(option => !option.hasAttribute("tabindex"))).toBe(true);

    await user.click(screen.getByRole("option", { name: /^ZM/ }));
    expect(screen.getByRole("region", { name: /US:ZM 原文/ })).toHaveTextContent("行情源暂不可用");
    expect(screen.getByText(/ZM 原始供应商响应/)).toBeVisible();
    await user.click(screen.getByText("查看 ZM 的完整原文"));
    expect(screen.queryByText(/ZM 原始供应商响应/)).not.toBeVisible();
    await user.click(screen.getByRole("option", { name: /^ZM/ }));
    expect(screen.getByText(/ZM 原始供应商响应/)).toBeVisible();

    retryList.focus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByText(/US1 原始供应商响应/)).toBeVisible();

    await user.click(screen.getByText("查看未完成明细（5 个标的）"));
    const unfinishedList = screen.getByRole("listbox", { name: /未完成明细列表/ });
    unfinishedList.focus();
    await user.keyboard("{End}{Enter}");
    expect(screen.getByText("PENDING4 原始尝试记录")).toBeVisible();
  });

  it("keeps long unfinished history summarized and exposes the selected original", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={5}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 5,
          unfinishedInstrumentIds: ["US:USO", "US:USOL", "US:SPY"],
          unfinishedDetails: ["USO", "USOL", "SPY"].map((symbol) => ({
            instrumentId: `US:${symbol}`,
            symbol,
            market: "US",
            requestedAt: "2026-12-24T09:00:00.000Z",
            status: "syncing" as const,
            reason: "上次未结束，原始服务响应很长，保留完整记录供恢复核对。",
          })),
        }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看未完成明细（5 个标的）"));
    expect(screen.getByText("仅筛选明细展示。恢复范围以重新读取后核对的名单为准。")).toBeVisible();
    expect(screen.getByText(/选择一行查看尝试记录/)).toBeVisible();
    expect(screen.queryByText(/原始服务响应很长/)).not.toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "按代码查找未完成明细" }), "USO");
    expect(screen.queryByText("查看 USO 的完整原文")).not.toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "按代码查找未完成明细" });
    await user.clear(search);
    await user.type(search, "us:uso");
    expect(screen.getByText("查看 USO 的完整原文").closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/原始服务响应很长，保留完整记录供恢复核对/)).toBeVisible();
  });

  it("keeps short unfinished queues compact and labels historical attempts separately", async () => {
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 2,
          unfinishedInstrumentIds: ["CN:002602", "CN:601689"],
          unfinishedDetails: [
            {
              instrumentId: "CN:002602",
              symbol: "002602",
              market: "CN-SZ",
              requestedAt: "2026-12-24T09:00:00.000Z",
              status: "syncing",
              reason: "上次未结束",
            },
            {
              instrumentId: "CN:601689",
              symbol: "601689",
              market: "CN-SH",
              requestedAt: "",
              status: "not-requested",
              reason: "尚未开始",
            },
          ],
        }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    await user.click(screen.getByText("查看未完成明细（2 个标的）"));
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByText("历史尝试：2026年12月24日 17:00:00")).toBeVisible();
    expect(screen.getByText("历史尝试：无记录")).toBeVisible();
    expect(screen.getByRole("button", { name: "恢复未完成行情" })).toBeEnabled();
  });

  it("keeps unfinished items separate and exposes explicit recovery", async () => {
    const onRecoverUnfinished = vi.fn();
    const user = userEvent.setup();
    render(
      <GlobalMarketRefresh
        instrumentCount={3}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 3,
          processed: 1,
          completed: 1,
          partial: 0,
          failed: 0,
          unfinishedInstrumentIds: ["US:PENDING1", "US:PENDING2"],
          unfinishedDetails: [
            {
              instrumentId: "US:PENDING1",
              symbol: "PENDING1",
              market: "US",
              requestedAt: "2026-09-15T00:00:00.000Z",
              status: "syncing",
              reason: "上次未结束，可重新尝试",
            },
            {
              instrumentId: "US:PENDING2",
              symbol: "PENDING2",
              market: "US",
              requestedAt: "",
              status: "not-requested",
              reason: "尚未记录行情更新任务",
            },
          ],
        }}
        onRefresh={vi.fn()}
        onRecoverUnfinished={onRecoverUnfinished}
      />,
    );

    expect(screen.getByLabelText("未完成 2 个标的")).toBeVisible();
    const unfinishedSummary = screen.getByText("查看未完成明细（2 个标的）");
    expect(unfinishedSummary.closest("details")).not.toHaveAttribute("open");
    await user.click(unfinishedSummary);
    expect(unfinishedSummary.closest("details")).toHaveAttribute("open");
    expect(screen.getByText("PENDING1")).toBeVisible();
    expect(screen.getAllByText("上次未结束，可重新尝试")[0]).toBeVisible();
    await user.click(screen.getByRole("button", { name: "恢复未完成行情" }));
    expect(onRecoverUnfinished).toHaveBeenCalledOnce();
  });

  it("keeps the retry queue before recovery details and exposes pre-read waiting", () => {
    const state = {
      ...EMPTY_GLOBAL_MARKET_REFRESH,
      preparing: true,
      total: 2,
      retryable: 1,
      unfinishedInstrumentIds: ["US:PENDING"],
      unfinishedDetails: [{
        instrumentId: "US:PENDING",
        symbol: "PENDING",
        market: "US",
        requestedAt: "",
        status: "syncing" as const,
        reason: "上次未结束，可重新尝试",
      }],
    };
    const { rerender } = render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={state}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );

    expect(screen.getByText("正在读取已保存的行情更新任务状态…")).toBeVisible();
    expect(screen.getByRole("button", { name: /重试队列中的/ })).toBeDisabled();
    const recover = screen.getByRole("button", { name: "恢复未完成行情" });
    recover.focus();
    expect(recover).toHaveAttribute("aria-disabled", "true");
    expect(recover).toHaveFocus();
    // A failed pre-read clears preparation without replacing the recovery
    // control, so the user can retry without focus falling back to BODY.
    rerender(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{ ...state, preparing: false }}
        onRefresh={vi.fn()}
        onRetryFailed={vi.fn()}
        onRecoverUnfinished={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "恢复未完成行情" })).toHaveFocus();
    const queues = [...document.querySelectorAll("details[data-queue]")];
    expect(queues.map((queue) => queue.getAttribute("data-queue"))).toEqual([
      "retry",
      "unfinished",
    ]);
  });

  it("returns mouse cancellation focus to the queue action that started the run", async () => {
    const onRetryFailed = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, total: 1, retryable: 1 }}
        onRefresh={vi.fn()}
        onRetryFailed={onRetryFailed}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole("button", { name: "重试队列中的 1 个标的" }));
    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, running: true, total: 1 }}
        onRefresh={vi.fn()}
        onRetryFailed={onRetryFailed}
        onCancel={onCancel}
      />,
    );
    const cancel = screen.getByRole("button", { name: "取消全部行情更新" });
    expect(cancel).toHaveFocus();
    await user.click(cancel);
    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, total: 1, retryable: 1, cancelled: 1 }}
        onRefresh={vi.fn()}
        onRetryFailed={onRetryFailed}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole("button", { name: "重试队列中的 1 个标的" })).toHaveFocus();
  });

  it("keeps keyboard refresh focus on a visible action across running and cancellation", async () => {
    const onRefresh = vi.fn();
    const onCancel = vi.fn();
    const onRetryFailed = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH }}
        onRefresh={onRefresh}
        onCancel={onCancel}
        onRetryFailed={onRetryFailed}
      />,
    );

    const refresh = screen.getByRole("button", { name: "更新全部数据" });
    refresh.focus();
    await user.keyboard("{Enter}");
    expect(onRefresh).toHaveBeenCalledOnce();

    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, running: true, total: 1 }}
        onRefresh={onRefresh}
        onCancel={onCancel}
        onRetryFailed={onRetryFailed}
      />,
    );
    const cancel = screen.getByRole("button", { name: "取消全部行情更新" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel, { detail: 0 });
    expect(onCancel).toHaveBeenCalledOnce();

    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 1,
          processed: 0,
          failed: 1,
          retryable: 1,
        }}
        onRefresh={onRefresh}
        onCancel={onCancel}
        onRetryFailed={onRetryFailed}
      />,
    );
    const retry = screen.getByRole("button", { name: "重试队列中的 1 个标的" });
    expect(retry).toHaveFocus();
    fireEvent.click(retry, { detail: 0 });
    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, running: true, total: 1 }}
        onRefresh={onRefresh}
        onCancel={onCancel}
        onRetryFailed={onRetryFailed}
      />,
    );
    expect(screen.getByRole("button", { name: "取消全部行情更新" })).toHaveFocus();

    rerender(
      <GlobalMarketRefresh
        instrumentCount={1}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 1,
          processed: 1,
          completed: 1,
        }}
        onRefresh={onRefresh}
        onCancel={onCancel}
        onRetryFailed={onRetryFailed}
      />,
    );
    expect(screen.getByRole("button", { name: "更新全部数据" })).toHaveFocus();
  });

  it("moves keyboard recovery to the visible cancellation action", async () => {
    const onRecoverUnfinished = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 1,
          processed: 0,
          unfinishedInstrumentIds: ["US:PENDING"],
          unfinishedDetails: [{
            instrumentId: "US:PENDING",
            symbol: "PENDING",
            market: "US",
            requestedAt: "",
            status: "syncing",
            reason: "上次未结束，可重新尝试",
          }],
        }}
        onRefresh={vi.fn()}
        onCancel={onCancel}
        onRecoverUnfinished={onRecoverUnfinished}
      />,
    );

    fireEvent.click(screen.getByText("查看未完成明细（1 个标的）"));
    const recover = screen.getByRole("button", { name: "恢复未完成行情" });
    recover.focus();
    fireEvent.click(recover, { detail: 0 });
    expect(onRecoverUnfinished).toHaveBeenCalledOnce();
    rerender(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, running: true, total: 1 }}
        onRefresh={vi.fn()}
        onCancel={onCancel}
        onRecoverUnfinished={onRecoverUnfinished}
      />,
    );
    const cancel = screen.getByRole("button", { name: "取消本次行情更新" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel, { detail: 0 });
    expect(onCancel).toHaveBeenCalledOnce();
    rerender(
      <GlobalMarketRefresh
        instrumentCount={2}
        state={{
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 2,
          processed: 1,
          failed: 1,
          cancelled: 1,
          restored: true,
          retryable: 1,
          unfinishedInstrumentIds: ["US:PENDING"],
          unfinishedDetails: [{
            instrumentId: "US:PENDING",
            symbol: "PENDING",
            market: "US",
            requestedAt: "",
            status: "syncing",
            reason: "上次未结束，可重新尝试",
          }],
        }}
        onRefresh={vi.fn()}
        onCancel={onCancel}
        onRetryFailed={vi.fn()}
        onRecoverUnfinished={onRecoverUnfinished}
      />,
    );
    expect(screen.getByRole("button", { name: "恢复未完成行情" })).toHaveFocus();
    expect(screen.getByLabelText("未完成行情明细")).toHaveAttribute("open");
    expect(screen.getByLabelText("待重试行情明细")).not.toHaveAttribute("open");
    expect(screen.getByText(/本次更新已取消.*1 个标的.*已读取 1\/2/)).toBeVisible();
  });

  it("does not steal focus after a keyboard action when the user moved elsewhere", async () => {
    const onRefresh = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <button type="button">其他控件</button>
        <GlobalMarketRefresh
          instrumentCount={1}
          state={{ ...EMPTY_GLOBAL_MARKET_REFRESH }}
          onRefresh={onRefresh}
          onCancel={onCancel}
        />
      </>,
    );

    const refresh = screen.getByRole("button", { name: "更新全部数据" });
    refresh.focus();
    await user.keyboard("{Enter}");
    rerender(
      <>
        <button type="button">其他控件</button>
        <GlobalMarketRefresh
          instrumentCount={1}
          state={{ ...EMPTY_GLOBAL_MARKET_REFRESH, running: true, total: 1 }}
          onRefresh={onRefresh}
          onCancel={onCancel}
        />
      </>,
    );
    const cancel = screen.getByRole("button", { name: "取消全部行情更新" });
    cancel.focus();
    await user.keyboard("{Enter}");
    const outside = screen.getByRole("button", { name: "其他控件" });
    outside.focus();

    rerender(
      <>
        <button type="button">其他控件</button>
        <GlobalMarketRefresh
          instrumentCount={1}
          state={{ ...EMPTY_GLOBAL_MARKET_REFRESH }}
          onRefresh={onRefresh}
          onCancel={onCancel}
        />
      </>,
    );
    expect(outside).toHaveFocus();
  });
});
