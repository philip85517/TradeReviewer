import { csv } from "../lib/import/__fixtures__/tradingview";
import "fake-indexeddb/auto";

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { EnrichedImportResult } from "../lib/import/enrich-import";
import type { StatementParseResult } from "../lib/import/contracts";
import { fingerprintBytes } from "../lib/import/file-fingerprint";
import { parseTradingViewSimulationCsv } from "../lib/import/tradingview-simulation";
import * as intradaySync from "../lib/market/intraday-sync-service";
import * as marketDataService from "../lib/market/market-data-service";
import { requiredMarketDataRange } from "../lib/market/sync-range";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import {
  loadImportedExecutions,
  saveImportedExecutions,
} from "../lib/storage/import-library";
import { exportLegacyBrowserState } from "../lib/storage/browser-state-export";
import type { StoredInstrument, StorageMigrationStatus } from "../lib/storage/sqlite-contracts";
import { loadImportHistory } from "../lib/storage/import-history";
import { loadMarketDataJobs } from "../lib/storage/market-data-jobs";
import { IndexedDbMarketDataRepository } from "../lib/storage/legacy-indexeddb/indexeddb-market-data-repository";
import { buildTradeEpisodes } from "../lib/trades/episodes";
import type { TradeExecution } from "../lib/trades/types";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import { ToastProvider } from "./ui/toast-provider";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { UnexpectedDashboard } from "./test-support/unexpected-dashboard";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { openLiveWorkspaceEntry } from "./test-support/live-workspace-entry";

const mockSqliteClient = vi.hoisted(() => ({ current: undefined as unknown }));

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

vi.mock("../lib/storage/sqlite-http-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/storage/sqlite-http-client")>()),
  createSqliteHttpClient: () => mockSqliteClient.current,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function expectOnlyLocalRoomFetches() {
  const unexpectedRequests = vi.mocked(fetch).mock.calls.filter(([input, init]) => {
    const path = String(input);
    if (path !== "/api/strategy" && path !== "/api/fx" && path !== "/api/trading-room/fx" && path !== "/api/trading-room/reference-capital" && path !== "/api/storage/recall/summaries") return true;
    const requestInit = (init ?? {}) as RequestInit;
    const method = requestInit.method?.toUpperCase() ?? "GET";
    return requestInit.cache !== "no-store" || method !== "GET";
  });
  expect(unexpectedRequests).toEqual([]);
}

function rejectNextDemoReplayRequest() {
  const fetchMock = vi.mocked(fetch);
  const fallback = fetchMock.getMockImplementation();
  let rejected = false;
  fetchMock.mockImplementation(async (input, init) => {
    const path = String(input);
    if (!rejected && path.startsWith("/api/demo-replay?")) {
      rejected = true;
      throw new Error("offline");
    }
    return fallback ? fallback(input, init) : Response.json({});
  });
}

const {
  mockDispatcher,
  mockEnrichment,
  mockMarketDataSync,
} = vi.hoisted(() => ({
  mockDispatcher: vi.fn(),
  mockEnrichment: vi.fn(),
  mockMarketDataSync: vi.fn(),
}));

vi.mock("../lib/import/dispatcher", () => ({
  parseBrokerStatement: mockDispatcher,
}));

vi.mock("../lib/import/enrich-import", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/import/enrich-import")>()),
  enrichStatementImport: mockEnrichment,
}));

vi.mock("../lib/market/sync-service", () => ({
  syncMarketData: mockMarketDataSync,
}));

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
  canGoForward: true,
};

const nextFrame: DemoReplayFrame = {
  ...initialFrame,
  cursorIndex: 1,
  cursor: "2025-01-02T14:45:00.000Z",
  candles15m: [
    ...initialFrame.candles15m,
    {
      time: "2025-01-02T14:45:00.000Z",
      open: 10.1,
      high: 10.5,
      low: 10,
      close: 10.4,
      volume: 1_200,
    },
  ],
  canGoBack: true,
};

const cmsExecution: TradeExecution = {
  id: "cms:fixture:7",
  source: {
    platform: "china-merchants",
    page: 2,
    row: 7,
    sourceOrder: 3,
    timePrecision: "date-only",
    fileName: "招商证券.pdf",
    fileFingerprint: "cms-fixture",
    sourceTimestampText: "2026-03-01",
    sourceTimezone: "Asia/Shanghai",
  },
  accountId: "cms:account-1",
  accountLabel: "招商证券 · 账户 1",
  instrument: {
    id: "CN-SH:600938",
    symbol: "600938",
    name: "名称待行情源补充",
    market: "CN-SH",
    currency: "CNY",
  },
  side: "buy",
  executedAt: "2026-03-01T07:00:00.000Z",
  quantity: "100",
  price: "15.20",
  fee: "5",
};

const cmsUnresolvedExecution: TradeExecution = {
  ...cmsExecution,
  id: "cms:fixture:8",
  source: {
    ...cmsExecution.source,
    row: 8,
    sourceOrder: 4,
  },
  instrument: {
    id: "HK:99999",
    symbol: "99999",
    name: "名称待行情源补充",
    market: "HK",
    currency: "HKD",
  },
};

const cmsParsedResult: StatementParseResult = {
  broker: "china-merchants",
  records: [cmsExecution, cmsUnresolvedExecution],
  candidates: [
    {
      market: "CN-SH",
      symbol: "600938",
      sourceAssetType: "unknown",
    },
    {
      market: "HK",
      symbol: "99999",
      sourceAssetType: "unknown",
    },
  ],
  exclusions: [],
  diagnostics: [],
  blocked: false,
};

const cmsEnrichedResult: EnrichedImportResult = {
  broker: "china-merchants",
  importable: [
    {
      ...cmsExecution,
      instrument: {
        ...cmsExecution.instrument,
        name: "中国海油",
      },
    },
  ],
  unresolved: [],
  exclusions: [],
  diagnostics: [],
  cacheHits: 0,
};

// The legacy fixture replaces the entire instrument list on each merge and
// always reports an unmigrated database. Model SQLite upserts and the migration
// receipt separately so remounts read the committed names and original fills.
async function createInstrumentStorageFixture() {
  const client = createLegacySqliteClient();
  const instruments = new Map<string, StoredInstrument>();
  let migration: StorageMigrationStatus = null;
  const mergeExecutions = vi.fn<typeof client.mergeExecutions>(async (input) => {
    const report = await client.mergeExecutions(input);
    for (const row of input.instruments ?? []) {
      instruments.set(row.id, { ...instruments.get(row.id), ...row });
    }
    return report;
  });
  const storage = {
    ...client,
    async migrate(payload: Parameters<typeof client.migrate>[0]) {
      migration = await client.migrate(payload);
      for (const row of payload.instruments) instruments.set(row.id, row);
      return migration;
    },
    async getBootstrap() {
      const data = await client.getBootstrap();
      if (!migration) return data;
      // sqlite-store.readExecutionRow joins the canonical name by instrument ID.
      const executions = data.executions.map(row => ({
        ...row,
        instrument: { ...row.instrument, name: instruments.get(row.instrument.id)!.name },
      }));
      return { ...data, migration, executions, instruments: [...instruments.values()] };
    },
    mergeExecutions,
  };
  // Demo entry does not migrate browser storage. Seed the canonical SQLite fixture first.
  const seed = await exportLegacyBrowserState({ excludeDemo: true });
  if (!seed) throw new Error("Missing import fixture");
  await storage.migrate(seed);
  mockSqliteClient.current = storage;
  return storage;
}

type TestUser = ReturnType<typeof userEvent.setup>;

async function openImportManagement(user: TestUser) {
  await waitFor(() => {
    if (
      screen.queryByRole("button", { name: "打开导入与数据管理" }) ||
      screen.queryByLabelText("导入交易记录", { selector: "input" })
    ) {
      return;
    }
    throw new Error("import entry is not ready");
  });
  const trigger = screen.queryByRole("button", {
    name: "打开导入与数据管理",
  });
  if (trigger) {
    await user.click(trigger);
    return screen.findByRole("dialog", { name: "导入与数据管理" });
  }
  return null;
}

async function uploadStatement(user: TestUser, file: File) {
  const drawer = await openImportManagement(user);
  const input = drawer
    ? within(drawer).getByLabelText("导入交易记录", { selector: "input" })
    : await screen.findByLabelText("导入交易记录", { selector: "input" });
  await user.upload(input, file);
}

// Wait for the terminal job write so unmount cannot persist a cancellation
// into the next fixture's browser storage.
async function waitForImportedDailySync(instrumentId: string) {
  await waitFor(() => {
    const job = loadMarketDataJobs().find(item => item.instrumentId === instrumentId);
    expect(job?.intervals).toContainEqual(expect.objectContaining({ interval: "1D", status: "complete" }));
  });
}

