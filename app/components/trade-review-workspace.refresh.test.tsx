import "fake-indexeddb/auto";

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import type { MarketDataJob } from "../lib/storage/market-data-jobs";
import { loadMarketDataJobs, saveMarketDataJob } from "../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../lib/storage/sqlite-http-client";
import { saveImportedExecutions } from "../lib/storage/import-library";
import type { TradeExecution } from "../lib/trades/types";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { openLiveWorkspaceEntry } from "./test-support/live-workspace-entry";
import { TradeReviewWorkspace } from "./trade-review-workspace";

const refreshMocks = vi.hoisted(() => ({
  daily: vi.fn(),
  intraday: vi.fn(),
}));

const mockRecallRepository = vi.hoisted(() => ({
  documents: new Map<string, unknown>(),
}));

vi.mock("../lib/recall/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/recall/repository")>();
  return {
    ...actual,
    createRecallRepository: () => ({
      load: async (episodeId: string) => mockRecallRepository.documents.get(episodeId) ?? null,
      fetch: async (episodeId: string) => mockRecallRepository.documents.get(episodeId) ?? null,
      save: async (document: Record<string, unknown> & { episodeId: string; revision: number }) => {
        const saved = { ...document, revision: document.revision + 1 };
        mockRecallRepository.documents.set(document.episodeId, saved);
        return saved;
      },
    }),
  };
});

vi.mock("../lib/market/sync-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/market/sync-service")>();
  return {
    ...actual,
    syncMarketData: (...args: Parameters<typeof actual.syncMarketData>) =>
      refreshMocks.daily(...args),
  };
});

vi.mock("../lib/market/intraday-sync-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/market/intraday-sync-service")>();
  return {
    ...actual,
    syncIntradayMarketDataForRanges: (...args: Parameters<typeof actual.syncIntradayMarketDataForRanges>) =>
      refreshMocks.intraday(...args),
  };
});

vi.mock("../lib/instruments/resolve-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/instruments/resolve-service")>();
  return {
    ...actual,
    refreshInstrumentMetadata: vi.fn().mockResolvedValue(undefined),
  };
});