describe("TradeReviewWorkspace", () => {
  it("reviews a monthly statement before enrichment and cancels without saving", async () => {
    const user = userEvent.setup();
    const monthly = { documentId: "monthly-test", month: "2025-06", templateIds: ["futu-combined"], positions: [], events: [], reviewRequired: true };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, broker: "futu", monthly, diagnostics: [{ severity: "warning", code: "zone", message: "请核对来源时区" }] });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2025-06.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("heading", { name: "核对月结单与时间口径" })).toBeInTheDocument();
    expect(mockEnrichment).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "继续核对并导入" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(loadImportedExecutions()).toEqual([]);
    expect(loadImportHistory()).toEqual([]);
  });

  it("reparses missing source time and persists reviewed monthly evidence only on final confirmation", async () => {
    const user = userEvent.setup();
    const monthly = { documentId: "monthly-test", month: "2025-06", templateIds: ["futu-combined"], positions: [], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValueOnce({ ...cmsParsedResult, broker: "futu", blocked: true, monthly, diagnostics: [{ severity: "error", code: "missing-statement-timezone", message: "时区缺失" }] })
      .mockResolvedValueOnce({ ...cmsParsedResult, broker: "futu", monthly, diagnostics: [] });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, broker: "futu", monthly });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2025-06.pdf", { type: "application/pdf" }));
    await screen.findByRole("heading", { name: "核对月结单与时间口径" });
    await user.selectOptions(screen.getByLabelText("月结单来源时区"), "Asia/Hong_Kong");
    await user.click(screen.getByRole("button", { name: "按所选时间口径重新解析" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "继续核对并导入" })).toBeEnabled());
    expect(mockDispatcher).toHaveBeenLastCalledWith(expect.any(File), { sourceTimezone: "Asia/Hong_Kong", overrideDocumentTimezone: true });
    await user.click(screen.getByRole("button", { name: "继续核对并导入" }));
    await screen.findByRole("heading", { name: "确认导入交易记录" });
    expect(loadImportHistory()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "确认导入并开始更新行情" }));
    await waitFor(() => expect(loadImportHistory()[0]?.monthly).toEqual(monthly));
  });
  it.each(["keep-existing", "use-incoming", "keep-both"] as const)("persists the explicit monthly conflict choice %s", async decision => {
    const user = userEvent.setup();
    const existing: TradeExecution = { ...cmsExecution, id: "old-fill", accountId: "futu:test",
      instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
      source: { platform: "futu", fileFingerprint: "old-doc", fileName: "old.pdf", row: 1, statementMonth: "2026-03" } };
    const incoming: TradeExecution = { ...existing, id: "new-fill", quantity: "200", source: { ...existing.source, fileFingerprint: "new-doc" } };
    saveImportedExecutions([existing]);
    const monthly = { documentId: "new-doc", month: "2026-03", templateIds: ["F4"], positions: [], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, broker: "futu", records: [incoming], monthly, diagnostics: [] });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, broker: "futu", importable: [incoming], monthly, unresolved: [], exclusions: [] });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2026-03.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    const save = await screen.findByRole("button", { name: "确认导入并开始更新行情" });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByRole("combobox", { name: /冲突处理/ }), decision);
    await user.click(save);
    const ids = decision === "keep-existing" ? ["old-fill"] : decision === "use-incoming" ? ["new-fill"] : ["new-fill", "old-fill"];
    await waitFor(() => expect(loadImportedExecutions().map(e => e.id).sort()).toEqual(ids.sort()));
  });

  it("replaces corrected times when a broker-qualified document ID differs from its raw fingerprint", async () => {
    const user = userEvent.setup();
    const existing: TradeExecution = { ...cmsExecution, id: "same-fill", source: { ...cmsExecution.source, platform: "futu", fileFingerprint: "same-doc", statementMonth: "2026-03" } };
    const incoming = { ...existing, executedAt: "2026-03-01T08:00:00.000Z" };
    saveImportedExecutions([existing]);
    const monthly = { documentId: "futu:same-doc", month: "2026-03", templateIds: ["F4"], positions: [], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, broker: "futu", records: [incoming], monthly, diagnostics: [] });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, broker: "futu", importable: [incoming], monthly, unresolved: [], exclusions: [] });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2026-03.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    await user.click(await screen.findByRole("button", { name: "确认导入并开始更新行情" }));
    await waitFor(() => expect(loadImportedExecutions()[0]?.executedAt).toBe(incoming.executedAt));
    expect(loadImportedExecutions()).toHaveLength(1);
  });

  it("blocks partial same-file replacement while stock classification remains unresolved", async () => {
    const user = userEvent.setup();
    const existing: TradeExecution = { ...cmsExecution, source: { ...cmsExecution.source, platform: "futu", fileFingerprint: "same-doc" } };
    saveImportedExecutions([existing]);
    const monthly = { documentId: "futu:same-doc", month: "2026-03", templateIds: ["F4"], positions: [], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, broker: "futu", monthly, diagnostics: [] });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, broker: "futu", importable: [], monthly, unresolved: [{ market: "CN-SH", symbol: "600938", attempts: [] }] });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2026-03.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    expect(await screen.findByRole("button", { name: "确认导入并开始更新行情" })).toBeDisabled();
    expect(loadImportedExecutions()).toEqual([existing]);
  });

  it("allows an idempotent same-file retry when unresolved rows are already stored", async () => {
    const user = userEvent.setup();
    const existing: TradeExecution = {
      ...cmsExecution,
      id: "same-file-fill",
      instrument: {
        id: "US:ACB",
        symbol: "ACB",
        name: "名称待行情源补充",
        market: "US",
        currency: "USD",
      },
      source: {
        ...cmsExecution.source,
        platform: "futu",
        fileFingerprint: "same-file",
        fileName: "2020-12.pdf",
        statementMonth: "2020-12",
      },
    };
    const monthly = {
      documentId: "futu:same-file",
      month: "2020-12",
      templateIds: ["F4"],
      positions: [],
      events: [],
      reviewRequired: false,
    };
    const parsed = {
      ...cmsParsedResult,
      broker: "futu" as const,
      records: [existing],
      candidates: [{ market: "US" as const, symbol: "ACB", sourceAssetType: "unknown" as const }],
      monthly,
    };
    mockDispatcher.mockResolvedValue(parsed);
    mockEnrichment.mockResolvedValue({
      broker: "futu",
      monthly,
      importable: [],
      unresolved: [{ market: "US", symbol: "ACB", attempts: [] }],
      exclusions: [{ category: "unknown-asset", label: "无法确认属于股票或 ETF", count: 1, instrumentSymbol: "ACB" }],
      diagnostics: [],
      cacheHits: 0,
    });
    saveImportedExecutions([existing]);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2020-12.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    const confirm = await screen.findByRole("button", { name: "确认导入并开始更新行情" });
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(loadImportedExecutions()).toHaveLength(1));
    expect(loadImportedExecutions()[0]).toMatchObject({ id: existing.id, instrument: existing.instrument });
  });

  it("saves a statement-only update without rewriting unrelated legacy executions", async () => {
    const user = userEvent.setup();
    const existing = { ...cmsExecution, source: { ...cmsExecution.source, sourceTradeId: "legacy-live-ipo" } };
    saveImportedExecutions([existing]);
    const client = createLegacySqliteClient();
    const merge = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    const monthly = { documentId: "futu:cash-only", month: "2025-12", templateIds: ["cash-only"], positions: [], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, broker: "futu", records: [], candidates: [], monthly });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, broker: "futu", importable: [], unresolved: [], exclusions: [], monthly });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "2025-12.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    await user.click(await screen.findByRole("button", { name: "确认导入并开始更新行情" }));
    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0][0]).toMatchObject({ executions: [], instruments: [], importHistory: [{ monthly }] });
    expect(loadImportedExecutions()).toEqual([existing]);
  });

  it("explicitly persists evidence changes on an existing execution from another statement", async () => {
    const user = userEvent.setup();
    const existing = { ...cmsExecution };
    saveImportedExecutions([existing]);
    const client = createLegacySqliteClient();
    const merge = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    const monthly = { documentId: "new-balance-doc", accountId: existing.accountId, month: "2026-03", templateIds: ["balance"], positions: [{ documentId: "new-balance-doc", accountId: existing.accountId, market: "CN-SH" as const, symbol: "600938", date: "2026-03-01", quantity: "100", phase: "opening" as const, source: [{ page: 1, row: 1 }] }], events: [], reviewRequired: false };
    mockDispatcher.mockResolvedValue({ ...cmsParsedResult, records: [], candidates: [], monthly });
    mockEnrichment.mockResolvedValue({ ...cmsEnrichedResult, importable: [], unresolved: [], exclusions: [], monthly });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await user.upload(await screen.findByLabelText("导入交易记录"), new File(["pdf"], "balance.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: "继续核对并导入" }));
    await user.click(await screen.findByRole("button", { name: "确认导入并开始更新行情" }));
    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    const input = merge.mock.calls[0][0];
    expect(input.replaceExecutionIds).toContain(existing.id);
    expect(input.executions).toHaveLength(1);
    expect(input.executions[0].source.statementPositions).toEqual(monthly.positions);
    expect(loadImportedExecutions()[0].source.statementPositions).toEqual(monthly.positions);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    window.localStorage.clear();
    mockRecallRepository.documents.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("trade-reviewer");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input) => {
        const path = String(input);
        if (path === "/api/strategy") return Response.json([]);
        if (path === "/api/strategy/attribution") {
          return Response.json({ version: 1, generatedAt: "2026-12-22T00:00:00Z", episodes: [], groups: [], exclusions: [] });
        }
        if (path === "/api/storage/tradingview-account-migration/aliases") {
          return Response.json({ aliases: [] });
        }
        return path === "/api/storage/recall/summaries"
          ? Response.json({ summaries: [] })
          : { ok: true, json: async () => nextFrame };
      }),
    );
    mockDispatcher.mockReset();
    mockEnrichment.mockReset();
    mockMarketDataSync.mockReset();
    mockSqliteClient.current = createLegacySqliteClient();
    mockMarketDataSync.mockResolvedValue({
      source: "cache",
      status: "complete",
      candles: [],
      requestedRanges: [],
    });
  });

  async function configureCurrentTradingViewCsvImport() {
    const dispatcher = await vi.importActual<typeof import('../lib/import/dispatcher')>('../lib/import/dispatcher');
    const enrichment = await vi.importActual<typeof import('../lib/import/enrich-import')>('../lib/import/enrich-import');
    mockDispatcher.mockImplementation(dispatcher.parseBrokerStatement);
    mockEnrichment.mockImplementation((statement, options) =>
      enrichment.enrichStatementImport(statement, {
        ...options,
        resolver: async () => ({
          resolved: new Map([
            ["CN-SH:123456", {
              market: "CN-SH",
              symbol: "123456",
              name: "示例标的",
              assetType: "stock",
              source: "tencent",
              confidence: "portal",
              resolvedAt: "2026-09-07T00:00:00Z",
            }],
          ]),
          unresolved: new Map(),
          cacheHits: 0,
          backgroundRefresh: Promise.resolve(),
        }),
      }),
    );
  }

  it("imports a real TradingView CSV through confirmation and restores its simulation identity", async () => {
    const user=userEvent.setup();
    const dispatcher=await vi.importActual<typeof import('../lib/import/dispatcher')>('../lib/import/dispatcher');
    const enrichment=await vi.importActual<typeof import('../lib/import/enrich-import')>('../lib/import/enrich-import');
    mockDispatcher.mockImplementation(dispatcher.parseBrokerStatement);
    mockEnrichment.mockImplementation((parsed,options)=>enrichment.enrichStatementImport(parsed,{
      ...options,
      resolver:async () => ({resolved:new Map([['CN-SH:123456',{market:'CN-SH',symbol:'123456',name:'示例标的',assetType:'stock',source:'tencent',confidence:'portal',resolvedAt:'2026-09-07T00:00:00Z'}]]),unresolved:new Map(),cacheHits:0,backgroundRefresh:Promise.resolve()}),
    }));
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const file=new File([csv],'演示回放_SSE_123456_2099-01-15.csv',{type:'text/csv'});
    Object.defineProperty(file,'arrayBuffer',{value:async()=>new TextEncoder().encode(csv).buffer});
    await user.upload(await screen.findByLabelText('导入 TradingView 模拟交易'),file);
    expect(loadImportedExecutions()).toHaveLength(0);
    expect(await screen.findByRole('heading',{name:'确认导入交易记录'})).toBeInTheDocument();
    expect(screen.getByText(/文件只提供交易日期/)).toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'确认导入并开始更新行情'}));
    await waitFor(()=>expect(loadImportedExecutions()).toHaveLength(2));
    expect(loadImportedExecutions()[0].source).toMatchObject({
      platform: "tradingview",
      tradeNature: "simulation",
    });
    expect(loadImportHistory()[0].sourceLabel).toBe('TradingView · 模拟盘');
    await waitForImportedDailySync("CN-SH:123456");
  });

  it("shows and cancels a single-stock automatic import update without changing its download policy", async () => {
    const user = userEvent.setup();
    await configureCurrentTradingViewCsvImport();
    const refresh = vi.spyOn(marketDataService, "refreshMarketData");
    const pending = deferred<void>();
    mockMarketDataSync.mockImplementationOnce(async () => {
      await pending.promise;
      return { source: "cache", status: "complete", candles: [], requestedRanges: [] };
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry({ view: "data" })}
        initialFrame={initialFrame}
        showDemo={false}
        initialView="data"
      />,
    );
    const file = new File([csv], "演示回放_SSE_123456_2099-01-15.csv", { type: "text/csv" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(csv).buffer });
    await user.upload(await screen.findByLabelText("导入 TradingView 模拟交易"), file);
    await user.click(await screen.findByRole("button", { name: "确认导入并开始更新行情" }));

    try {
      await waitFor(() => expect(mockMarketDataSync).toHaveBeenCalledOnce());
      const [request] = refresh.mock.calls[0];
      expect(request).toMatchObject({ instrumentId: "CN-SH:123456", fetcher: fetch, forceRefresh: false });
      const update = await screen.findByRole("button", { name: "正在更新全部行情" }, { timeout: 10000 });
      expect(update).toBeDisabled();
      expect(screen.getByText(/本次更新 1 只/)).toBeVisible();
      expect(screen.getByText("正在更新：示例标的")).toBeVisible();
      expect(screen.getByText("1 个进行中")).toBeVisible();
      await user.click(update);
      expect(refresh).toHaveBeenCalledOnce();
      await user.click(screen.getByRole("button", { name: "取消全部行情更新" }));
      expect(request.signal?.aborted).toBe(true);
    } finally {
      pending.resolve();
    }
    expect(await screen.findByRole("button", { name: /另起全量更新（\d+ 只）/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "重新读取名单" })).toBeEnabled();
    expect(loadImportedExecutions()).toHaveLength(2);
    expect(loadImportHistory()).toHaveLength(1);
  });

  it("previews a migrated TradingView CSV as a safe no-op and keeps the old source rows", async () => {
    const user = userEvent.setup();
    const dispatcher = await vi.importActual<typeof import('../lib/import/dispatcher')>('../lib/import/dispatcher');
    const enrichment = await vi.importActual<typeof import('../lib/import/enrich-import')>('../lib/import/enrich-import');
    const fileName = '演示回放_SSE_123456_2099-01-15.csv';
    const bytes = new TextEncoder().encode(csv);
    const fileFingerprint = fingerprintBytes(bytes);
    const parsed = parseTradingViewSimulationCsv(bytes, {
      fileName,
      sourceFileId: fileFingerprint,
    });
    const migratedExecutions = parsed.records.map((record) => {
      const legacySource = { ...record.source };
      Reflect.deleteProperty(legacySource, "tradeNature");
      Reflect.deleteProperty(legacySource, "sourceTradeId");
      const role = record.source.row === 3 ? "entry" : "exit";
      return {
        ...record,
        id: `tradingview:${fileFingerprint}:CN-SH:123456:1:${role}`,
        source: {
          ...legacySource,
          inputKind: "statement" as const,
          tradingNature: "simulated" as const,
          simulationTradeId: "1",
          simulationRole: role as "entry" | "exit",
          simulationRunId: `${fileFingerprint}:CN-SH:123456`,
        },
        accountId: `tradingview:${fileFingerprint}:CN-SH:123456`,
        accountLabel: `TradingView · 模拟盘 · ${fileFingerprint.slice(0, 8)}`,
        executedAt: record.source.sourceTimestampText === "2021-02-19"
          ? "2021-02-19T07:00:00.000Z"
          : "2021-03-01T07:00:00.000Z",
      } satisfies TradeExecution;
    });
    const client = createLegacySqliteClient();
    const merge = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    saveImportedExecutions(migratedExecutions);
    mockDispatcher.mockImplementation(dispatcher.parseBrokerStatement);
    mockEnrichment.mockImplementation((statement, options) =>
      enrichment.enrichStatementImport(statement, {
        ...options,
        resolver: async () => ({
          resolved: new Map([
            ["CN-SH:123456", {
              market: "CN-SH",
              symbol: "123456",
              name: "示例标的",
              assetType: "stock",
              source: "tencent",
              confidence: "portal",
              resolvedAt: "2026-09-07T00:00:00Z",
            }],
          ]),
          unresolved: new Map(),
          cacheHits: 0,
          backgroundRefresh: Promise.resolve(),
        }),
      }),
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const file = new File([csv], fileName, { type: "text/csv" });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => bytes.buffer,
    });
    await user.upload(await screen.findByLabelText("导入 TradingView 模拟交易"), file);

    expect(await screen.findByRole("heading", { name: "确认导入交易记录" })).toBeInTheDocument();
    expect(screen.getByText("2 笔已跳过")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认导入并开始更新行情" }));

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "确认导入交易记录" })).not.toBeInTheDocument(),
    );
    expect(merge).not.toHaveBeenCalled();
    expect(mockMarketDataSync).not.toHaveBeenCalled();
    expect(loadImportHistory()).toEqual([]);
    expect(loadImportedExecutions()).toHaveLength(2);
    expect(loadImportedExecutions().map(({ id }) => id)).toEqual(
      migratedExecutions.map(({ id }) => id),
    );
  });

  it("confirms exact historical current-parser row IDs as a no-op without persistence", async () => {
    const user = userEvent.setup();
    const fileName = '演示回放_SSE_123456_2099-01-15.csv';
    const bytes = new TextEncoder().encode(csv);
    const fileFingerprint = fingerprintBytes(bytes);
    const parsed = parseTradingViewSimulationCsv(bytes, { fileName, sourceFileId: fileFingerprint });
    const historicalRows = parsed.records.map(record => ({
      ...record,
      accountId: `tradingview:${fileFingerprint}`,
      accountLabel: `TradingView · 模拟盘 · ${fileFingerprint.slice(0, 8)}`,
      source: { ...record.source, simulationRole: undefined },
    }));
    const client = createLegacySqliteClient();
    const merge = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    saveImportedExecutions(historicalRows);
    await configureCurrentTradingViewCsvImport();
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const file = new File([csv], fileName, { type: "text/csv" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
    await user.upload(await screen.findByLabelText("导入 TradingView 模拟交易"), file);

    expect(await screen.findByRole("heading", { name: "确认导入交易记录" })).toBeInTheDocument();
    expect(screen.getByText("2 笔已跳过")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认导入并开始更新行情" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "确认导入交易记录" })).not.toBeInTheDocument(),
    );

    expect(merge).not.toHaveBeenCalled();
    expect(mockMarketDataSync).not.toHaveBeenCalled();
    expect(loadImportHistory()).toEqual([]);
    expect(loadImportedExecutions().map(({ id, accountId, price }) => ({ id, accountId, price }))).toEqual(
      historicalRows.map(({ id, accountId, price }) => ({ id, accountId, price })),
    );
  });

  it("blocks a financial conflict for a historical current-parser row before writing", async () => {
    const user = userEvent.setup();
    const fileName = '演示回放_SSE_123456_2099-01-15.csv';
    const bytes = new TextEncoder().encode(csv);
    const fileFingerprint = fingerprintBytes(bytes);
    const parsed = parseTradingViewSimulationCsv(bytes, { fileName, sourceFileId: fileFingerprint });
    const historicalRows = parsed.records.map(record => ({
      ...record,
      accountId: `tradingview:${fileFingerprint}`,
      accountLabel: `TradingView · 模拟盘 · ${fileFingerprint.slice(0, 8)}`,
      price: record.source.row === 3 ? "999" : record.price,
      source: { ...record.source, simulationRole: undefined },
    }));
    const client = createLegacySqliteClient();
    const merge = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    saveImportedExecutions(historicalRows);
    await configureCurrentTradingViewCsvImport();
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const file = new File([csv], fileName, { type: "text/csv" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
    await user.upload(await screen.findByLabelText("导入 TradingView 模拟交易"), file);

    expect(await screen.findByRole("heading", { name: "确认导入交易记录" })).toBeInTheDocument();
    expect(screen.getByText("同一 TradingView 来源的已有成交与本次导入财务字段不一致，已阻止导入；请核对原文件。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认导入并开始更新行情" })).toBeDisabled();
    expect(merge).not.toHaveBeenCalled();
    expect(mockMarketDataSync).not.toHaveBeenCalled();
    expect(loadImportHistory()).toEqual([]);
    expect(loadImportedExecutions().map(({ id, price }) => ({ id, price }))).toEqual(
      historicalRows.map(({ id, price }) => ({ id, price })),
    );
  });

  it("imports a recognized PDF locally without asking for stock names", async () => {
    const user = userEvent.setup();
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue(cmsEnrichedResult);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await uploadStatement(
      user,
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "招商证券.pdf", {
        type: "application/pdf",
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "确认导入交易记录" }),
    ).toBeInTheDocument();
    expect(mockDispatcher).toHaveBeenCalledWith(
      expect.objectContaining({ name: "招商证券.pdf" }),
    );
    expect(screen.queryByRole("textbox", { name: /股票名称/ }))
      .not.toBeInTheDocument();
    expect(
      vi.mocked(fetch).mock.calls.every(
        ([input]) => !String(input).includes("招商证券.pdf"),
      ),
    ).toBe(true);
  });

  it("links statement executions to the import batch persisted with the history entry", async () => {
    const user = userEvent.setup();
    const client = createLegacySqliteClient();
    const mergeExecutions = vi.spyOn(client, "mergeExecutions");
    mockSqliteClient.current = client;
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue(cmsEnrichedResult);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await user.upload(
      await screen.findByLabelText("导入交易记录"),
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "招商证券.pdf", {
        type: "application/pdf",
      }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );

    await waitFor(() => expect(mergeExecutions).toHaveBeenCalledOnce());
    const input = mergeExecutions.mock.calls[0][0];
    expect(input.importHistory?.[0]?.id).toBe("import:cms-fixture");
    expect(input.executions).toEqual([
      expect.objectContaining({
        id: "cms:fixture:7",
        source: expect.objectContaining({ batchId: "import:cms-fixture" }),
      }),
    ]);
  });

  it("persists only complete records and starts cache-first gap sync for the imported instrument", async () => {
    const user = userEvent.setup();
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue({
      ...cmsEnrichedResult,
      unresolved: [
        {
          market: "HK",
          symbol: "99999",
          attempts: [
            {
              source: "hkex",
              code: "no-data",
              message: "未找到证券",
            },
          ],
        },
      ],
    });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await uploadStatement(
      user,
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "招商证券.pdf", {
        type: "application/pdf",
      }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );

    expect(loadImportedExecutions()).toEqual([
      expect.objectContaining({
        id: "cms:fixture:7",
        accountId: "cms:account-1",
        source: expect.objectContaining({
          sourceOrder: 3,
          timePrecision: "date-only",
        }),
        instrument: expect.objectContaining({
          id: "CN-SH:600938",
          name: "中国海油",
        }),
      }),
    ]);
    await waitFor(() =>
      expect(mockMarketDataSync).toHaveBeenCalledWith(
        expect.objectContaining({
          instrumentId: "CN-SH:600938",
          required: requiredMarketDataRange(
            cmsExecution.executedAt,
            cmsExecution.executedAt,
            { open: true, market: "CN-SH" },
          ),
        }),
      ),
    );
    await waitForImportedDailySync(cmsExecution.instrument.id);
    expect(loadImportHistory()).toEqual([
      expect.objectContaining({
        sourceLabel: "A股招商证券",
        tradeCount: 1,
        instrumentCount: 1,
        unresolvedInstrumentCount: 1,
      }),
    ]);
    expect(
      vi.mocked(fetch).mock.calls.some(([input]) =>
        String(input).includes("/api/instruments/resolve"),
      ),
    ).toBe(false);
  });

  it("retries only selected unresolved canonical instruments while preserving the full result", async () => {
    const user = userEvent.setup();
    saveImportedExecutions(cmsEnrichedResult.importable);
    const firstEnriched: EnrichedImportResult = {
      ...cmsEnrichedResult,
      unresolved: [
        {
          market: "HK",
          symbol: "99999",
          attempts: [],
        },
      ],
    };
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment
      .mockResolvedValueOnce(firstEnriched)
      .mockResolvedValueOnce(cmsEnrichedResult);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await uploadStatement(
      user,
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "招商证券.pdf", {
        type: "application/pdf",
      }),
    );
    expect(await screen.findByText("1 笔已跳过")).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "重新查询" }),
    );

    expect(mockEnrichment).toHaveBeenLastCalledWith(
      cmsParsedResult,
      expect.objectContaining({
        forceRefresh: true,
        onlyInstrumentIds: ["HK:99999"],
        previous: firstEnriched,
      }),
    );
    expect(
      (await screen.findAllByText(/中国海油/)).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("1 笔已跳过")).toBeInTheDocument();
  });

  it("rebuilds the scoped change summary after an unresolved retry before confirmation", async () => {
    const user = userEvent.setup();
    const original: TradeExecution = {
      ...cmsExecution,
      source: { ...cmsExecution.source, tradeNature: "live" },
    };
    const added: TradeExecution = {
      ...cmsExecution,
      id: "cms:supplement:1",
      executedAt: "2026-03-02T07:00:00.000Z",
      source: {
        ...original.source,
        fileName: "补充.pdf",
        fileFingerprint: "supplement-file",
        row: 12,
        sourceOrder: 12,
        sourceTimestampText: "2026-03-02",
      },
    };
    const otherAccount = {
      ...added,
      id: "cms:supplement:other-account",
      accountId: "other-account",
    };
    const otherInstrument = {
      ...added,
      id: "cms:supplement:other-instrument",
      instrument: {
        ...added.instrument,
        id: "CN-SH:600000",
        symbol: "600000",
      },
    };
    const firstEnriched: EnrichedImportResult = {
      broker: "china-merchants",
      importable: [],
      unresolved: [{ market: "CN-SH", symbol: "600938", attempts: [] }],
      exclusions: [],
      diagnostics: [],
      cacheHits: 0,
    };
    const retriedEnriched: EnrichedImportResult = {
      ...firstEnriched,
      importable: [added],
      unresolved: [],
      diagnostics: [{
        severity: "warning",
        code: "duplicate-trade",
        message: "同一来源重复成交",
      }],
    };
    saveImportedExecutions([original]);
    mockDispatcher.mockResolvedValue({
      broker: "china-merchants",
      records: [added, otherAccount, otherInstrument],
      candidates: [],
      exclusions: [],
      diagnostics: [],
      blocked: false,
    });
    mockEnrichment
      .mockResolvedValueOnce(firstEnriched)
      .mockResolvedValueOnce(retriedEnriched);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    const revise = vi.spyOn(tradeRepairClient, "revise").mockImplementation(async request => ({
      executions: [original, request.changes[0].after!],
      revision: { ...request, recordedAt: "2026-09-29T00:00:00.000Z" },
    }));

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const library = await screen.findByRole("region", { name: "交易库" }, { timeout: 10000 });
    await user.click(within(library).getByRole("tab", { name: "按标的浏览" }));
    await user.click(
      within(library).getByRole("button", { name: /^展开名称待行情源补充交易回合（[^，]+，[^）]+）$/ }),
    );
    await user.click(
      within(library).getByRole("button", { name: /^打开名称待行情源补充第\d+次交易/ }),
    );
    await screen.findByLabelText("图表工具栏", {}, { timeout: 10000 });
    await user.click(screen.getByRole("button", { name: "复盘工具" }));
    await user.click(screen.getByRole("button", { name: "检查/修复数据" }));
    const repairDialog = await screen.findByRole("dialog", { name: "检查与修复当前股票数据" });
    await user.click(within(repairDialog).getByRole("button", { name: "查看完整数据并暂停复盘" }));
    await user.click(screen.getByRole("button", { name: "为本股补充文件" }));
    await user.upload(
      screen.getByLabelText("导入交易记录"),
      new File(["pdf"], "补充.pdf", { type: "application/pdf" }),
    );

    await user.click(await screen.findByRole("button", { name: "重新查询" }));
    const changeSummary = await screen.findByRole("region", { name: "补充导入实际变更" });
    expect(changeSummary).toHaveTextContent("新增成交 1 笔");
    expect(changeSummary).toHaveTextContent("修订 0 笔");
    expect(changeSummary).toHaveTextContent("来源重复 1 笔");
    expect(changeSummary).toHaveTextContent("未新增成交");
    expect(changeSummary).toHaveTextContent("已有成交仍可能修订证据");
    expect(mockEnrichment).toHaveBeenLastCalledWith(
      expect.objectContaining({ records: [added] }),
      expect.objectContaining({
        forceRefresh: true,
        onlyInstrumentIds: ["CN-SH:600938"],
        previous: firstEnriched,
      }),
    );

    await user.click(screen.getByRole("button", { name: "确认补充当前股票成交" }));
    await waitFor(() => expect(revise).toHaveBeenCalledOnce());
    expect(revise.mock.calls[0][0]).toMatchObject({
      changes: [{ before: null, after: expect.objectContaining({ id: added.id }) }],
      expectedScope: [expect.objectContaining({ id: original.id })],
    });
  }, 15000);

  it("does not resurrect an import when a deferred unresolved retry finishes after cancel", async () => {
    const user = userEvent.setup();
    const pendingRetry = deferred<EnrichedImportResult>();
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment
      .mockResolvedValueOnce({
        ...cmsEnrichedResult,
        unresolved: [
          { market: "HK", symbol: "99999", attempts: [] },
        ],
      })
      .mockReturnValueOnce(pendingRetry.promise);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await uploadStatement(
      user,
      new File(["pdf"], "招商证券.pdf", { type: "application/pdf" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "重新查询" }),
    );

    await user.click(screen.getByRole("button", { name: "取消" }));
    pendingRetry.resolve(cmsEnrichedResult);
    await pendingRetry.promise;
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    expect(
      screen.queryByRole("heading", { name: "确认导入交易记录" }),
    ).not.toBeInTheDocument();
    expect(loadImportedExecutions()).toEqual([]);
  });

  it("disables confirmation while an unresolved retry is pending", async () => {
    const user = userEvent.setup();
    const pendingRetry = deferred<EnrichedImportResult>();
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment
      .mockResolvedValueOnce({
        ...cmsEnrichedResult,
        unresolved: [
          { market: "HK", symbol: "99999", attempts: [] },
        ],
      })
      .mockReturnValueOnce(pendingRetry.promise);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await uploadStatement(
      user,
      new File(["pdf"], "招商证券.pdf", { type: "application/pdf" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "重新查询" }),
    );

    const confirmButton = screen.getByRole("button", {
      name: "确认导入并开始更新行情",
    });
    expect(confirmButton).toBeDisabled();
    await user.click(confirmButton);
    expect(loadImportedExecutions()).toEqual([]);
    pendingRetry.resolve(cmsEnrichedResult);
    expect(
      await screen.findByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    ).toBeEnabled();
  });

  it("reports stable-id duplicates when the same statement is imported again", async () => {
    const user = userEvent.setup();
    saveImportedExecutions(cmsEnrichedResult.importable);
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue(cmsEnrichedResult);
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /中国海油/ });
    await uploadStatement(
      user,
      new File(["pdf"], "招商证券.pdf", { type: "application/pdf" }),
    );

    expect(await screen.findByText("1 笔已跳过")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );
    expect(loadImportedExecutions()).toHaveLength(1);
    expect(loadImportHistory()[0].duplicateTradeCount).toBe(1);
  });

  it("retains the larger legitimate same-file fill multiplicity and counts only the overlap", async () => {
    const user = userEvent.setup();
    const existing = {
      ...cmsEnrichedResult.importable[0],
      id: "old-file:1",
      source: {
        ...cmsEnrichedResult.importable[0].source,
        row: 1,
        sourceOrder: 1,
        fileFingerprint: "old-file",
      },
    };
    const incoming = [7, 8].map((row) => ({
      ...cmsEnrichedResult.importable[0],
      id: `new-file:${row}`,
      source: {
        ...cmsEnrichedResult.importable[0].source,
        row,
        sourceOrder: row,
        fileFingerprint: "new-file",
      },
    }));
    saveImportedExecutions([existing]);
    mockDispatcher.mockResolvedValue({
      ...cmsParsedResult,
      records: incoming,
    });
    mockEnrichment.mockResolvedValue({
      ...cmsEnrichedResult,
      importable: incoming,
    });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await uploadStatement(
      user,
      new File(["pdf"], "重叠区间.pdf", { type: "application/pdf" }),
    );

    expect(await screen.findByText("1 笔已跳过")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );
    expect(loadImportedExecutions().map((item) => item.id)).toEqual([
      "new-file:7",
      "new-file:8",
    ]);
    expect(loadImportHistory()[0].duplicateTradeCount).toBe(1);
  });

  it("keeps executions and import history when post-import K-line sync fails", async () => {
    const user = userEvent.setup();
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue(cmsEnrichedResult);
    mockMarketDataSync.mockRejectedValueOnce(
      new Error("公开行情暂不可用"),
    );
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await uploadStatement(
      user,
      new File(["pdf"], "招商证券.pdf", { type: "application/pdf" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );

    expect(loadImportedExecutions()).toHaveLength(1);
    expect(loadImportHistory()).toHaveLength(1);
    expect(
      await screen.findByRole("heading", { name: /中国海油/ }),
    ).toBeInTheDocument();
  });

  it("advances one candle without revealing the future and preserves the cursor across periods", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    const cursorBefore = (await screen.findByTestId("replay-cursor")).textContent;

    expect(screen.getByTestId("replay-cursor")).toHaveAttribute("data-cursor", initialFrame.cursor);
    expect(screen.queryByText("未来成交")).not.toBeInTheDocument();
    expect(screen.queryByText(/共 \d+ 根/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开股票列表" }));
    const stocks = await screen.findByRole("dialog", { name: "选择复盘股票" });
    expect(within(stocks).getByText("尚未成交")).toBeInTheDocument();
    expect(within(stocks).queryByText("未来成交")).not.toBeInTheDocument();
    await user.click(within(stocks).getByRole("button", { name: "关闭股票列表" }));

    await user.click(
      screen.getByRole("button", { name: "下一根 K 线" }),
    );

    expect(screen.getByTestId("replay-cursor").textContent).not.toBe(
      cursorBefore,
    );
    expect(screen.getByTestId("replay-cursor")).toHaveAttribute("data-cursor", nextFrame.cursor);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("mode=next"),
      { cache: "no-store" },
    );

    const cursorAfterAdvance =
      screen.getByTestId("replay-cursor").textContent;
    await user.click(screen.getByRole("button", { name: "切换到 1W" }));

    expect(screen.getByTestId("replay-cursor")).toHaveAttribute("data-cursor", nextFrame.cursor);
    expect(screen.getByTestId("replay-cursor")).toHaveTextContent(
      cursorAfterAdvance ?? "",
    );
  });

  it("stops replay and reports a recoverable message when a step fails", async () => {
    const user = userEvent.setup();
    rejectNextDemoReplayRequest();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await user.click(
      await screen.findByRole("button", { name: "下一根 K 线" }),
    );

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("回放数据暂时无法读取");
  });

  it("loads imported stocks after a page reload without starting a market request", async () => {
    const imported: TradeExecution = {
      id: "futu:2",
      source: { platform: "futu", row: 2 },
      accountId: "acct",
      accountLabel: "富途",
      instrument: {
        id: "HK:1810",
        symbol: "1810",
        name: "小米集团-W",
        market: "HK",
        currency: "HKD",
      },
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "10",
    };
    saveImportedExecutions([imported]);
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    expect(
      await screen.findByRole("heading", { name: /小米集团-W/ }),
    ).toBeInTheDocument();
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    expectOnlyLocalRoomFetches();
  });

  it("refreshes metadata without blocking cached candles when metadata is unresolved", async () => {
    const user = userEvent.setup();
    const imported: TradeExecution = {
      id: "futu:metadata-refresh",
      source: { platform: "futu", row: 2 },
      accountId: "acct",
      accountLabel: "富途",
      instrument: {
        id: "HK:1810",
        symbol: "1810",
        name: "小米集团-W",
        market: "HK",
        currency: "HKD",
      },
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "10",
    };
    saveImportedExecutions([
      imported,
      {
        ...imported,
        id: "futu:metadata-refresh-sell",
        source: { platform: "futu", row: 3 },
        side: "sell",
        executedAt: "2025-01-03T02:00:00.000Z",
      },
    ]);
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: "HK:1810",
      candles: [
        {
          instrumentId: "HK:1810",
          tradingDate: "2025-01-02",
          open: "34",
          high: "35",
          low: "33",
          close: "34.5",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2026-07-29T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2023-11-01",
          endDate: "2025-03-01",
          status: "complete",
          provider: "tencent",
          fetchedAt: "2026-07-29T00:00:00.000Z",
          missingTradingDates: [],
        },
      ],
      providerSymbol: {
        provider: "tencent",
        symbol: "hk01810",
      },
    });
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      json: async () => ({
        error: {
          code: "unresolved",
          attempts: [
            {
              source: "hkex",
              code: "no-data",
              message: "未找到证券",
            },
          ],
        },
      }),
    } as Response);
    mockMarketDataSync.mockResolvedValueOnce({
      source: "cache",
      status: "complete",
      candles: [
        {
          instrumentId: "HK:1810",
          tradingDate: "2025-01-02",
          open: "34",
          high: "35",
          low: "33",
          close: "34.5",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2026-07-29T00:00:00.000Z",
        },
      ],
      requestedRanges: [],
    });

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小米集团-W/ });
    await screen.findByLabelText("图表工具栏");
    expect(document.querySelector(".chart-stage")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/instruments/resolve?market=HK&symbol=1810",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(document.querySelector(".chart-stage")).toBeInTheDocument();
  });

  it("applies a refreshed canonical name to every execution and keeps it after candle failure and reload", async () => {
    const user = userEvent.setup();
    const base: TradeExecution = {
      id: "name-refresh-buy",
      source: { platform: "tiger", row: 2 },
      accountId: "private-account-88",
      accountLabel: "Tiger 私密账户",
      instrument: {
        id: "HK:1810",
        symbol: "1810",
        name: "旧证券名称",
        market: "HK",
        currency: "HKD",
      },
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "10",
    };
    const raw: TradeExecution[] = [
      base,
      {
        ...base,
        id: "name-refresh-sell",
        source: { platform: "tiger", row: 3 },
        side: "sell",
        executedAt: "2025-01-03T02:00:00.000Z",
      },
    ];
    saveImportedExecutions(raw);
    const storage = await createInstrumentStorageFixture();
    const fallbackFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input) === "/api/instruments/resolve?market=HK&symbol=1810"
        ? Promise.resolve(Response.json({
        market: "HK",
        symbol: "1810",
        name: "小米集团-W（更新）",
        assetType: "stock",
        source: "hkex",
        confidence: "official",
        resolvedAt: "2026-07-29T00:00:00.000Z",
      }))
        : fallbackFetch?.(input, init) ?? Promise.resolve(Response.json({})),
    );
    mockMarketDataSync.mockRejectedValueOnce(
      new Error("K 线更新失败"),
    );

    const view = render(
      <TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />,
    );
    await screen.findByRole("heading", { name: /旧证券名称/ });
    await screen.findByLabelText("图表工具栏");
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));

    await waitFor(() => expect(mockMarketDataSync).toHaveBeenCalled());
    await expect(mockMarketDataSync.mock.results[0].value).rejects.toThrow("K 线更新失败");
    await waitFor(() => expect(storage.mergeExecutions).toHaveBeenCalledWith({
      instruments: [{ ...base.instrument, name: "小米集团-W（更新）" }],
      executions: [],
    }));
    expect(loadImportedExecutions()).toEqual(raw);
    expect(
      (await screen.findAllByRole("heading", {
        name: /小米集团-W（更新）/,
      })).length,
    ).toBeGreaterThan(0);
    const metadataRequest = vi.mocked(fetch).mock.calls.find(
      ([input]) =>
        String(input) ===
        "/api/instruments/resolve?market=HK&symbol=1810",
    );
    expect(metadataRequest).toBeDefined();
    expect(metadataRequest?.[1]).toEqual({
      signal: expect.any(AbortSignal),
      cache: "no-store",
    });
    expect(metadataRequest?.[1]).not.toHaveProperty("body");
    expect(metadataRequest?.[1]).not.toHaveProperty("method");
    expect(JSON.stringify(metadataRequest)).not.toContain(
      "private-account-88",
    );
    expect(JSON.stringify(metadataRequest)).not.toContain(
      "Tiger 私密账户",
    );

    view.unmount();
    vi.mocked(fetch).mockClear();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    expect(
      (await screen.findAllByRole("heading", {
        name: /小米集团-W（更新）/,
      })).length,
    ).toBeGreaterThan(0);
    expectOnlyLocalRoomFetches();
    const reopened = await storage.getBootstrap();
    const refreshed = { ...base.instrument, name: "小米集团-W（更新）" };
    expect(reopened.executions).toEqual(raw.map(row => ({ ...row, instrument: refreshed })));
    expect(reopened.instruments).toMatchObject([refreshed]);
    expect(loadImportedExecutions()).toEqual(raw);
  });

  it("merges a deferred metadata name with an overlapping import confirmation without losing either", async () => {
    const user = userEvent.setup();
    const metadataResponse = deferred<Response>();
    const existing: TradeExecution = {
      id: "deferred-name-buy",
      source: { platform: "tiger", row: 2 },
      accountId: "tiger-account",
      accountLabel: "Tiger",
      instrument: {
        id: "HK:1810",
        symbol: "1810",
        name: "小米旧名称",
        market: "HK",
        currency: "HKD",
      },
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "10",
    };
    saveImportedExecutions([existing]);
    const storage = await createInstrumentStorageFixture();
    vi.spyOn(intradaySync, "syncIntradayMarketDataForRanges").mockResolvedValue({
      source: "cache", status: "complete", candles: [], coverage: [], requestedRanges: [],
    });
    const fallbackFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input) === "/api/instruments/resolve?market=HK&symbol=1810"
        ? metadataResponse.promise.then(response => response.clone())
        : fallbackFetch?.(input, init) ?? Promise.resolve(Response.json({})),
    );
    mockDispatcher.mockResolvedValue(cmsParsedResult);
    mockEnrichment.mockResolvedValue(cmsEnrichedResult);
    render(
      <ToastProvider>
        <TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />
      </ToastProvider>,
    );
    await screen.findByRole("heading", { name: /小米旧名称/ });
    await screen.findByLabelText("图表工具栏", {}, { timeout: 10000 });

    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      "/api/instruments/resolve?market=HK&symbol=1810",
      { cache: "no-store", signal: expect.any(AbortSignal) },
    ));
    await uploadStatement(
      user,
      new File(["pdf"], "招商证券.pdf", { type: "application/pdf" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "确认导入并开始更新行情",
      }),
    );
    expect(await screen.findByText("本页已请求更新行情，本次操作未重复提交。")).toBeVisible();
    expect(loadMarketDataJobs().some(job => job.instrumentId === cmsEnrichedResult.importable[0].instrument.id)).toBe(false);
    metadataResponse.resolve(
      Response.json({
        market: "HK",
        symbol: "1810",
        name: "小米并发更新名称",
        assetType: "stock",
        source: "hkex",
        confidence: "official",
        resolvedAt: "2026-07-29T00:00:00.000Z",
      }),
    );

    await user.click(await screen.findByRole("button", { name: "复盘工具" }, { timeout: 10000 }));
    await user.click(screen.getByRole("button", { name: "打开股票列表" }));
    const stockSidebar = screen.getByRole("heading", { name: "我的交易" }).closest("aside");
    expect(stockSidebar).not.toBeNull();
    await waitFor(() => expect(storage.mergeExecutions).toHaveBeenCalledWith({
      instruments: [{ ...existing.instrument, name: "小米并发更新名称" }],
      executions: [],
    }));
    const saved = await storage.getBootstrap();
    const refreshed = { ...existing.instrument, name: "小米并发更新名称" };
    const imported = {
      ...cmsEnrichedResult.importable[0],
      source: { ...cmsExecution.source, batchId: "import:cms-fixture" },
    };
    expect(saved.instruments).toEqual(expect.arrayContaining([
      expect.objectContaining(refreshed),
      imported.instrument,
    ]));
    expect(saved.executions).toEqual([{ ...existing, instrument: refreshed }, imported]);
    expect(loadImportedExecutions()).toEqual([existing, imported]);
    expect(
      await within(stockSidebar!).findByText("小米并发更新名称"),
    ).toBeInTheDocument();
    expect(within(stockSidebar!).getByText("中国海油")).toBeInTheDocument();
    // The running refresh owns a fixed snapshot. Newly imported stocks
    // join the next explicit refresh, including without browser Web Locks.
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(await screen.findByRole("button", { name: "更新全部数据" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "更新全部数据" })).toBeEnabled();
    }, { timeout: 10000 });
    await waitForImportedDailySync(imported.instrument.id);
  });

  it("keeps UI and durable executions unchanged when refreshed-name persistence fails", async () => {
    const user = userEvent.setup();
    const existing: TradeExecution = {
      id: "failed-name-save",
      source: { platform: "tiger", row: 2 },
      accountId: "tiger-account",
      accountLabel: "Tiger",
      instrument: {
        id: "HK:1810",
        symbol: "1810",
        name: "保存前名称",
        market: "HK",
        currency: "HKD",
      },
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "10",
    };
    saveImportedExecutions([existing]);
    const storage = await createInstrumentStorageFixture();
    const fallbackFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input) === "/api/instruments/resolve?market=HK&symbol=1810"
        ? Promise.resolve(Response.json({
        market: "HK",
        symbol: "1810",
        name: "无法持久化的新名称",
        assetType: "stock",
        source: "hkex",
        confidence: "official",
        resolvedAt: "2026-07-29T00:00:00.000Z",
      }))
        : fallbackFetch?.(input, init) ?? Promise.resolve(Response.json({})),
    );
    const { mergeExecutions } = storage;
    const persist = mergeExecutions.getMockImplementation()!;
    mergeExecutions.mockImplementation(async (input) => {
      if (input.instruments?.some(row => row.name === "无法持久化的新名称")) {
        throw new Error("quota");
      }
      return persist(input);
    });
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findAllByRole("heading", { name: /保存前名称/ });
    await screen.findByLabelText("图表工具栏");

    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(screen.getByRole("button", { name: "刷新行情数据" }));

    await waitFor(() => expect(mergeExecutions).toHaveBeenCalledTimes(2));
    expect(mergeExecutions).toHaveBeenLastCalledWith({
      instruments: [{ ...existing.instrument, name: "无法持久化的新名称" }],
      executions: [],
    });
    expect(await screen.findByText(/新名称未能保存/, { selector: '[role="alert"]' })).toBeInTheDocument();
    const unchanged = await storage.getBootstrap();
    expect(unchanged.executions).toEqual([existing]);
    expect(unchanged.instruments).toMatchObject([{
      ...existing.instrument,
      metadata: { name: "无法持久化的新名称" },
    }]);
    expect(
      screen.getAllByRole("heading", { name: /保存前名称/ }).length,
    ).toBeGreaterThan(0);
    expect(loadImportedExecutions()[0].instrument.name).toBe(
      "保存前名称",
    );
    expect(
      screen.queryByText("无法持久化的新名称"),
    ).not.toBeInTheDocument();
  });

  it("opens a stock library entry in the shared workbench without requesting market data", async () => {
    const user = userEvent.setup();
    const instrument = {
      id: "US:XPEV",
      symbol: "XPEV",
      name: "小鹏汽车",
      market: "US",
      currency: "USD",
    };
    const imported: TradeExecution[] = [
      {
        id: "old-buy",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 2,
          sourceTimestampText: "旧回合买入",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
        quantity: "100",
        price: "10",
        fee: "1",
      },
      {
        id: "old-sell",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 3,
          sourceTimestampText: "旧回合卖出",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-03T14:30:00.000Z",
        quantity: "100",
        price: "12",
        fee: "1",
      },
      {
        id: "new-buy",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 4,
          sourceTimestampText: "新回合买入",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-05T14:30:00.000Z",
        quantity: "100",
        price: "11",
        fee: "1",
      },
    ];
    saveImportedExecutions(imported);
    vi.mocked(fetch).mockClear();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByRole("heading", {
      name: /小鹏汽车/,
    });
    await user.click(screen.getByRole("button", { name: "交易库" }));

    expect(
      await screen.findByRole("heading", { name: "交易库" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    await user.click(
      screen.getByRole("button", { name: /^展开小鹏汽车交易回合（[^，]+，[^）]+）$/ }),
    );
    await user.click(
      screen.getByRole("button", { name: /^打开小鹏汽车第2次交易/ }),
    );
    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    expect(screen.queryByText("当前决策首笔成交")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "复盘阶段" }), "holding");
    expect(await screen.findByText("当前决策首笔成交")).toBeInTheDocument();
    expect(document.querySelector(".recall-selected-fill")).toHaveTextContent(
      "买 100 @ 11",
    );
    expectOnlyLocalRoomFetches();
  });

  it("hydrates cached candles for library stocks that are not selected in replay", async () => {
    const user = userEvent.setup();
    const executions: TradeExecution[] = [
      {
        id: "xiaomi-buy",
        source: { platform: "futu", tradeNature: "live", row: 2 },
        accountId: "acct",
        accountLabel: "富途",
        instrument: {
          id: "HK:1810",
          symbol: "1810",
          name: "小米集团-W",
          market: "HK",
          currency: "HKD",
        },
        side: "buy",
        executedAt: "2025-01-02T02:00:00.000Z",
        quantity: "100",
        price: "34.5",
        fee: "1",
      },
      {
        id: "xpev-buy",
        source: { platform: "futu", tradeNature: "live", row: 3 },
        accountId: "acct",
        accountLabel: "富途",
        instrument: {
          id: "US:XPEV",
          symbol: "XPEV",
          name: "小鹏汽车",
          market: "US",
          currency: "USD",
        },
        side: "buy",
        executedAt: "2025-01-03T14:30:00.000Z",
        quantity: "10",
        price: "10",
        fee: "1",
      },
    ];
    saveImportedExecutions(executions);
    const repository = new IndexedDbMarketDataRepository();
    for (const item of [
      {
        instrumentId: "HK:1810",
        tradingDate: "2025-01-03",
        currency: "HKD",
        close: "35",
      },
      {
        instrumentId: "US:XPEV",
        tradingDate: "2025-01-06",
        currency: "USD",
        close: "11",
      },
    ]) {
      await repository.commitSyncResult({
        instrumentId: item.instrumentId,
        candles: [
          {
            ...item,
            open: item.close,
            high: item.close,
            low: item.close,
            volume: "1000",
            provider: "tencent",
            providerSymbol: item.instrumentId,
            adjustmentMode: "raw",
            fetchedAt: "2025-01-07T00:00:00Z",
          },
        ],
        coverage: [
          {
            startDate: "2024-01-01",
            endDate: "2025-02-01",
            status: "complete",
            provider: "tencent",
            fetchedAt: "2025-01-07T00:00:00Z",
            missingTradingDates: [],
          },
        ],
        providerSymbol: {
          provider: "tencent",
          symbol: item.instrumentId,
        },
      });
    }
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小米集团-W/ });
    await user.click(screen.getByRole("button", { name: "交易库" }));
    await user.click(await screen.findByRole("tab", { name: "按标的浏览" }));
    await user.click(
      screen.getByRole("button", { name: /^展开小鹏汽车交易回合（[^，]+，[^）]+）$/ }),
    );
    await user.click(
      screen.getByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }),
    );

    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "行情数据详情" })).toBeInTheDocument();
    expectOnlyLocalRoomFetches();
  });

  it("opens the exact position episode in Recall without a side-note form", async () => {
    const user = userEvent.setup();
    const executions: TradeExecution[] = [
      {
        id: "xpev-review-buy",
        source: { platform: "futu", tradeNature: "live", row: 2 },
        accountId: "acct",
        accountLabel: "富途",
        instrument: {
          id: "US:XPEV",
          symbol: "XPEV",
          name: "小鹏汽车",
          market: "US",
          currency: "USD",
        },
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
        quantity: "100",
        price: "10",
        fee: "0",
      },
      {
        id: "xpev-review-sell",
        source: { platform: "futu", tradeNature: "live", row: 3 },
        accountId: "acct",
        accountLabel: "富途",
        instrument: {
          id: "US:XPEV",
          symbol: "XPEV",
          name: "小鹏汽车",
          market: "US",
          currency: "USD",
        },
        side: "sell",
        executedAt: "2025-01-03T14:30:00.000Z",
        quantity: "100",
        price: "12",
        fee: "0",
      },
    ];
    saveImportedExecutions(executions);
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小鹏汽车/ });
    await user.click(screen.getByRole("button", { name: "交易库" }));
    await user.click(await screen.findByRole("tab", { name: "按标的浏览" }));
    await user.click(
      await screen.findByRole("button", {
        name: /^展开小鹏汽车交易回合（[^，]+，[^）]+）$/,
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }),
    );

    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    expect(screen.queryByText("当前决策首笔成交")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "复盘阶段" }), "holding");
    expect(await screen.findByText("当前决策首笔成交")).toBeInTheDocument();
    expect(document.querySelector(".recall-selected-fill")).toHaveTextContent(
      "买 100 @ 10",
    );
    expect(screen.queryByLabelText("买入理由")).not.toBeInTheDocument();
    expectOnlyLocalRoomFetches();
  });

  it("accepts an edited cached suggestion and opens the exact episode without requesting market data", async () => {
    const user = userEvent.setup();
    const instrument = {
      id: "US:XPEV",
      symbol: "XPEV",
      name: "小鹏汽车",
      market: "US",
      currency: "USD",
    };
    const executions: TradeExecution[] = [
      {
        id: "scale-in-1",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 2,
          sourceTimestampText: "目标回合买入一",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
        quantity: "50",
        price: "10",
        fee: "0",
      },
      {
        id: "scale-in-2",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 3,
          sourceTimestampText: "目标回合买入二",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T15:30:00.000Z",
        quantity: "50",
        price: "11",
        fee: "0",
      },
      {
        id: "scale-in-close",
        source: {
          platform: "futu",
          tradeNature: "live",
          row: 4,
          sourceTimestampText: "目标回合卖出",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-03T14:30:00.000Z",
        quantity: "100",
        price: "12",
        fee: "0",
      },
    ];
    saveImportedExecutions(executions);
    const [episode] = buildTradeEpisodes(executions);
    await new IndexedDbMarketDataRepository().commitSyncResult({
      instrumentId: instrument.id,
      candles: ["2025-01-02", "2025-01-03"].map(
        (tradingDate, index) => ({
          instrumentId: instrument.id,
          tradingDate,
          open: index === 0 ? "10" : "11",
          high: index === 0 ? "11" : "12",
          low: index === 0 ? "9" : "10",
          close: index === 0 ? "10.5" : "12",
          volume: "1000",
          currency: "USD",
          provider: "tencent" as const,
          providerSymbol: "usXPEV",
          adjustmentMode: "raw" as const,
          fetchedAt: "2025-01-04T00:00:00.000Z",
        }),
      ),
      coverage: [
        {
          startDate: "2024-01-01",
          endDate: "2025-02-01",
          status: "complete",
          provider: "tencent",
          fetchedAt: "2025-01-04T00:00:00.000Z",
          missingTradingDates: [],
        },
      ],
      providerSymbol: {
        provider: "tencent",
        symbol: "usXPEV",
      },
    });
    vi.mocked(fetch).mockClear();
    const client = createLegacySqliteClient();
    const putSuggestionDecision = vi.fn(client.putSuggestionDecision);
    mockSqliteClient.current = {
      ...client,
      putSuggestionDecision,
    };

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小鹏汽车/ });
    await user.click(screen.getByRole("button", { name: "分析" }));
    await user.click(await screen.findByRole("tab", { name: "模式分析" }));
    await user.click(await screen.findByText(/待确认规则建议（/));

    expect(
      await screen.findByRole("heading", { name: "待确认规则建议" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("分批进入", { selector: "b" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "查看小鹏汽车第 1 次交易",
      }),
    );
    expect(
      await screen.findByLabelText("图表工具栏"),
    ).toBeInTheDocument();
    expect(screen.queryByText("当前决策首笔成交")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "复盘阶段" }), "holding");
    expect(await screen.findByText("当前决策首笔成交")).toBeInTheDocument();
    expect(document.querySelector(".recall-selected-fill")).toHaveTextContent(
      "买 50 @ 10",
    );
    // Revealing the position changes the recall draft. Let autosave finish
    // before navigating so the unsaved-review dialog does not intercept it.
    await waitFor(() => expect(mockRecallRepository.documents.has(episode.id)).toBe(true));
    await user.click(screen.getByRole("button", { name: "分析" }));
    await user.click(await screen.findByRole("tab", { name: "模式分析" }));
    await user.click(await screen.findByText(/待确认规则建议（/));
    await user.selectOptions(
      screen.getByRole("combobox", {
        name: "调整“分批进入”建议标签",
      }),
      "planned",
    );
    await user.click(
      screen.getByRole("button", { name: "确认标签改为“计划内”" }),
    );

    await waitFor(() =>
      expect(putSuggestionDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          suggestion: expect.objectContaining({ episodeId: episode.id, status: "edited", finalTagId: "planned" }),
          review: expect.objectContaining({ episodeId: episode.id, confirmedTagIds: expect.arrayContaining(["planned"]) }),
        }),
      ),
    );

    expect(await screen.findByText("暂无待确认建议")).toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.every(([url, init]) => {
      const path = String(url);
      if (path === "/api/strategy" || path === "/api/strategy/attribution") {
        return (init?.method ?? "GET") === "GET" && init?.cache === "no-store";
      }
      return path.startsWith("/api/storage/review-summaries?") || path === "/api/trading-room/reference-capital" || path === "/api/storage/recall/summaries";
    })).toBe(true);
  });
});