const initialFrame: DemoReplayFrame = {
  cursorIndex: 0,
  cursor: "2025-01-02T14:30:00.000Z",
  candles15m: [
    {
      time: "2025-01-02T14:30:00.000Z",
      open: 10,
      high: 10.2,
      low: 9.9,
      close: 10.1,
      volume: 1_000,
    },
  ],
  executions: [],
  canGoBack: false,
  canGoForward: false,
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function refreshExecution(): TradeExecution {
  return {
    id: "refresh-fixture-buy",
    source: { platform: "futu", row: 1, tradeNature: "live" },
    accountId: "refresh-account",
    accountLabel: "测试账户",
    instrument: {
      id: "US:REFRESH",
      symbol: "REFRESH",
      name: "刷新测试标的",
      market: "US",
      currency: "USD",
    },
    side: "buy",
    executedAt: "2025-01-02T14:30:00.000Z",
    quantity: "1",
    price: "10",
    fee: "0",
  };
}

function refreshExecutionFor(symbol: string): TradeExecution {
  const base = refreshExecution();
  return {
    ...base,
    id: `refresh-fixture-${symbol}`,
    instrument: {
      ...base.instrument,
      id: `US:${symbol}`,
      symbol,
      name: `刷新测试 ${symbol}`,
    },
  };
}

function calendarBoundaryExecution(): TradeExecution {
  const base = refreshExecution();
  return {
    ...base,
    id: "refresh-calendar-boundary",
    instrument: {
      ...base.instrument,
      id: "CN-SH:600111",
      symbol: "600111",
      name: "跨年日历测试标的",
      market: "CN-SH",
      currency: "CNY",
    },
    executedAt: "2026-12-29T01:30:00.000Z",
  };
}

function unfinishedJob(instrumentId: string, symbol: string): MarketDataJob {
  return {
    instrumentId,
    symbol,
    market: "US",
    requestedAt: "2026-09-15T00:00:00.000Z",
    status: "not-requested",
    intervals: [
      { interval: "1D", status: "not-requested" },
      { interval: "1h", status: "not-requested" },
    ],
  };
}

function validMetadataResponse(input: RequestInfo | URL) {
  if (!String(input).includes("/api/instruments/resolve")) {
    return Response.json({});
  }
  return Response.json({
    market: "US",
    symbol: "REFRESH",
    name: "刷新测试标的",
    assetType: "stock",
    source: "nasdaq",
    confidence: "official",
    resolvedAt: "2026-09-15T00:00:00.000Z",
  });
}

async function openDefaultStockRound(user: ReturnType<typeof userEvent.setup>) {
  const navigation = screen.getByRole("navigation", { name: "主导航" });
  await user.click(within(navigation).getByRole("button", { name: "交易库" }));
  const library = await screen.findByRole("region", { name: "交易库" });
  const stockTab = within(library).getByRole("tab", { name: "按标的浏览" });
  if (stockTab.getAttribute("aria-selected") !== "true") await user.click(stockTab);
  const stockToggle = within(library).getByRole("button", { name: /^(展开|收起).*交易回合（.+，.+）$/ });
  if (stockToggle.getAttribute("aria-expanded") !== "true") await user.click(stockToggle);
  await user.click(await within(library).findByRole("button", { name: /^打开.*第1次交易/ }));
  await act(async () => { await vi.dynamicImportSettled(); });
}

describe("TradeReviewWorkspace global refresh seam", () => {
  // Hydration can start React.lazy after the click has already settled.
  // Load the real modules before timing the interaction, without mounting them.
  beforeAll(async () => {
    await Promise.all([
      import("./recall/recall-workspace"),
    ]);
  });

  beforeEach(async () => {
    cleanup();
    vi.clearAllMocks();
    mockRecallRepository.documents.clear();
    window.localStorage.removeItem("trade-reviewer:market-data-jobs:v1");
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("trade-reviewer");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    saveImportedExecutions([refreshExecution()]);
    vi.stubGlobal("fetch", vi.fn(async (input) => validMetadataResponse(input)));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function openDataManagement() {
    const user = userEvent.setup();
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "数据" }));
    await screen.findByRole("region", { name: "数据管理" });
    return user;
  }

  function getDataManagement() {
    return screen.getByRole("region", { name: "数据管理" });
  }

  it("exposes the read-only TradingView migration preview from the independent settings page", async () => {
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    const user = await openDataManagement();
    await user.click(screen.getByRole("button", { name: "设置" }));
    const settings = await screen.findByRole("region", { name: "设置" }, { timeout: 10000 });
    expect(document.querySelector(".data-management-page [role=tabpanel]")).toBeNull();
    expect(within(settings).queryByRole("tablist")).toBeNull();
    const migrationPreview = await within(settings).findByRole("region", {
      name: "TradingView 账户迁移预览",
    });

    expect(within(migrationPreview).getByRole("button", { name: "读取只读预览" })).toBeVisible();
    expect(within(migrationPreview).queryByRole("button", { name: /提交迁移|回退|rollback|commit/i })).toBeNull();
  });

  it("cancels a running batch, persists a terminal job, and waits before the next batch", async () => {
    const providerGate = deferred<void>();
    const restoreGate = deferred<MarketDataJob>();
    const baseClient = createLegacySqliteClient();
    const persistedJobs: MarketDataJob[] = [];
    let holdRestore = true;
    const putMarketDataJob = vi.fn(async (job: MarketDataJob) => {
      persistedJobs.push(job);
      await baseClient.putMarketDataJob(job);
      if (holdRestore && job.status !== "syncing") {
        await restoreGate.promise;
      }
      return job;
    });
    const storageClient = {
      ...baseClient,
      putMarketDataJob,
    } as SqliteHttpClient;

    refreshMocks.daily.mockImplementation(
      async ({ signal }: { signal?: AbortSignal }) => {
        await providerGate.promise;
        if (signal?.aborted) throw signal.reason;
        return {
          source: "network" as const,
          status: "complete" as const,
          candles: [],
          requestedRanges: [],
        };
      },
    );
    refreshMocks.intraday.mockImplementation(
      async ({ signal }: { signal?: AbortSignal }) => {
        await providerGate.promise;
        if (signal?.aborted) throw signal.reason;
        return {
          source: "network" as const,
          status: "complete" as const,
          candles: [],
          coverage: [],
          requestedRanges: [],
        };
      },
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );

    const user = await openDataManagement();
    const updateButton = await screen.findByRole("button", {
      name: "更新全部数据",
    });
    await user.click(updateButton);
    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledOnce();
      expect(refreshMocks.intraday).toHaveBeenCalledOnce();
    });

    await user.click(
      screen.getByRole("button", { name: "取消全部行情更新" }),
    );
    providerGate.resolve();

    await waitFor(() =>
      expect(
        persistedJobs.some((job) => job.status !== "syncing"),
      ).toBe(true),
    );
    expect(updateButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消全部行情更新" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("正在核对保存结果，请稍候")).toBeVisible();
    expect(screen.queryByRole("progressbar", { name: "全部行情更新进度" })).toBeNull();
    const cancelledJob = persistedJobs.find((job) => job.status !== "syncing");
    expect(cancelledJob).toBeDefined();

    holdRestore = false;
    restoreGate.resolve(cancelledJob!);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /另起全量更新（\d+ 只）/ }),
      ).toBeEnabled(),
    );
    expect(screen.getAllByText(/已停止/).length).toBeGreaterThan(0);
    const stoppedDetails = screen.getByText("查看停止时的明细");
    expect(stoppedDetails.closest("details")).not.toHaveAttribute("open");
    await user.click(stoppedDetails);
    expect(screen.getByLabelText("未完成 1 个标的")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "重新读取名单" }),
    ).toBeEnabled();

    // jsdom has no native modal methods. Scope the shim to this dialog.
    const dialog = screen.getByLabelText("确认全量更新") as HTMLDialogElement;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    await user.click(screen.getByRole("button", { name: /另起全量更新（\d+ 只）/ }));
    expect(dialog.open).toBe(true);
    expect(refreshMocks.daily).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole("button", { name: "确认全量更新" }));
    expect(dialog.open).toBe(false);
    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledTimes(2);
      expect(refreshMocks.intraday).toHaveBeenCalledTimes(2);
    });
    await waitFor(() =>
      expect(persistedJobs.at(-1)?.status).toBe("complete"),
    );

    const terminalJobs = persistedJobs.filter((job) => job.status !== "syncing");
    expect(terminalJobs).toHaveLength(2);
    expect(terminalJobs.at(-1)?.status).toBe("complete");
    expect(
      screen.queryByRole("button", { name: "正在更新全部行情" }),
    ).not.toBeInTheDocument();
  });

  it("restores saved results and retry details without starting provider work", async () => {
    saveMarketDataJob({
      instrumentId: "US:REFRESH",
      symbol: "REFRESH",
      market: "US",
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "partial",
      intervals: [
        { interval: "1D", status: "complete" },
        {
          interval: "1h",
          status: "source-unavailable",
          message: "小时线源暂不可用",
          coverageStart: "2026-09-14T01:00:00.000Z",
          coverageEnd: "2026-09-15T01:00:00.000Z",
          error: {
            code: "source-unavailable",
            message: "小时线源暂不可用",
          },
        },
      ],
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    await openDataManagement();
    expect(await screen.findByText(/已保存的行情状态/)).toBeVisible();
    expect(screen.getByLabelText("更新完成 0 个标的")).toBeVisible();
    expect(screen.getByLabelText("部分可用 1 个标的")).toBeVisible();
    expect(screen.getByLabelText("更新失败 0 个标的")).toBeVisible();
    expect(screen.getByRole("button", { name: "重试全部 1 只" })).toBeVisible();
    expect(refreshMocks.daily).not.toHaveBeenCalled();
    expect(refreshMocks.intraday).not.toHaveBeenCalled();

    await userEvent.setup().click(
      screen.getByText("查看重试明细"),
    );
    expect(
      screen.getByTitle("北京时间 2026年09月15日 08:00:00"),
    ).toBeVisible();
    expect(
      screen.getByText(/2026-09-14T01:00:00.000Z 至 2026-09-15T01:00:00.000Z/),
    ).toBeVisible();
    expect(screen.getByText("2026-09-15")).toBeVisible();
    expect(screen.getByText("08:00:00")).toBeVisible();
    expect(screen.getByText(/小时线源暂不可用/)).toBeVisible();
    expect(screen.getByRole("button", { name: "重试全部 1 只" })).toBeEnabled();
    expect(refreshMocks.daily).not.toHaveBeenCalled();
    expect(refreshMocks.intraday).not.toHaveBeenCalled();
  });

  it("keeps a terminal job-write failure in recovery with an attempted-result message", async () => {
    const baseClient = createLegacySqliteClient();
    const writes: MarketDataJob[] = [];
    const storageClient = {
      ...baseClient,
      putMarketDataJob: vi.fn(async (job: MarketDataJob) => {
        writes.push(job);
        if (job.status !== "syncing") {
          throw new Error("terminal job write blocked");
        }
        return baseClient.putMarketDataJob(job);
      }),
    } as SqliteHttpClient;
    refreshMocks.daily.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      requestedRanges: [],
    });
    refreshMocks.intraday.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      coverage: [],
      requestedRanges: [],
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );

    const user = await openDataManagement();
    await user.click(await screen.findByRole("button", { name: "更新全部数据" }));
    await waitFor(() => expect(refreshMocks.daily).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled(),
    );

    expect(writes.map((job) => job.status)).toEqual(["syncing", "complete"]);
    expect(screen.getByLabelText("未完成 1 个标的")).toBeVisible();
    expect(screen.queryByText(/待重试/)).not.toBeInTheDocument();
    const unfinished = screen.getByText("查看记录");
    await user.click(unfinished);
    const details = unfinished.closest("details");
    expect(details).not.toBeNull();
    expect(within(details!).getByText("更新结果未保存")).toBeVisible();
    expect(within(details!).getByText(/更新状态未保存；日线明细未核实/)).toBeVisible();
    expect(within(details!).queryByText(/日线已保存/)).not.toBeInTheDocument();
    expect(within(details!).getByText(/已尝试，更新结果未保存，可恢复重试/)).toBeVisible();
    expect(within(details!).getByText(/最近尝试：\d{4}年/)).toBeVisible();
    expect(screen.getByRole("button", { name: "核对恢复范围" })).toBeEnabled();
  });

  it("retries only the displayed queue when its count matches the partial count but IDs differ", async () => {
    saveImportedExecutions(["MIXED", "LATEST", "FAILED", "PENDING"].map(refreshExecutionFor));
    saveMarketDataJob({
      ...unfinishedJob("US:MIXED", "MIXED"),
      status: "partial",
      intervals: [{ interval: "1D", status: "complete" }, { interval: "1h", status: "source-unavailable" }],
    });
    saveMarketDataJob({
      ...unfinishedJob("US:LATEST", "LATEST"),
      status: "latest-available",
      intervals: [{ interval: "1D", status: "latest-available" }],
    });
    saveMarketDataJob({
      ...unfinishedJob("US:FAILED", "FAILED"),
      status: "source-forbidden",
      intervals: [{ interval: "1D", status: "source-forbidden" }],
    });
    const providerGate = deferred<void>();
    refreshMocks.daily.mockImplementation(async () => {
      await providerGate.promise;
      return { source: "network", status: "complete", candles: [], requestedRanges: [] };
    });
    refreshMocks.intraday.mockResolvedValue({
      source: "network", status: "complete", candles: [], coverage: [], requestedRanges: [],
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );
    const user = await openDataManagement();
    expect(await screen.findByLabelText("部分可用 2 个标的")).toBeVisible();
    expect(screen.getByLabelText("更新失败 1 个标的")).toBeVisible();
    expect(screen.getByLabelText("未完成 1 个标的")).toBeVisible();
    const summary = screen.getByText("查看重试明细");
    await user.click(summary);
    const details = within(summary.closest("details")!);
    expect(details.getByText("US:MIXED")).toBeVisible();
    expect(details.getByText("US:FAILED")).toBeVisible();
    expect(details.queryByText("US:LATEST")).toBeNull();
    expect(details.queryByText("US:PENDING")).toBeNull();
    await user.click(screen.getByRole("button", { name: "重试全部 2 只" }));
    let refreshButton: HTMLElement;
    try {
      expect(screen.getByText(/本次重试 2 只/)).toBeVisible();
      refreshButton = screen.getByRole("button", { name: "正在更新行情" });
      expect(refreshButton).toBeDisabled();
      expect(screen.getByRole("button", { name: "取消本次行情更新" })).toBeEnabled();
      expect(screen.getByRole("progressbar", { name: "本次行情更新进度" })).toHaveAttribute("aria-valuemax", "2");
    } finally {
      providerGate.resolve();
    }
    await waitFor(() => {
      // Avoid repeated document-wide role queries while IndexedDB work is pending.
      expect(refreshButton).toBeEnabled();
      expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled();
    });
    for (const request of [refreshMocks.daily, refreshMocks.intraday]) {
      expect(request.mock.calls.map(([input]) => input.instrumentId).sort()).toEqual(["US:FAILED", "US:MIXED"]);
    }
  });

  it("refreshes the global saved summary after a single instrument update", async () => {
    const user = userEvent.setup();
    saveMarketDataJob({
      instrumentId: "US:REFRESH",
      symbol: "REFRESH",
      market: "US",
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "partial",
      intervals: [
        { interval: "1D", status: "complete" },
        {
          interval: "1h",
          status: "source-unavailable",
          message: "小时线源暂不可用",
          error: {
            code: "source-unavailable",
            message: "小时线源暂不可用",
          },
        },
      ],
    });
    refreshMocks.daily.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      requestedRanges: [],
    });
    refreshMocks.intraday.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      coverage: [],
      requestedRanges: [],
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    await openDataManagement();
    const dataManagement = getDataManagement();
    expect(await within(dataManagement).findByLabelText("部分可用 1 个标的")).toBeVisible();
    await openDefaultStockRound(user);
    await user.click(await screen.findByRole("button", { name: "行情数据详情" }));
    const marketDataDetails = await screen.findByRole("dialog", { name: "行情数据详情" });
    await user.click(within(marketDataDetails).getByRole("button", { name: "刷新行情数据" }));

    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledOnce();
      expect(refreshMocks.intraday).toHaveBeenCalledOnce();
    });
    const navigation = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "数据" }));
    const freshDataManagement = await screen.findByRole("region", { name: "数据管理" });
    await waitFor(() =>
      expect(within(freshDataManagement).getByLabelText("更新完成 1 个标的")).toBeVisible(),
    );
    expect(within(freshDataManagement).getByLabelText("部分可用 0 个标的")).toBeVisible();
    await openDefaultStockRound(user);
    await user.click(await screen.findByRole("button", { name: "行情数据详情" }));
    const refreshedDetails = await screen.findByRole("dialog", { name: "行情数据详情" });
    expect(within(refreshedDetails).getByRole("region", { name: "1h 行情详情" })).toBeVisible();
    expect(within(refreshedDetails).queryByRole("region", { name: "15m 行情详情" })).not.toBeInTheDocument();
    expect(screen.queryByText("待重试 0 个标的")).not.toBeInTheDocument();
  });

  it("persists a range-preparation failure and retries successfully after the calendar boundary is available", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2028-01-03T12:00:00.000Z"));
      saveImportedExecutions([calendarBoundaryExecution()]);
      refreshMocks.daily.mockResolvedValue({
        source: "network" as const,
        status: "complete" as const,
        candles: [],
        requestedRanges: [],
      });
      refreshMocks.intraday.mockResolvedValue({
        source: "network" as const,
        status: "complete" as const,
        candles: [],
        coverage: [],
        requestedRanges: [],
      });

      render(
        <TradeReviewWorkspace
          formalSimulationEntry
          homeLibraryEntry={openLiveWorkspaceEntry()}
          initialFrame={initialFrame}
          showDemo={false}
          storageClient={createLegacySqliteClient()}
        />,
      );

      const user = await openDataManagement();
      await user.click(await screen.findByRole("button", { name: "更新全部数据" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled(),
      );
      expect(refreshMocks.daily).not.toHaveBeenCalled();
      expect(refreshMocks.intraday).not.toHaveBeenCalled();
      const failed = loadMarketDataJobs().find((job) => job.instrumentId === "CN-SH:600111");
      expect(failed).toMatchObject({
        status: "error",
        error: {
          code: "calendar-out-of-range",
        },
        intervals: expect.arrayContaining([
          expect.objectContaining({ interval: "1D", status: "error" }),
        ]),
      });
      expect(failed?.requestedAt).toBe("2028-01-03T12:00:00.000Z");
      expect(screen.getByLabelText("更新失败 1 个标的")).toBeVisible();
      await user.click(screen.getByText("查看重试明细"));
      expect(screen.getAllByText(/CN-SH:600111/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/交易日历仅覆盖/)[0]).toBeVisible();

      vi.setSystemTime(new Date("2027-12-30T12:00:00.000Z"));
      await user.click(screen.getByRole("button", { name: "重试全部 1 只" }));
      await waitFor(() => expect(refreshMocks.daily).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled(),
      );
      expect(loadMarketDataJobs().find((job) => job.instrumentId === "CN-SH:600111")?.status).toBe("complete");
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes the global failure summary and details after a single hard failure", async () => {
    const user = userEvent.setup();
    saveMarketDataJob({
      instrumentId: "US:REFRESH",
      symbol: "REFRESH",
      market: "US",
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "complete",
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "complete" },
      ],
    });
    refreshMocks.daily.mockRejectedValue(new Error("日线服务不可用"));
    refreshMocks.intraday.mockResolvedValue({
      source: "network", status: "source-unavailable", candles: [], requestedRanges: [],
      coverage: [{ interval: "1h", requestedStart: "2025-01-02T00:00:00.000Z", requestedEnd: "2025-01-02T23:59:59.999Z", status: "partial", reason: "source-unavailable" }],
      error: { code: "source-unavailable", message: "小时线服务不可用" },
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    await openDataManagement();
    expect(await screen.findByLabelText("更新完成 1 个标的")).toBeVisible();
    await openDefaultStockRound(user);
    await screen.findByRole("button", { name: "行情数据详情" });
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));

    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledOnce();
      expect(refreshMocks.intraday).toHaveBeenCalledOnce();
    });
    await user.click(screen.getByRole("button", { name: "数据" }));
    await screen.findByRole("region", { name: "数据管理" });
    await waitFor(() =>
      expect(screen.getByLabelText("更新失败 1 个标的")).toBeVisible(),
    );
    expect(screen.getByLabelText("部分可用 0 个标的")).toBeVisible();
    expect(screen.getByRole("button", { name: "重试全部 1 只" })).toBeVisible();

    const summary = screen.getByText("查看重试明细");
    await user.click(summary);
    const globalFailureDetails = summary.closest("details");
    expect(globalFailureDetails).not.toBeNull();
    expect(within(globalFailureDetails!).getByText(/日线服务不可用/)).toBeVisible();
    expect(within(globalFailureDetails!).getByText(/小时线服务不可用/)).toBeVisible();
  });

  it("keeps a running global batch in control when a single refresh is requested", async () => {
    const user = userEvent.setup();
    const providerGate = deferred<void>();
    saveMarketDataJob({
      instrumentId: "US:REFRESH",
      symbol: "REFRESH",
      market: "US",
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "complete",
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "complete" },
      ],
    });
    refreshMocks.daily.mockImplementation(
      async ({ signal }: { signal?: AbortSignal }) => {
        await providerGate.promise;
        if (signal?.aborted) throw signal.reason;
        return {
          source: "network" as const,
          status: "complete" as const,
          candles: [],
          requestedRanges: [],
        };
      },
    );
    refreshMocks.intraday.mockImplementation(
      async ({ signal }: { signal?: AbortSignal }) => {
        await providerGate.promise;
        if (signal?.aborted) throw signal.reason;
        return {
          source: "network" as const,
          status: "complete" as const,
          candles: [],
          coverage: [],
          requestedRanges: [],
        };
      },
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    await openDataManagement();
    const globalRefresh = await screen.findByRole("button", {
      name: "更新全部数据",
    });
    await user.click(globalRefresh);
    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledOnce();
      expect(refreshMocks.intraday).toHaveBeenCalledOnce();
    });

    await openDefaultStockRound(user);
    await screen.findByRole("button", { name: "行情数据详情" });
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));

    expect(refreshMocks.daily).toHaveBeenCalledOnce();
    expect(refreshMocks.intraday).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await screen.findByRole("region", { name: "数据管理" });
    expect(
      screen.getByRole("button", { name: "正在更新全部行情" }),
    ).toBeDisabled();

    providerGate.resolve();
    await waitFor(
      () =>
        expect(
          screen.getByRole("button", { name: "更新全部数据" }),
        ).toBeEnabled(),
      { timeout: 5_000 },
    );
  });

  it("offers recovery for a saved snapshot with two unfinished instruments and requests only those two", async () => {
    const complete = refreshExecutionFor("COMPLETE");
    const pendingOne = refreshExecutionFor("PENDING1");
    const pendingTwo = refreshExecutionFor("PENDING2");
    saveImportedExecutions([complete, pendingOne, pendingTwo]);
    saveMarketDataJob({
      instrumentId: complete.instrument.id,
      symbol: complete.instrument.symbol,
      market: complete.instrument.market,
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "complete",
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "complete" },
      ],
    });
    saveMarketDataJob(unfinishedJob(pendingOne.instrument.id, pendingOne.instrument.symbol));
    saveMarketDataJob(unfinishedJob(pendingTwo.instrument.id, pendingTwo.instrument.symbol));
    refreshMocks.daily.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      requestedRanges: [],
    });
    refreshMocks.intraday.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      coverage: [],
      requestedRanges: [],
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    const user = await openDataManagement();
    expect(await screen.findByLabelText("未完成 2 个标的")).toBeVisible();
    const recover = screen.getByRole("button", { name: "核对恢复范围" });
    expect(recover).toBeEnabled();
    await user.click(recover);
    expect(refreshMocks.daily).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /恢复已核对的/ }));

    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledTimes(2);
      expect(refreshMocks.intraday).toHaveBeenCalledTimes(2);
    });
    expect(refreshMocks.daily.mock.calls.map(([input]) => input.instrumentId)).toEqual([
      pendingOne.instrument.id,
      pendingTwo.instrument.id,
    ]);
    expect(refreshMocks.intraday.mock.calls.map(([input]) => input.instrumentId)).toEqual([
      pendingOne.instrument.id,
      pendingTwo.instrument.id,
    ]);
  });

  it("shows and recovers an inventory instrument with no saved job", async () => {
    const complete = refreshExecutionFor("COMPLETE");
    const missing = refreshExecutionFor("MISSING");
    saveImportedExecutions([complete, missing]);
    saveMarketDataJob({
      instrumentId: complete.instrument.id,
      symbol: complete.instrument.symbol,
      market: complete.instrument.market,
      requestedAt: "2026-09-15T00:00:00.000Z",
      status: "complete",
      intervals: [
        { interval: "1D", status: "complete" },
        { interval: "1h", status: "complete" },
      ],
    });
    refreshMocks.daily.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      requestedRanges: [],
    });
    refreshMocks.intraday.mockResolvedValue({
      source: "network" as const,
      status: "complete" as const,
      candles: [],
      coverage: [],
      requestedRanges: [],
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={createLegacySqliteClient()}
      />,
    );

    const user = await openDataManagement();
    expect(await screen.findByLabelText("未完成 1 个标的")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "核对恢复范围" }));
    expect(refreshMocks.daily).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /恢复已核对的/ }));
    await waitFor(() => {
      expect(refreshMocks.daily).toHaveBeenCalledTimes(1);
      expect(refreshMocks.intraday).toHaveBeenCalledTimes(1);
    });
    expect(refreshMocks.daily).toHaveBeenCalledWith(
      expect.objectContaining({ instrumentId: missing.instrument.id }),
    );
  });
});
