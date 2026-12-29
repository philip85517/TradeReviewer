import * as legacyChart from "./review/review-chart-workspace";
import * as replayEngine from "../lib/replay/replay-engine";
import * as pathMetrics from "../lib/replay/position-path-metrics";
import * as importedReplayHelpers from "../lib/replay/imported-replay";
import "fake-indexeddb/auto";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as XLSX from "xlsx";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import postcss, { type AtRule, type Node } from "postcss";

import type { EnrichedImportResult } from "../lib/import/enrich-import";
import type { StatementParseResult } from "../lib/import/contracts";
import { createRecallDocument } from "../lib/recall/document";
import type {
  OcrImageResult,
  ScreenshotField,
  ScreenshotInput,
  ScreenshotTradeDraft,
} from "../lib/import/screenshot/contracts";
import { requiredMarketDataRange } from "../lib/market/sync-range";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import type { EpisodeReviewRecord } from "../lib/reviews/types";
import { StorageHttpError, type SqliteHttpClient } from "../lib/storage/sqlite-http-client";
import type { BrowserStatePayload, StorageBootstrap } from "../lib/storage/sqlite-contracts";
import { IndexedDbEpisodeReviewRepository } from "../lib/storage/legacy-indexeddb/indexeddb-episode-review-repository";
import {
  loadImportedExecutions,
  saveImportedExecutions,
} from "../lib/storage/import-library";
import { loadImportHistory } from "../lib/storage/import-history";
import { IndexedDbMarketDataRepository } from "../lib/storage/legacy-indexeddb/indexeddb-market-data-repository";
import { saveReviewState } from "../lib/storage/review-storage";
import { buildTradeEpisodes } from "../lib/trades/episodes";
import * as livePairBinding from "../lib/trades/live-pair-binding";
import { prepareLivePairIndex } from "../lib/trades/live-pair-index";
import type { TradeExecution } from "../lib/trades/types";
import type { CashBaselineHistoryRecord, CashBaselineStorageState } from "../lib/cash/cash-baseline-contracts";
import type { CashBaselineRecord, CashSummary } from "../lib/cash/cash-model";
import { TRADINGVIEW_CANONICAL_ACCOUNT_ID } from "../lib/trades/tradingview-account-identity";
import type { ScreenshotImportDependencies } from "./import/use-screenshot-import";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import {
  accountIdForQualityCheck,
  defaultAccountIdForInstrument,
  TradeReviewWorkspace,
} from "./trade-review-workspace";
import { openLiveWorkspaceEntry } from "./test-support/live-workspace-entry";
import { UnexpectedDashboard } from "./test-support/unexpected-dashboard";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { readGlobalStyles } from "../../tests/read-global-styles";

Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });

// Keep the same real chart implementation across React.lazy resolutions.
vi.mock("./review/review-chart-workspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./review/review-chart-workspace")>();
  return { ...actual, ReviewChartWorkspace: vi.fn(actual.ReviewChartWorkspace) };
});

const mockSqliteClient = vi.hoisted(() => ({ current: undefined as unknown }));
const metadataRefreshMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/instruments/resolve-service", async importOriginal => {
 const actual = await importOriginal<typeof import("../lib/instruments/resolve-service")>();
 return { ...actual, refreshInstrumentMetadata: (...args: Parameters<typeof actual.refreshInstrumentMetadata>) => metadataRefreshMock.getMockImplementation() ? metadataRefreshMock(...args) : actual.refreshInstrumentMetadata(...args) };
});
const mockRecallRepository = vi.hoisted(() => ({
  documents: new Map<string, unknown>(),
  saveError: undefined as Error | undefined,
  loadDelayMs: 0,
}));

const mockBuildIntradaySyncRanges = vi.hoisted(() => vi.fn());
const mockBuildCachedTagSuggestions = vi.hoisted(() => vi.fn());

vi.mock("../lib/market/intraday-sync-ranges", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/market/intraday-sync-ranges")>();
  return {
    ...actual,
    buildIntradaySyncRanges: (...args: Parameters<typeof actual.buildIntradaySyncRanges>) => {
      mockBuildIntradaySyncRanges(...args);
      return actual.buildIntradaySyncRanges(...args);
    },
  };
});

vi.mock("../lib/insights/tag-suggestion-cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/insights/tag-suggestion-cache")>();
  return {
    ...actual,
    buildCachedTagSuggestions: (...args: Parameters<typeof actual.buildCachedTagSuggestions>) => {
      mockBuildCachedTagSuggestions(...args);
      return actual.buildCachedTagSuggestions(...args);
    },
  };
});

vi.mock("../lib/recall/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/recall/repository")>();
  return {
    ...actual,
    createRecallRepository: () => ({
      load: async (episodeId: string) => {
        if (mockRecallRepository.loadDelayMs) await new Promise(resolve => setTimeout(resolve, mockRecallRepository.loadDelayMs));
        return mockRecallRepository.documents.get(episodeId) ?? null;
      },
      fetch: async (episodeId: string) => mockRecallRepository.documents.get(episodeId) ?? null,
      save: async (document: Record<string, unknown> & { episodeId: string; revision: number }) => {
        if (mockRecallRepository.saveError) throw mockRecallRepository.saveError;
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

const globalStyles = postcss.parse(
  readGlobalStyles(),
);

function mediaMatches(parent: Node["parent"], viewportWidth: number) {
  let current: Node["parent"] = parent;
  while (current) {
    const atRule = current as AtRule;
    if (current.type === "atrule" && atRule.name === "media") {
      const query = atRule.params;
      const maximum = query.match(/max-width:\s*(\d+)px/);
      const minimum = query.match(/min-width:\s*(\d+)px/);
      if (maximum && viewportWidth > Number(maximum[1])) return false;
      if (minimum && viewportWidth < Number(minimum[1])) return false;
      if (/prefers-reduced-motion/.test(query)) return false;
    }
    current = current.parent;
  }
  return true;
}

function declarationsAt(
  selector: string | string[],
  viewportWidth: number,
) {
  const selectors = Array.isArray(selector) ? selector : [selector];
  const declarations = new Map<string, string>();
  globalStyles.walkRules((rule) => {
    if (
      rule.selectors.some((item) => selectors.includes(item)) &&
      mediaMatches(rule.parent, viewportWidth)
    ) {
      rule.walkDecls((declaration) => {
        declarations.set(declaration.prop, declaration.value);
      });
    }
  });
  return declarations;
}

function reducedMotionDeclarations(selector: string) {
  const declarations = new Map<string, string>();
  globalStyles.walkAtRules("media", (media) => {
    if (!/prefers-reduced-motion:\s*reduce/.test(media.params)) return;
    media.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return;
      rule.walkDecls((declaration) => {
        declarations.set(declaration.prop, declaration.value);
      });
    });
  });
  return declarations;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const { mockDispatcher, mockEnrichment, mockMarketDataSync } = vi.hoisted(
  () => ({
    mockDispatcher: vi.fn(),
    mockEnrichment: vi.fn(),
    mockMarketDataSync: vi.fn(),
  }),
);

vi.mock("../lib/import/dispatcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/import/dispatcher")>();
  return {
    ...actual,
    parseBrokerStatement: (...args: Parameters<typeof actual.parseBrokerStatement>) =>
      mockDispatcher.getMockImplementation()
        ? mockDispatcher(...args)
        : actual.parseBrokerStatement(...args),
  };
});

vi.mock("../lib/import/enrich-import", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/import/enrich-import")>();
  return {
    ...actual,
    enrichStatementImport: (...args: Parameters<typeof actual.enrichStatementImport>) =>
      mockEnrichment.getMockImplementation()
        ? mockEnrichment(...args)
        : actual.enrichStatementImport(...args),
  };
});

vi.mock("../lib/market/sync-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/market/sync-service")>();
  return {
    ...actual,
    syncMarketData: (...args: Parameters<typeof actual.syncMarketData>) =>
      mockMarketDataSync.getMockImplementation()
        ? mockMarketDataSync(...args)
        : actual.syncMarketData(...args),
  };
});

const chartProbe = vi.hoisted(() => ({ enabled: false, candles: [] as Array<{ time: string; close: number }> }));
vi.mock("./chart/replay-chart", async importOriginal => {
  const actual = await importOriginal<typeof import("./chart/replay-chart")>();
  return { ...actual, ReplayChart: (props: Parameters<typeof actual.ReplayChart>[0]) => {
    if (chartProbe.enabled) chartProbe.candles = props.candles;
    return <actual.ReplayChart {...props}/>;
  } };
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

function defaultEpisodeRecord(
  episodeId: string,
  instrumentId: string,
): EpisodeReviewRecord {
  return {
    version: 1,
    episodeId,
    instrumentId,
    updatedAt: "2025-01-07T00:00:00.000Z",
    plan: {
      thesis: "",
      expectedPath: "",
      invalidationCondition: "",
      targetRange: "",
      plannedRiskAmount: "",
      confidence: null,
    },
    review: {
      decisionQuality: null,
      executionQuality: null,
      riskManagement: "",
      psychology: "",
      reusableRule: "",
      completed: false,
    },
    confirmedTagIds: [],
  };
}

const availabilityInstrument = {
  id: "US:XPEV",
  symbol: "XPEV",
  name: "小鹏汽车",
  market: "US",
  currency: "USD",
};

function availabilityExecution(input: {
  id: string;
  row: number;
  side: "buy" | "sell";
  executedAt: string;
}): TradeExecution {
  return {
    id: input.id,
    source: { platform: "futu", row: input.row, tradeNature: "live" },
    accountId: "acct",
    accountLabel: "富途",
    instrument: availabilityInstrument,
    side: input.side,
    executedAt: input.executedAt,
    quantity: "10",
    price: input.side === "buy" ? "10" : "11",
    fee: "0",
  };
}

function futuImportFile(rows: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    [
      "成交时间",
      "账户名称",
      "账户号码",
      "品类",
      "代码名称",
      "交易所/市场",
      "方向",
      "交收日期",
      "币种",
      "数量/面值",
      "价格",
      "成交金额",
      "总费用",
      "变动金额",
    ],
    ...rows,
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "证券-交易流水");
  const buffer = XLSX.write(workbook, {
    type: "array",
    bookType: "xlsx",
  }) as ArrayBuffer;
  const file = new File([buffer], "later-xpev-episode.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => buffer,
  });
  return file;
}

type TestUser = ReturnType<typeof userEvent.setup>;

async function openImportManagement(user: TestUser) {
  await waitFor(() => {
    if (
      screen.queryByRole("button", { name: "打开导入与数据管理" }) ||
      screen.queryByRole("button", { name: "导入" }) ||
      screen.queryByLabelText("导入交易记录", { selector: "input" })
    ) {
      return;
    }
    throw new Error("import entry is not ready");
  }, { timeout: 5000 });
  const trigger = screen.queryByRole("button", {
    name: "打开导入与数据管理",
  });
  if (trigger) {
    await user.click(trigger);
    await screen.findByRole("dialog", { name: "导入与数据管理" });
    return;
  }
  const compactImport = screen.queryByRole("button", { name: "导入" });
  if (!compactImport) return;
  if (compactImport.getAttribute("aria-expanded") !== "true") {
    await user.click(compactImport);
  }
}

async function uploadStatement(user: TestUser, file: File) {
  await openImportManagement(user);
  const management = screen.queryByRole("dialog", { name: "导入与数据管理" });
  if (management) {
    await user.click(within(management).getByRole("button", { name: /^导入交易记录/ }));
  } else if (screen.queryByRole("button", { name: "导入" })) {
    await user.click(screen.getByRole("button", { name: "导入记录 · PDF / Excel" }));
  }
  const inputs = screen.getAllByLabelText("导入交易记录", { selector: "input" });
  await user.upload(
    inputs.at(-1)!,
    file,
  );
}

async function uploadScreenshots(user: TestUser, files: File | File[]) {
  await openImportManagement(user);
  const management = screen.queryByRole("dialog", { name: "导入与数据管理" });
  if (management) {
    await user.click(within(management).getByRole("button", { name: /^从截图恢复交易/ }));
  } else if (screen.queryByRole("button", { name: "导入" })) {
    await user.click(screen.getByRole("button", { name: "截图恢复" }));
  }
  const inputs = screen.getAllByLabelText("从截图恢复交易", { selector: "input" });
  await user.upload(
    inputs.at(-1)!,
    files,
  );
}

async function cacheAvailabilityCandles(timestamps: string[]) {
  const repository = new IndexedDbMarketDataRepository();
  await repository.commitIntervalSyncResult({
    instrumentId: availabilityInstrument.id,
    interval: "15m",
    candles: timestamps.map((timestamp) => ({
      instrumentId: availabilityInstrument.id,
      interval: "15m" as const,
      timestamp,
      open: "10",
      high: "11",
      low: "9",
      close: "10.5",
      volume: "1000",
      currency: "USD",
      provider: "yahoo" as const,
      providerSymbol: "XPEV",
      adjustmentMode: "raw" as const,
      fetchedAt: "2025-01-07T00:00:00.000Z",
    })),
    coverage: timestamps.length === 0
      ? []
      : [{
          interval: "15m",
          requestedStart: timestamps[0],
          requestedEnd: timestamps.at(-1) ?? timestamps[0],
          actualStart: timestamps[0],
          actualEnd: timestamps.at(-1) ?? timestamps[0],
          status: "complete",
          provider: "yahoo",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        }],
    providerSymbol: { provider: "yahoo", symbol: "XPEV" },
  });
}

function intradayRequests() {
  return vi.mocked(fetch).mock.calls.flatMap(([input]) =>
    String(input).includes("/api/market-data/intraday")
      ? [new URL(String(input), "http://localhost")]
      : [],
  );
}

function expectOnlyLocalFxFetches() {
  const unexpectedRequests = vi.mocked(fetch).mock.calls.filter(([input, init]) => {
    const path = String(input);
    if (path !== "/api/fx" && path !== "/api/trading-room/fx" && path !== "/api/trading-room/reference-capital" && path !== "/api/storage/recall/summaries" && path !== "/api/strategy") return true;
    const requestInit = (init ?? {}) as RequestInit;
    const method = requestInit.method?.toUpperCase() ?? "GET";
    return requestInit.cache !== "no-store" || method !== "GET";
  });
  expect(
    unexpectedRequests.map(([input, init]) => ({ input: String(input), init })),
    `unexpected local fetches: ${unexpectedRequests.map(([input]) => String(input)).join(", ")}`,
  ).toHaveLength(0);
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

async function findImportConfirmation(timeout = 10_000) {
  const dialog = await screen.findByRole(
    "dialog",
    { name: "确认导入交易记录" },
    { timeout },
  );
  await within(dialog).findByRole(
    "heading",
    { name: "确认导入交易记录" },
    { timeout },
  );
  return within(dialog).findByRole(
    "button",
    { name: "确认导入并开始更新行情" },
    { timeout },
  );
}

const screenshotFields: ScreenshotField[] = [
  "market",
  "symbol",
  "side",
  "quantity",
  "price",
  "executedAt",
];

function screenshotDraft(
  imageId: string,
  row: number,
  symbol: string,
  sourceName: string,
  sourceTimestampText: string,
  price: string,
  options: { lowConfidencePrice?: boolean; timestampConfirmed?: boolean } = {},
): ScreenshotTradeDraft {
  return {
    id: `${imageId}:draft:${row}`,
    broker: "futu",
    layoutVersion: "futu-orders-dark-v1",
    imageId,
    sourceRowIndex: row,
    sourceBounds: { x: 10, y: row * 100 + 20, width: 500, height: 60 },
    market: "US",
    symbol,
    sourceName,
    side: "buy",
    quantity: "1",
    price,
    sourceTimestampText,
    sourceAccountSuffix: "1234",
    fieldEvidence: Object.fromEntries(
      screenshotFields.map((field) => [
        field,
        {
          rawText: field === "price" ? price : sourceTimestampText,
          confidence:
            field === "price" && options.lowConfidencePrice ? 0.5 : 0.99,
          repaired: false,
          confirmedByUser:
            field === "executedAt"
              ? (options.timestampConfirmed ?? false)
              : false,
          sourceBounds: { x: 10, y: row * 100 + 20, width: 100, height: 20 },
        },
      ]),
    ),
  };
}

function screenshotExecution(
  id: string,
  symbol: string,
  name: string,
  executedAt: string,
  price: string,
): TradeExecution {
  return {
    id,
    source: {
      platform: "futu",
      row: 1,
      sourceOrder: 1,
      fileFingerprint: `statement:${id}`,
      inputKind: "statement",
    },
    accountId: "statement-account",
    accountLabel: "富途证券账户",
    instrument: {
      id: `US:${symbol}`,
      symbol,
      name,
      market: "US",
      currency: "USD",
    },
    side: "buy",
    executedAt,
    quantity: "1",
    price,
    fee: "1",
  };
}

function screenshotDependencies(
  draftsByImage: ReadonlyMap<string, ScreenshotTradeDraft[]>,
): ScreenshotImportDependencies {
  return {
    validateFiles: (files) => ({ ok: true, files }),
    buildInputs: async (files) =>
      files.map((selected, index): ScreenshotInput => ({
        id: `capture-${index + 1}`,
        index,
        file: selected,
        fingerprint: `capture-fingerprint-${index + 1}`,
      })),
    buildBatchId: () => "screenshot-batch-workspace",
    createObjectUrl: (selected) => `blob:${selected.name}`,
    revokeObjectUrl: vi.fn(),
    createOcrEngine: vi.fn().mockResolvedValue({
      recognize: vi.fn(),
      dispose: vi.fn().mockResolvedValue(undefined),
    }),
    recognize: async (input, _engine, options) => {
      options.onProgress(1, 1);
      return {
        imageId: input.id,
        width: 1_000,
        height: 2_000,
        lines: [],
      } satisfies OcrImageResult;
    },
    detectLayout: () => ({
      matched: true,
      broker: "futu",
      layoutVersion: "futu-orders-dark-v1",
      confidence: 1,
    }),
    parseFutu: (image) => draftsByImage.get(image.imageId) ?? [],
    parseTiger: () => [],
  };
}

const testRevisionAliases = async () => [];

describe("TradeReviewWorkspace", () => {
  // Hydration can start React.lazy after the click has already settled.
  // Keep the Recall module warm for the common workspace tests without loading the legacy dashboard.
  beforeAll(async () => {
    await import("./recall/recall-workspace");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    chartProbe.enabled = false; chartProbe.candles = [];
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockRecallRepository.documents.clear();
    mockRecallRepository.saveError = undefined;
    mockRecallRepository.loadDelayMs = 0;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("trade-reviewer");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input, init) => {
        const path = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (path === "/api/storage/tradingview-account-migration/aliases") return Response.json({ aliases: [] });
        if (method === "GET" && path === "/api/strategy/attribution") {
          return Response.json({
            version: 1,
            generatedAt: "2026-09-20T00:00:00.000Z",
            episodes: [],
            groups: [],
            exclusions: [],
          });
        }
        if (method === "GET" && path === "/api/strategy") return Response.json([]);
        if (path === "/api/strategy/attribution" || path === "/api/strategy") {
          return new Response(null, { status: 405 });
        }
        return {
          ok: true,
          json: async () => nextFrame,
        };
      }),
    );
    mockDispatcher.mockReset();
    mockEnrichment.mockReset();
    mockMarketDataSync.mockReset();
    metadataRefreshMock.mockReset();
    mockBuildIntradaySyncRanges.mockReset();
    mockBuildCachedTagSuggestions.mockReset();
    mockSqliteClient.current = createLegacySqliteClient();
  });

  it("closes the narrow-screen menu on dismissal or selection and restores keyboard focus", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    const demoSidebar = await screen.findByRole("complementary", { name: "主导航" });
    expect(demoSidebar).toHaveClass("app-sidebar");
    expect(screen.getByRole("banner", { name: "页面顶栏" })).toBeInTheDocument();

    const menuButton = screen.getByRole("button", { name: "导航" });
    menuButton.focus();
    expect(document.activeElement).toBe(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");

    await user.click(screen.getByRole("button", { name: "关闭导航" }));
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await user.click(menuButton);
    within(demoSidebar).getByRole("button", { name: "分析" }).focus();
    await user.keyboard("{Escape}");
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(menuButton);
    await user.click(menuButton);
    await user.click(within(demoSidebar).getByRole("button", { name: "分析" }));
    expect(demoSidebar.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(within(demoSidebar).getByRole("button", { name: "分析" })).toHaveAttribute("aria-current", "page");
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
  });

  it("mounts one active-page search and utility set", async () => {
    const user = userEvent.setup();
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([])}
      />,
    );

    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    await screen.findByRole("region", { name: "交易库" });

    expect(screen.getAllByRole("searchbox", { name: "搜索已导入标的", hidden: true })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "打开待处理事项", hidden: true })).toHaveLength(1);
  });

  it("returns a representative review to the selected market, filter and expanded evidence", async () => {
    const user = userEvent.setup();
    const storageClient = productionStorageClient([
      availabilityExecution({ id: "win-buy", row: 1, side: "buy", executedAt: "2026-09-08T14:30:00Z" }),
      availabilityExecution({ id: "win-sell", row: 2, side: "sell", executedAt: "2026-09-09T14:30:00Z" }),
      availabilityExecution({ id: "loss-buy", row: 3, side: "buy", executedAt: "2026-09-10T14:30:00Z" }),
      { ...availabilityExecution({ id: "loss-sell", row: 4, side: "sell", executedAt: "2026-09-11T14:30:00Z" }), price: "9" },
    ]);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry({ view: "insights" })}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
        initialView="insights"
      />,
    );

    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    const analysis = within(navigation).getByRole("button", { name: "分析" });
    await user.click(await screen.findByRole("tab", { name: "模式分析" }));
    await settleWorkspaceImports();
    const insights = () => within(screen.getByRole("region", { name: "模式洞察" }));
    await user.selectOptions(insights().getByLabelText("总结日期范围"), "custom");
    fireEvent.change(insights().getByLabelText("开始日期"), { target: { value: "2026-09-08" } });
    fireEvent.change(insights().getByLabelText("结束日期"), { target: { value: "2026-09-11" } });
    await user.click(await insights().findByRole("tab", { name: "市场" }));
    const market = () => within(screen.getByRole("article", { name: "美股收益结构" }));
    await user.click(market().getByText("收益桶明细"));
    const point = () => market().getByRole("button", { name: /非持平胜率.*2 个回合/ });
    await user.click(point());
    await act(async () => { await vi.dynamicImportSettled(); });

    const back = await screen.findByRole("button", { name: "返回分析" });
    expect(screen.getByRole("heading", { name: /小鹏汽车/, level: 1 })).toBeInTheDocument();
    expect.soft(within(navigation).queryByRole("button", { current: "page" })).toBe(analysis);
    await user.click(back);
    expect(await screen.findByRole("tab", { name: "模式分析" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "市场" })).toHaveAttribute("aria-selected", "true");
    expect(insights().getByLabelText("开始日期")).toHaveValue("2026-09-08");
    expect(insights().getByLabelText("结束日期")).toHaveValue("2026-09-11");
    expect(market().getByText("收益桶明细").closest("details")).toHaveAttribute("open");
    await waitFor(() => expect(point()).toHaveFocus());
  });

  it("returns notification reviews to their real analysis and data sources", async () => {
    const user = userEvent.setup();
    const storageClient = productionStorageClient([
      availabilityExecution({ id: "notification-buy", row: 1, side: "buy", executedAt: "2026-09-10T14:30:00.000Z" }),
      availabilityExecution({ id: "notification-sell", row: 2, side: "sell", executedAt: "2026-09-11T14:30:00.000Z" }),
    ]);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );

    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "分析" }));
    await screen.findByRole("heading", { name: "分析", level: 1 });
    await user.click(screen.getByLabelText("打开待处理事项", { selector: "button" }));
    await user.click(within(screen.getByRole("dialog", { name: "待处理事项" })).getByRole("button", { name: /已平仓待复盘/ }));
    await settleWorkspaceImports();
    const backToAnalysis = await screen.findByRole("button", { name: "返回分析" });
    expect(backToAnalysis).toHaveAccessibleName("返回分析");
    expect(within(navigation).getByRole("button", { current: "page" })).toHaveAccessibleName("分析");
    await user.click(backToAnalysis);
    expect(await screen.findByRole("heading", { name: "分析", level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText("打开待处理事项", { selector: "button" })).toHaveFocus();

    await user.click(within(navigation).getByRole("button", { name: "数据" }));
    await screen.findByRole("heading", { name: "数据", level: 1 });
    await user.click(screen.getByLabelText("打开待处理事项", { selector: "button" }));
    await user.click(within(screen.getByRole("dialog", { name: "待处理事项" })).getByRole("button", { name: /已平仓待复盘/ }));
    await settleWorkspaceImports();
    const backToData = await screen.findByRole("button", { name: "返回数据" });
    expect(backToData).toHaveAccessibleName("返回数据");
    expect(within(navigation).getByRole("button", { current: "page" })).toHaveAccessibleName("数据");
    mockRecallRepository.saveError = new Error("review save unavailable");
    await user.click(screen.getByRole("button", { name: "展开交易列表" }));
    await user.click(screen.getByRole("button", { name: "决策记录" }));
    await user.click(within(screen.getByLabelText("回合与决策导航")).getByRole("button", { name: /全局总结/ }));
    await user.click(within(screen.getByRole("complementary", { name: "主导航" })).getByRole("button", { name: "设置" }));
    expect(await screen.findByText("复盘草稿保存失败 · 未收到服务端确认")).toBeInTheDocument();
    expect(screen.queryByText("review save unavailable")).not.toBeInTheDocument();
    expect(within(navigation).getByRole("button", { current: "page" })).toHaveAccessibleName("数据");
    mockRecallRepository.saveError = undefined;
    await user.click(screen.getByLabelText("重试保存复盘草稿", { selector: "button" }));
    expect(await screen.findByRole("status", { name: "已保存" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "返回数据" }));
    expect(await screen.findByRole("heading", { name: "数据", level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText("打开待处理事项", { selector: "button" })).toHaveFocus();
  });

  it("loads the FX snapshot when the production workspace opens on the trade library", async () => {
    const fxState = {
      id: "fx:test-home-dashboard",
      baseCurrency: "CNY",
      source: "BOC",
      publishedAt: "2026-09-19T02:00:00.000Z",
      publishedAtByCurrency: {
        USD: "2026-09-19T02:00:00.000Z",
        HKD: "2026-09-19T02:00:00.000Z",
      },
      fetchedAt: "2026-09-19T02:01:00.000Z",
      rates: { USD: "6.7521", HKD: "0.8606" },
      lastAttemptDay: "2026-09-19",
      status: "complete",
      error: null,
    } as const;
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input) === "/api/storage/tradingview-account-migration/aliases") {
        return Response.json({ aliases: [] });
      }
      if (String(input) === "/api/trading-room/fx") {
        return Response.json(fxState);
      }
      return {
        ok: true,
        json: async () => nextFrame,
      } as Response;
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        fxSlot={<output aria-label="外部汇率插槽" />}
      />,
    );

    expect(screen.queryByLabelText("外部汇率插槽")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/trading-room/fx",
        expect.objectContaining({
          method: "GET",
          cache: "no-store",
        }),
      );
    });
    const settings = await openSettingsPage(userEvent.setup());
    expect(within(settings).getByLabelText("外部汇率插槽")).toBeVisible();
  });

  it("starts a quality data check in the first existing account for the instrument", () => {
    const instrument = {
      id: "US:MSFT",
      symbol: "MSFT",
      name: "微软",
      market: "US",
      currency: "USD",
    };
    const execution = (id: string, accountId: string): TradeExecution => ({
      id,
      instrument,
      accountId,
      accountLabel: accountId || "未命名账户",
      source: { platform: "fixture", row: 1 },
      executedAt: "2026-09-18T14:30:00.000Z",
      side: "buy",
      quantity: "1",
      price: "100",
      fee: "0",
    });

    expect(defaultAccountIdForInstrument("US:MSFT", [
      execution("missing-account", ""),
      execution("msft-account", "fixture-msft"),
      execution("other-instrument", "fixture-other"),
    ])).toBe("fixture-msft");
  });

  it("prefers the issue episode account when the instrument has multiple accounts", () => {
    const instrument = {
      id: "US:MSFT",
      symbol: "MSFT",
      name: "微软",
      market: "US",
      currency: "USD",
    };
    const executions: TradeExecution[] = [
      {
        id: "msft-primary",
        instrument,
        accountId: "fixture-primary",
        accountLabel: "主账户",
        source: { platform: "fixture", row: 1 },
        executedAt: "2026-09-18T14:30:00.000Z",
        side: "buy",
        quantity: "1",
        price: "100",
        fee: "0",
      },
      {
        id: "msft-secondary",
        instrument,
        accountId: "fixture-secondary",
        accountLabel: "副账户",
        source: { platform: "fixture", row: 2 },
        executedAt: "2026-09-18T15:30:00.000Z",
        side: "sell",
        quantity: "1",
        price: "101",
        fee: "0",
      },
    ];

    expect(accountIdForQualityCheck("US:MSFT", executions, "fixture-secondary")).toBe("fixture-secondary");
  });

  async function renderGoldReplay(priorDates: string[] = [], storedCursor?: string, entryTime = "2026-06-26T02:22:15Z", hourly = false, storageClient: SqliteHttpClient = createLegacySqliteClient(), openViaQueue = false, expectLegacyReviewControls = false) {
    const instrument = { id: "HK:9870", symbol: "9870", name: "示例金-甲", market: "HK", currency: "HKD" };
    const execution: TradeExecution = { id: "gold-sale", instrument, accountId: "test", accountLabel: "测试账户", source: { platform: "tiger", row: 1, tradeNature: "live" }, executedAt: entryTime, side: "sell", quantity: "700", price: "25.375", fee: "0" };
    saveImportedExecutions([execution]);
    if (storedCursor) saveReviewState(buildTradeEpisodes([execution])[0].id, {version:2,episodeId:buildTradeEpisodes([execution])[0].id,replayCursor:storedCursor,timeframe:"1D",activePanelTab:"stats",drawings:[]});
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({ instrumentId: instrument.id, candles: [...priorDates,"2026-06-26"].map(tradingDate => ({ instrumentId:instrument.id,tradingDate,open:"26",high:"27",low:"25",close:"26.5",volume:"1000",currency:"HKD",provider:"tencent" as const,providerSymbol:"hk09870",adjustmentMode:"raw" as const,fetchedAt:"2026-09-06T00:00:00Z" })), coverage: [], providerSymbol: { provider:"tencent",symbol:"hk09870" } });
    if (hourly) await repository.commitIntervalSyncResult({instrumentId:instrument.id,interval:"1h",candles:[{instrumentId:instrument.id,interval:"1h",timestamp:"2026-06-26T01:30:00Z",knowledgeAt:"2026-06-26T02:30:00Z",open:"26",high:"27",low:"25",close:"26.5",volume:"1000",currency:"HKD",provider:"tencent",providerSymbol:"hk09870",adjustmentMode:"raw",fetchedAt:"2026-09-06T00:00:00Z"}],coverage:[],providerSymbol:{provider:"tencent",symbol:"hk09870"}});
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );
    if (openViaQueue) {
      const user = userEvent.setup();
      const navigation = await screen.findByRole("navigation", { name: "主导航" });
      await user.click(within(navigation).getByRole("button", { name: "交易库" }));
      const library = await screen.findByRole("region", { name: "交易库" });
      await user.click(within(library).getByRole("tab", { name: "按回合浏览" }));
      await user.click(within(library).getByRole("button", { name: /复盘示例金-甲/ }));
    } else {
      await enterImportedReviewFromLibrary();
    }
    if (expectLegacyReviewControls) {
      await screen.findByRole("button", {name:"检查/修复数据"});
      expect(within(screen.getByLabelText("复盘布局")).getByRole("button", { name: "检查/修复数据" })).toBeVisible();
    }
    await screen.findByLabelText("图表工具栏");
  }

  async function reenterGoldReplay(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      within(screen.getByRole("navigation", { name: "主导航" })).getByRole(
        "button",
        { name: "交易库" },
      ),
    );
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const goldStock = await screen.findByRole("button", { name: /^(展开|收起)示例金-甲交易回合（[^，]+，[^）]+）$/ });
    if (goldStock.getAttribute("aria-expanded") !== "true") await user.click(goldStock);
    await user.click(
      await screen.findByRole("button", { name: /^打开示例金-甲第\d+次交易/ }),
    );
    await screen.findByLabelText("图表工具栏");
  }

  function openMoreRecords(root: HTMLElement = document.body) {
    const more = within(root).getByLabelText("更多操作");
    const summary = within(more).getByRole("button", { name: "更多" });
    if (summary.getAttribute("aria-expanded") !== "true") fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "true");
  }

  async function openCompleteHistory(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "查看完整历史" }));
    const dialog = await screen.findByRole("dialog", { name: "查看完整历史？" });
    expect(screen.queryByRole("button", { name: "返回回放" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "查看完整历史" }));
    await screen.findByRole("button", { name: "返回回放" });
  }

  function openRecallTools(root: HTMLElement = document.body) {
    const toggle = within(root).getByRole("button", { name: "复盘工具" });
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    return toggle;
  }

  async function findRecallRepairAction() {
    await screen.findByRole("button", { name: "复盘工具" });
    openRecallTools();
    return screen.findByRole("button", { name: "检查/修复数据" });
  }

  it("keeps the demo chart snapshot and path metrics for two fills", async () => {
    const chart = vi.mocked(legacyChart.ReviewChartWorkspace);
    chart.mockClear();
    const snapshot = vi.spyOn(replayEngine, "createReplaySnapshot");
    const metrics = vi.spyOn(pathMetrics, "calculatePositionPathMetrics");
    const fills = [
      { ...availabilityExecution({ id: "demo-buy", row: 1, side: "buy", executedAt: "2025-01-02T14:00:00.000Z" }), quantity: "2", price: "10", fee: "0" },
      { ...availabilityExecution({ id: "demo-sell", row: 2, side: "sell", executedAt: "2025-01-02T14:15:00.000Z" }), quantity: "1", price: "11", fee: "0" },
    ];
    try {
      render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={{ ...initialFrame, executions: fills }} />);
      await screen.findByTestId("replay-cursor");
      const result = snapshot.mock.results.find(r => r.value?.executions?.length === 2)?.value;
      expect(result.position.quantity).toBe("1");
      expect(result.position.realizedPnl).toBe("1");
      const path = metrics.mock.results.find(r => r.value?.current?.quantity === "1")?.value;
      expect(path.current.realizedPnl).toBe("1");
      const model = chart.mock.calls.at(-1)?.[0].model;
      expect(model?.position.quantity).toBe("1");
      expect(model?.position.realizedPnl).toBe("1");
      expect(model?.pathMetrics.current.quantity).toBe("1");
      expect(model?.pathMetrics.current.realizedPnl).toBe("1");
      expect(model?.position.netPnl).toBe(path.current.netPnl);
      expect(model?.pathMetrics.holdingMilliseconds).toBe(30 * 60 * 1000);
      const navigation = within(screen.getByLabelText("当前股票交易导航"));
      expect(navigation.getByText("2 笔")).toBeInTheDocument();
    } finally { chart.mockClear(); snapshot.mockRestore(); metrics.mockRestore(); }
  });

  it("restores the demo chart model after selecting imported Recall and returning", async () => {
    const chart = vi.mocked(legacyChart.ReviewChartWorkspace);
    chart.mockClear();
    const fills = [
      { ...availabilityExecution({ id: "demo-buy", row: 1, side: "buy", executedAt: "2025-01-02T14:00:00.000Z" }), quantity: "2", price: "10", fee: "0" },
      { ...availabilityExecution({ id: "demo-sell", row: 2, side: "sell", executedAt: "2025-01-02T14:15:00.000Z" }), quantity: "1", price: "11", fee: "0" },
    ];
    const imported = { ...availabilityExecution({ id: "switch-fill", row: 1, side: "buy", executedAt: "2025-01-02T14:00:00.000Z" }), instrument: { id: "US:SWITCH", symbol: "SWITCH", name: "切换测试", market: "US" as const, currency: "USD" } };
    saveImportedExecutions([imported]);
    try {
      render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={{ ...initialFrame, executions: fills }} storageClient={createLegacySqliteClient()} />);
      await userEvent.click(await screen.findByRole("button", { name: "切换股票" }));
      const dialog = await screen.findByRole("dialog", { name: "选择复盘股票" });
      await waitFor(() => expect(dialog.querySelector(".stock-card-select")).not.toBeNull());
      await userEvent.click(dialog.querySelector<HTMLButtonElement>(".stock-card-select")!);
      await screen.findByRole("region", { name: "导入交易回忆复盘工作区" });
      openRecallTools();
      await userEvent.click(screen.getByRole("button", { name: "打开股票列表" }));
      const returnDialog = await screen.findByRole("dialog", { name: "选择复盘股票" });
      await userEvent.click(within(returnDialog).getByRole("button", { name: /演示交易/ }));
      await screen.findByTestId("replay-cursor");
      const model = chart.mock.calls.at(-1)?.[0].model;
      expect(model?.source).toBe("demo");
      expect(model?.position.quantity).toBe("1");
      expect(model?.position.realizedPnl).toBe("1");
      expect(model?.pathMetrics.current.quantity).toBe("1");
      expect(model?.pathMetrics.current.realizedPnl).toBe("1");
    } finally { chart.mockClear(); }
  });

  it("does not calculate the parent legacy chart after opening imported Recall", async () => {
    const realSnapshot = replayEngine.createReplaySnapshot;
    const realMetrics = pathMetrics.calculatePositionPathMetrics;
    const snapshot = vi.spyOn(replayEngine, "createReplaySnapshot");
    const metrics = vi.spyOn(pathMetrics, "calculatePositionPathMetrics");
    const parentSnapshots: Parameters<typeof realSnapshot>[0][] = [];
    const parentMetrics: Parameters<typeof realMetrics>[0][] = [];
    snapshot.mockImplementation(input => { if (new Error().stack?.includes("TradeReviewWorkspace")) parentSnapshots.push(input); return realSnapshot(input); });
    metrics.mockImplementation(input => { if (new Error().stack?.includes("TradeReviewWorkspace")) parentMetrics.push(input); return realMetrics(input); });
    try {
      await renderGoldReplay();
      expect(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).toBeInTheDocument();
      expect(parentSnapshots.filter(input => input.executions.some(e => e.id === "gold-sale"))).toHaveLength(0);
      expect(parentMetrics.filter(input => input.executions.some(e => e.id === "gold-sale"))).toHaveLength(0);
    } finally { snapshot.mockRestore(); metrics.mockRestore(); }
  });

  it("keeps imported review actions in the Recall frame without a duplicate page header", async () => {
    await renderGoldReplay([], undefined, "2026-06-26T02:22:15Z", false, createLegacySqliteClient(), false, false);

    const workspace = screen.getByRole("region", { name: "导入交易回忆复盘工作区" });
    const header = workspace.querySelector<HTMLElement>(":scope > .recall-workspace-content > .recall-header");
    expect(header).not.toBeNull();
    if (!header) throw new Error("Recall frame header missing");
    expect(screen.queryByRole("banner", { name: "页面顶栏" })).not.toBeInTheDocument();
    const tools = openRecallTools(header);
    expect(within(header).getByRole("button", { name: "打开导入与数据管理" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "打开股票列表" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "检查/修复数据" })).toBeVisible();
    // The frame now defaults to focus mode; the same toggle is labelled by
    // the transition it will perform ("标准布局" in that state).
    expect(within(header).getByRole("button", { name: "标准布局" })).toBeVisible();
    expect(tools).toHaveAttribute("aria-expanded", "true");
    expect(within(header).getByRole("button", { name: /^返回/ })).toBeVisible();
  });

  // Exercise the complete multi-dialog user journey with real jsdom rendering.
  it("keeps Recall header actions wired to data management, repair, and return navigation", async () => {
    const user = userEvent.setup();
    await renderGoldReplay([], undefined, "2026-06-26T02:22:15Z", false, createLegacySqliteClient(), false, false);

    const recallWorkspace = () => screen.getByRole("region", { name: "导入交易回忆复盘工作区" });
    const frameHeader = (): HTMLElement => {
      const header = recallWorkspace().querySelector<HTMLElement>(":scope > .recall-workspace-content > .recall-header");
      if (!header) throw new Error("Recall frame header missing");
      return header;
    };
    expect(screen.queryByRole("banner", { name: "页面顶栏" })).not.toBeInTheDocument();
    expect(recallWorkspace()).toHaveAttribute("data-layout", "focus");
    openRecallTools(frameHeader());
    await user.click(within(frameHeader()).getByRole("button", { name: "标准布局" }));
    expect(within(frameHeader()).getByRole("button", { name: "复盘工具" })).toHaveFocus();
    expect(recallWorkspace()).toHaveAttribute("data-layout", "standard");
    openRecallTools(frameHeader());
    await user.click(within(frameHeader()).getByRole("button", { name: "专注图表" }));
    expect(within(frameHeader()).getByRole("button", { name: "复盘工具" })).toHaveFocus();
    expect(recallWorkspace()).toHaveAttribute("data-layout", "focus");

    openRecallTools(frameHeader());
    const stockListButton = within(frameHeader()).getByRole("button", { name: "打开股票列表" });
    await user.click(stockListButton);
    expect(await screen.findByRole("dialog", { name: "选择复盘股票" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "选择复盘股票" })).not.toBeInTheDocument();
    expect(within(frameHeader()).getByRole("button", { name: "复盘工具" })).toHaveFocus();

    const more = screen.getByLabelText("更多操作");
    const moreButton = within(more).getByRole("button", { name: "更多" });
    const moreBody = more.querySelector(".recall-replay-more__body");
    expect(moreBody).not.toBeNull();
    expect(more).toHaveAttribute("data-open", "false");
    expect(moreButton).toHaveAttribute("aria-expanded", "false");
    expect(moreBody).toHaveAttribute("hidden");
    await user.click(moreButton);
    expect(more).toHaveAttribute("data-open", "true");
    expect(moreButton).toHaveAttribute("aria-expanded", "true");
    expect(moreBody).not.toHaveAttribute("hidden");
    expect(within(more).getByText(/全部记录与快照/)).toBeVisible();
    await user.click(moreButton);
    expect(more).toHaveAttribute("data-open", "false");
    expect(moreButton).toHaveAttribute("aria-expanded", "false");
    expect(moreBody).toHaveAttribute("hidden");

    openRecallTools(frameHeader());
    await user.click(within(frameHeader()).getByRole("button", { name: "打开导入与数据管理" }));
    const importDialog = await screen.findByRole("dialog", { name: "导入与数据管理" });
    await user.click(within(importDialog).getByRole("button", { name: "关闭导入与数据管理" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "导入与数据管理" })).not.toBeInTheDocument());

    openRecallTools(frameHeader());
    await user.click(within(frameHeader()).getByRole("button", { name: "检查/修复数据" }));
    const repairDialog = await screen.findByRole("dialog", { name: "检查与修复当前股票数据" });
    await user.click(within(repairDialog).getByRole("button", { name: "关闭数据检查" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "检查与修复当前股票数据" })).not.toBeInTheDocument());

    const returnButton = within(frameHeader()).getByRole("button", { name: /^返回/ });
    expect(returnButton).toBeVisible();
    await user.click(returnButton);
    expect(await screen.findByRole("region", { name: "交易库" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "导入交易回忆复盘工作区" })).not.toBeInTheDocument();
  }, 15_000);

  it("keeps the parent review mounted until a failed navigation save is retried successfully", async () => {
    const user = userEvent.setup();
    mockRecallRepository.saveError = new Error("review save unavailable");
    await renderGoldReplay([], undefined, "2026-06-26T02:22:15Z", false, createLegacySqliteClient(), true);
    await user.click(screen.getByRole("button", { name: "展开交易列表" }));
    await user.click(screen.getByRole("button", { name: "决策记录" }));
    await user.click(within(screen.getByLabelText("回合与决策导航")).getByRole("button", { name: /全局总结/ }));
    const navigation = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "数据" }));
    expect(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).toBeInTheDocument();
    expect(await screen.findByText("复盘草稿保存失败 · 未收到服务端确认")).toBeInTheDocument();
    expect(screen.queryByText("review save unavailable")).not.toBeInTheDocument();

    for (const name of ["分析", "我的交易室"]) {
      const target = within(navigation).getByRole("button", { name });
      await user.click(target);
      const dialog = await screen.findByRole("dialog", { name: "复盘尚未保存" });
      expect(within(dialog).queryByRole("button", { name: "保存后离开" })).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "取消" }));
      expect(target).toHaveFocus();
    }

    mockRecallRepository.saveError = undefined;
    await user.click(screen.getByLabelText("重试保存复盘草稿", { selector: "button" }));
    expect(await screen.findByRole("status", { name: "已保存" }, { timeout: 2500 })).toBeInTheDocument();
    await user.click(within(navigation).getByRole("button", { name: "数据" }));
    expect(await screen.findByRole("heading", { name: "数据", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "导入交易回忆复盘工作区" })).not.toBeInTheDocument();
  });

  // React.lazy may still be mounting the destination after navigation.
  async function settleWorkspaceImports() {
    await act(async () => { await vi.dynamicImportSettled(); });
  }

  async function enterImportedReviewFromLibrary(instrumentName?: string) {
    const user = userEvent.setup();
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await settleWorkspaceImports();
    // Open the formal trade library, select the target stock, and open one of
    // its child rounds without routing through the legacy dashboard calendar.
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    const browseTabs = within(library).getByRole("tablist", { name: "交易库浏览视图" });
    await user.click(within(browseTabs).getByRole("tab", { name: "按标的浏览" }));
    if (instrumentName) {
      await user.type(
        within(library).getByRole("searchbox", { name: "搜索股票" }),
        instrumentName,
      );
    }
    const stockRows = await within(library).findAllByRole("button", { name: /^(展开|收起).*交易回合（[^，]+，[^）]+）$/ });
    const target = instrumentName
      ? stockRows.find((button) => `${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`.includes(instrumentName))
        : stockRows.length === 1
        ? stockRows[0]
        : undefined;
    if (!target) {
      throw new Error(
        instrumentName
          ? `未找到目标标的：${instrumentName}`
          : `交易库包含 ${stockRows.length} 个标的，必须明确选择目标标的`,
      );
    }
    if (target.getAttribute("aria-expanded") !== "true") await user.click(target);
    const round = within(library).getAllByRole("button", { name: /^打开.*第\d+次交易/ })[0];
    if (!round) throw new Error("目标标的没有可打开的交易回合");
    await user.click(round);
    await settleWorkspaceImports();
    await screen.findByLabelText("图表工具栏");
  }

  async function expectEmptyProductionLibrary() {
    const library = await screen.findByRole("region", { name: "交易库" });
    expect(within(library).getAllByText("还没有导入交易").length).toBeGreaterThan(0);
    expect(within(library).getByRole("button", { name: "去导入" })).toBeInTheDocument();
    expect(screen.queryByText("演示行情")).not.toBeInTheDocument();
  }

  function canonicalCashExecution(): TradeExecution {
    return {
      id: "cash-caller-tradingview-buy",
      accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      accountLabel: "TradingView · 模拟盘",
      instrument: { id: "US:CASH-CALLER", symbol: "CASH-CALLER", name: "现金调用方标的", market: "US", currency: "USD" },
      side: "buy",
      executedAt: "2026-09-20T14:30:00.000Z",
      quantity: "1",
      price: "10",
      fee: "0",
      source: { platform: "tradingview", row: 1, tradeNature: "simulation", simulationRunId: "source-report-1" },
    };
  }

  function tagSuggestionCallerExecutions(): TradeExecution[] {
    const instrument = { id: "US:TAG-CALLER", symbol: "TAG", name: "标签调用方标的", market: "US", currency: "USD" };
    return [
      {
        id: "tag-caller-open-1",
        accountId: "tag-caller-account",
        accountLabel: "标签调用方账户",
        instrument,
        side: "buy",
        executedAt: "2026-09-10T14:30:00.000Z",
        quantity: "50",
        price: "9",
        fee: "0",
        source: { platform: "fixture", row: 1, tradeNature: "live" },
      },
      {
        id: "tag-caller-open-2",
        accountId: "tag-caller-account",
        accountLabel: "标签调用方账户",
        instrument,
        side: "buy",
        executedAt: "2026-09-11T14:30:00.000Z",
        quantity: "50",
        price: "9.5",
        fee: "0",
        source: { platform: "fixture", row: 2, tradeNature: "live" },
      },
      {
        id: "tag-caller-close",
        accountId: "tag-caller-account",
        accountLabel: "标签调用方账户",
        instrument,
        side: "sell",
        executedAt: "2026-09-12T14:30:00.000Z",
        quantity: "100",
        price: "10",
        fee: "0",
        source: { platform: "fixture", row: 3, tradeNature: "live" },
      },
    ];
  }

  function liveCashExecution(accountId: string, accountLabel: string, id: string): TradeExecution {
    return {
      id,
      accountId,
      accountLabel,
      instrument: { id: "US:CASH-CALLER", symbol: "CASH-CALLER", name: "现金调用方标的", market: "US", currency: "USD" },
      side: "buy",
      executedAt: "2026-09-20T14:30:00.000Z",
      quantity: "1",
      price: "10",
      fee: "0",
      source: { platform: "futu", row: 1, tradeNature: "live" },
    };
  }

  function cashRecord(overrides: Partial<CashBaselineRecord> = {}): CashBaselineRecord {
    return {
      id: "cash-baseline-caller",
      scope: { nature: "simulation", simulationRunId: null },
      accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      currency: "CNY",
      balance: "100000",
      asOf: "2026-09-19T00:00:00.000Z",
      updatedAt: "2026-09-20T00:00:00.000Z",
      source: "caller-fixture",
      revision: 2,
      ...overrides,
    };
  }

  function cashStorageState(record = cashRecord(), history: CashBaselineHistoryRecord[] = []): CashBaselineStorageState {
    return { version: 1, records: [record], history };
  }

  function cashSummary(): CashSummary {
    const money = {
      baseCurrency: "CNY",
      originalByCurrency: { CNY: "100000" },
      convertedCny: "100000",
      converted: "100000",
      convertedHkd: null,
      targetCurrency: "CNY",
      conversion: "same-currency",
      fxSnapshotId: null,
      note: "现金基准可核对",
    } as const;
    return {
      todayProceeds: money,
      cashTotal: money,
      todayProceedsStatus: "zero",
      cashTotalStatus: "available",
      coverage: { included: 1, excluded: 0, missing: 0 },
      asOf: "2026-09-19T00:00:00.000Z",
      missingReasons: [],
      byScope: {},
      updatedAt: "2026-09-20T00:00:00.000Z",
    } satisfies CashSummary;
  }

  type CallerResponse = Response | Promise<Response>;
  type CallerResponseFactory = () => CallerResponse;

  function installCashCallerFetch(options: {
    baseline?: CashBaselineStorageState;
    baselineResponses?: Array<CallerResponse | CallerResponseFactory>;
    summary?: CashSummary;
    putResponses?: Array<CallerResponse | CallerResponseFactory>;
    summaryResponses?: Array<CallerResponse | CallerResponseFactory>;
    summaryResponsesAfterSave?: Array<CallerResponse | CallerResponseFactory>;
  } = {}) {
    const baseline = options.baseline ?? cashStorageState();
    const baselineResponses = [...(options.baselineResponses ?? [])];
    const summary = options.summary ?? cashSummary();
    const putBodies: unknown[] = [];
    const putResponses = [...(options.putResponses ?? [])];
    let reads = 0;
    const summaryResponses = [...(options.summaryResponses ?? [])];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const path = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (path.includes("/api/trading-room/cash/baselines") && method === "PUT") {
        putBodies.push(JSON.parse(String(init?.body ?? "{}")));
        const response = putResponses.shift();
        const result = typeof response === "function" ? response() : response ?? Response.json(baseline);
        if (!options.summaryResponsesAfterSave) return result;
        // Bootstrap and scope restoration may read summaries before the editor opens.
        const saved = await result;
        if (saved.ok) summaryResponses.push(...options.summaryResponsesAfterSave);
        return saved;
      }
      if (path.includes("/api/trading-room/cash/baselines")) {
        const response = baselineResponses.shift();
        return typeof response === "function" ? response() : response ?? Response.json(baseline);
      }
      if (path.includes("/api/trading-room/cash?")) {
        reads++;
        const response = summaryResponses.shift();
        return typeof response === "function" ? response() : response ?? Response.json(summary);
      }
      return Response.json(nextFrame);
    });
    return { putBodies, summaryReads: () => reads };
  }

  function productionStorageClient(executions: TradeExecution[]) {
    const client = createLegacySqliteClient();
    client.getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: null,
      executions,
      importHistory: [],
      instruments: [],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    return client;
  }

  function seedCanonicalSharedScope() {
    window.localStorage.setItem("tradereview:shared-scope:v2:default", JSON.stringify({
      nature: "simulation",
      accountIds: [TRADINGVIEW_CANONICAL_ACCOUNT_ID],
      reportCurrency: "original",
      simulationRunId: null,
    }));
  }

  function seedLiveSharedScope(accountId: string) {
    window.localStorage.setItem("tradereview:shared-scope:v2:default", JSON.stringify({
      nature: "live",
      accountIds: [accountId],
      reportCurrency: "original",
      simulationRunId: null,
    }));
  }

  async function openSettingsPage(user: TestUser) {
    await user.click(await screen.findByRole("button", { name: "设置" }));
    // The settings chunk now loads only on first entry.
    return screen.findByRole("region", { name: "设置" }, { timeout: 5000 });
  }

  async function openProductionAccountSettings(user: TestUser) {
    await openSettingsPage(user);
    await screen.findByRole("group", { name: "新增现金基准" });
  }

  it("uses the caller-owned tag cache and sends its suggestions to the existing patterns view", async () => {
    const user = userEvent.setup();
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient(tagSuggestionCallerExecutions())}
      />,
    );

    await screen.findByRole("region", { name: "交易库" });
    let callerInvocation: unknown[] | undefined;
    await waitFor(() => {
      callerInvocation = mockBuildCachedTagSuggestions.mock.calls.find((call) =>
        Array.isArray(call[1]) && call[1].length > 0,
      );
      expect(callerInvocation).toBeDefined();
    });
    expect(callerInvocation?.[2]).toEqual(expect.any(Object));
    expect(callerInvocation?.[3]).toEqual([]);
    expect(callerInvocation?.[4]).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));

    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "分析" }));
    const insights = await screen.findByRole("region", { name: "模式洞察" });
    await user.click(within(insights).getByRole("tab", { name: "模式分析" }));
    const suggestions = await screen.findByRole("region", { name: "待确认规则建议" });
    expect(within(suggestions).getByText(/同一回合记录到 2 笔开仓方向成交/)).toBeInTheDocument();
    await user.click(within(suggestions).getByRole("button", { name: /确认标签/ }));
    await waitFor(() => {
      expect(within(suggestions).getByRole("button", { name: /查看标签确认历史/ })).toBeInTheDocument();
      expect(mockBuildCachedTagSuggestions.mock.calls.some((call) =>
        Array.isArray(call[3]) && call[3].some((item) => item.status === "confirmed"),
      )).toBe(true);
    });
  });

  it("passes the typed cash storage history through the real workspace caller", async () => {
    const user = userEvent.setup();
    seedCanonicalSharedScope();
    const prior = {
      id: "cash-baseline-caller-v1",
      accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      currency: "CNY" as const,
      scope: { nature: "simulation" as const, simulationRunId: null },
      balance: "90000",
      asOf: "2026-09-18T00:00:00.000Z",
      source: "caller-fixture-v1",
      revision: 1,
      recordedAt: "2026-09-19T00:00:00.000Z",
    } satisfies CashBaselineHistoryRecord;
    installCashCallerFetch({ baseline: cashStorageState(cashRecord(), [prior]) });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([canonicalCashExecution()])}
      />,
    );

    await openProductionAccountSettings(user);

    expect(await screen.findByText("查看历史（1 条旧版本）")).toBeInTheDocument();
    expect(screen.getByText(/caller-fixture-v1/)).toBeInTheDocument();
  });

  const previousCashRevision = {
    id: "cash-baseline-caller",
    accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
    currency: "CNY" as const,
    scope: { nature: "simulation" as const, simulationRunId: null },
    balance: "100000",
    asOf: "2026-09-19T00:00:00.000Z",
    source: "caller-fixture",
    revision: 2,
    recordedAt: "2026-09-20T00:00:00.000Z",
  } satisfies CashBaselineHistoryRecord;

  async function leaveAndReopenCashSettings(user: TestUser) {
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    await screen.findByRole("region", { name: "交易库" });
    await openProductionAccountSettings(user);
    const panel = within(screen.getByRole("region", { name: "现金基准" }));
    expect(panel.getByRole("cell", { name: "120000" })).toBeVisible();
    expect(panel.getByRole("cell", { name: "caller-updated" })).toBeVisible();
    expect(panel.getByRole("cell", { name: "3" })).toBeVisible();
    expect(panel.getByText(/已保存现金基准，摘要暂未刷新/)).toBeVisible();
    const history = panel.getByRole("group", { name: "现金基准修订历史" });
    const revisions = within(history);
    if (!history.hasAttribute("open")) {
      await user.click(revisions.getByText("查看历史（1 条旧版本）"));
    }
    expect(revisions.getByText("CNY 100000")).toBeVisible();
    return panel;
  }

  it("keeps a successful typed save observable when summary refresh fails, then retries with reads only", async () => {
    const user = userEvent.setup();
    seedCanonicalSharedScope();
    const updated = cashRecord({ balance: "120000", source: "caller-updated", revision: 3, updatedAt: "2026-09-21T00:00:00.000Z" });
    const { putBodies, summaryReads } = installCashCallerFetch({
      baseline: cashStorageState(),
      putResponses: [Response.json(cashStorageState(updated, [previousCashRevision]))],
      summaryResponsesAfterSave: [
        () => Response.json({ error: { message: "摘要暂不可用" } }, { status: 503 }),
        () => Response.json(cashSummary()),
      ],
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([canonicalCashExecution()])}
      />,
    );

    await openProductionAccountSettings(user);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "120000");
    await user.clear(screen.getByLabelText("来源"));
    await user.type(screen.getByLabelText("来源"), "caller-updated");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({ accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID, source: "caller-updated", expectedRevision: 2 });
    expect(await screen.findByText(/已保存现金基准，摘要暂未刷新；请重试读取/)).toBeVisible();
    await leaveAndReopenCashSettings(user);
    const retry = await screen.findByRole("button", { name: "重试读取现金摘要" });
    const beforeRetry = summaryReads();
    await user.click(retry);
    await waitFor(() => expect(summaryReads()).toBe(beforeRetry + 1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "重试读取现金摘要" })).not.toBeInTheDocument());
    expect(putBodies).toHaveLength(1);
  });

  it("keeps the saved fact and read-only retry after repeated summary failures", async () => {
    const user = userEvent.setup();
    seedCanonicalSharedScope();
    const updated = cashRecord({ balance: "120000", source: "caller-updated", revision: 3, updatedAt: "2026-09-21T00:00:00.000Z" });
    const { putBodies, summaryReads } = installCashCallerFetch({
      baseline: cashStorageState(),
      putResponses: [() => Response.json(cashStorageState(updated, [previousCashRevision]))],
      summaryResponsesAfterSave: [
        () => Response.json({ error: { message: "摘要首次不可用" } }, { status: 503 }),
        () => Response.json({ error: { message: "摘要再次不可用" } }, { status: 503 }),
        () => Response.json(cashSummary()),
      ],
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([canonicalCashExecution()])}
      />,
    );

    await openProductionAccountSettings(user);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "120000");
    await user.clear(screen.getByLabelText("来源"));
    await user.type(screen.getByLabelText("来源"), "caller-updated");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(await screen.findByText(/已保存现金基准，摘要暂未刷新；请重试读取/)).toBeVisible();
    await leaveAndReopenCashSettings(user);
    const firstRetry = summaryReads();
    await user.click(screen.getByRole("button", { name: "重试读取现金摘要" }));
    await waitFor(() => expect(summaryReads()).toBe(firstRetry + 1));

    const cashPanel = screen.getByRole("region", { name: "现金基准" });
    expect(cashPanel).toBeTruthy();
    await waitFor(() => expect(within(cashPanel).getByRole("alert")).toHaveTextContent("摘要再次不可用"));
    expect(screen.getByText("已保存现金基准，摘要暂未刷新")).toBeVisible();
    expect(within(cashPanel).getByRole("cell", { name: "120000" })).toBeInTheDocument();
    const reopened = await leaveAndReopenCashSettings(user);
    expect(reopened.getByRole("alert")).toHaveTextContent("摘要再次不可用");
    expect(screen.getByRole("button", { name: "重试读取现金摘要" })).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);

    const secondRetry = summaryReads();
    await user.click(screen.getByRole("button", { name: "重试读取现金摘要" }));
    await waitFor(() => expect(summaryReads()).toBe(secondRetry + 1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "重试读取现金摘要" })).not.toBeInTheDocument());
    expect(screen.queryAllByText(/已保存现金基准，摘要暂未刷新/)).toHaveLength(0);
    expect(putBodies).toHaveLength(1);
  });

  it("drops a late save and summary failure after an actual caller scope A-B-A switch", async () => {
    const user = userEvent.setup();
    const accountA = "live-account-a";
    const accountB = "live-account-b";
    seedLiveSharedScope(accountA);
    const putResponse = deferred<Response>();
    let failSummaries = false;
    const saved = cashRecord({
      accountId: accountA,
      scope: { nature: "live", simulationRunId: null },
      balance: "120000",
      source: "late-save",
      revision: 3,
    });
    const { putBodies } = installCashCallerFetch({
      baseline: cashStorageState(cashRecord({ accountId: accountA, scope: { nature: "live", simulationRunId: null } })),
      putResponses: [() => putResponse.promise],
      summaryResponses: Array.from({ length: 8 }, () => () => failSummaries
        ? Response.json({ error: { message: "迟到摘要不可用" } }, { status: 503 })
        : Response.json(cashSummary())),
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([
          liveCashExecution(accountA, "实盘账户 A", "cash-caller-live-a"),
          liveCashExecution(accountB, "实盘账户 B", "cash-caller-live-b"),
        ])}
      />,
    );

    await openProductionAccountSettings(user);
    const scopeSelect = screen.getByLabelText("共享账户");
    await waitFor(() => {
      expect(within(screen.getByRole("region", { name: "现金基准" })).getByRole("cell", { name: "100000" })).toBeInTheDocument();
    });
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "120000");
    await user.clear(screen.getByLabelText("来源"));
    await user.type(screen.getByLabelText("来源"), "late-save");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(putBodies).toHaveLength(1);

    await user.selectOptions(scopeSelect, accountB);
    await waitFor(() => expect(screen.getByLabelText("共享账户")).toHaveValue(accountB));
    await user.selectOptions(screen.getByLabelText("共享账户"), accountA);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "现金基准" })).toBeVisible();
      expect(within(screen.getByRole("region", { name: "现金基准" })).getByRole("cell", { name: "100000" })).toBeInTheDocument();
    });

    failSummaries = true;
    await act(async () => { putResponse.resolve(Response.json(cashStorageState(saved))); });
    await waitFor(() => expect(screen.getByRole("button", { name: "保存现金基准" })).not.toBeDisabled());

    expect(screen.queryByText("已更新现金基准")).not.toBeInTheDocument();
    expect(screen.queryAllByText(/已保存现金基准，摘要暂未刷新/)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "重试读取现金摘要" })).not.toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
  });

  it("keeps a typed draft after a caller CAS conflict and saves again only after explicit reload", async () => {
    const user = userEvent.setup();
    seedCanonicalSharedScope();
    const current = cashRecord({ balance: "130000", source: "server-current", revision: 3, updatedAt: "2026-09-21T00:00:00.000Z" });
    const updated = cashRecord({ balance: "135000", source: "caller-resaved", revision: 4, updatedAt: "2026-09-22T00:00:00.000Z" });
    const { putBodies } = installCashCallerFetch({
      baseline: cashStorageState(),
      putResponses: [
        () => Response.json({ error: { code: "revision-conflict", message: "服务器版本已更新" }, current }, { status: 409 }),
        () => Response.json(cashStorageState(updated)),
      ],
      summaryResponses: [() => Response.json(cashSummary()), () => Response.json(cashSummary()), () => Response.json(cashSummary())],
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient([canonicalCashExecution()])}
      />,
    );

    await openProductionAccountSettings(user);
    const cashPanel = screen.getByRole("region", { name: "现金基准" });
    const editor = within(cashPanel);
    await user.click(await editor.findByRole("button", { name: "编辑" }));
    const amount = editor.getByRole("spinbutton", { name: "余额" });
    await user.clear(amount);
    await user.type(amount, "125000");
    await user.click(editor.getByRole("button", { name: "保存修改" }));

    expect(cashPanel).toBeTruthy();
    expect(await editor.findByRole("alert")).toHaveTextContent("服务器版本已更新");
    expect(amount).toHaveValue(125000);
    expect(putBodies[0]).toMatchObject({ expectedRevision: 2, balance: "125000" });

    await user.click(editor.getByRole("button", { name: "重新载入当前值" }));
    expect(editor.getByRole("spinbutton", { name: "余额" })).toHaveValue(130000);
    expect(editor.getByLabelText("来源")).toHaveValue("server-current");
    await user.clear(editor.getByRole("spinbutton", { name: "余额" }));
    await user.type(editor.getByRole("spinbutton", { name: "余额" }), "135000");
    await user.clear(editor.getByLabelText("来源"));
    await user.type(editor.getByLabelText("来源"), "caller-resaved");
    await user.click(editor.getByRole("button", { name: "保存修改" }));

    await waitFor(() => expect(putBodies).toHaveLength(2));
    expect(putBodies[1]).toMatchObject({ expectedRevision: 3, balance: "135000", source: "caller-resaved" });
    expect(await editor.findByRole("status")).toHaveTextContent("已更新现金基准");
  });

  it("opens production in the queue and stays on a rejected completion", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([availabilityExecution({id:"conflict-buy",row:1,side:"buy",executedAt:"2025-01-02T14:30:00Z"})]);
    const putReview = vi.fn().mockRejectedValue(new StorageHttpError(409,"stale-review","newer record exists"));
    const client = {...createLegacySqliteClient(),putReview};
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={client as SqliteHttpClient}
      />,
    );
    await enterImportedReviewFromLibrary();
    await screen.findByLabelText("图表工具栏");
    await user.selectOptions(screen.getByLabelText("复盘阶段"), "post-review");
    const dialog = await screen.findByRole("dialog", { name: "进入事后复盘？" });
    await user.click(within(dialog).getByRole("button", { name: "进入事后复盘" }));
    await waitFor(() => expect(screen.getByLabelText("复盘阶段")).toHaveValue("post-review"));
    openMoreRecords();
    const more = within(screen.getByLabelText("更多操作"));
    const completion = more.getByRole("button", { name: "完成本次复盘…" });
    await user.click(completion);
    const confirm = more.getByRole("button", { name: "保存并完成回合复盘" });
    await user.click(confirm);
    expect(more.getByText("交易回合尚未清仓，暂不能保存并完成。")).toBeVisible();
    expect(confirm).toBeEnabled();
    expect(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).toBeInTheDocument();
    expect(putReview).not.toHaveBeenCalled();
  });

  it("gold replay does not reveal the sale before the first bar is played", async () => {
    await renderGoldReplay();
    expect(await screen.findByRole("heading", { name: /示例金-甲/, level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
  });

  it("gold replay explains missing historical bars when stepping its first available day", async () => {
    const user = userEvent.setup();
    await renderGoldReplay();
    expect(screen.getByRole("button", { name: "下一根 K 线" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(screen.getByRole("button", { name: "下一根 K 线" })).toBeDisabled();
    expect(screen.getByLabelText(/行情时间 2026-06-26/)).toBeInTheDocument();
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
  });

  it("gold replay keeps cached historical bars before and after its first step", async () => {
    await renderGoldReplay(["2026-06-24","2026-06-25"]);
    expect(await screen.findByRole("heading", { name: /示例金-甲/, level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText(/行情时间 2026-06-25 .*；目前未显示成交/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(screen.getByLabelText(/行情时间 2026-06-26 .*；2026-06-26 10:22:15 · Asia\/Hong_Kong/)).toBeInTheDocument();
    openMoreRecords();
    expect(screen.getByRole("button", { name: "查看完整历史" })).toBeEnabled();
  });

  it("gold replay repairs the previously saved empty-chart entry cursor", async () => {
    await renderGoldReplay([], "2026-06-26T02:22:15Z");
    expect(screen.getByRole("combobox", { name: "交易回合" })).toBeInTheDocument();
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
  });

  it("gold replay preserves saved progress after its first completed bar", async () => {
    const client = createLegacySqliteClient();
    const reads: Array<{ kind: string; input?: unknown; status: string; detail?: unknown; signal?: AbortSignal }> = [];
    const diagnosticClient = {
      ...client,
      async getBootstrap() {
        const read = { kind: "bootstrap", status: "pending", detail: undefined as unknown };
        reads.push(read);
        try {
          const result = await client.getBootstrap();
          read.status = "fulfilled";
          read.detail = { executions: result.executions.length, reviewStates: result.reviewStates.length };
          return result;
        } catch (error) { read.status = "rejected"; read.detail = String(error); throw error; }
      },
      async getMarketData(input: Parameters<SqliteHttpClient["getMarketData"]>[0], signal?: AbortSignal) {
        const read = { kind: "market", input, status: "pending", detail: undefined as unknown, signal };
        reads.push(read);
        try {
          const result = await client.getMarketData(input, signal);
          read.status = "fulfilled";
          read.detail = { candles: result.candles?.length, dailyCandles: result.dailyCandles?.length, coverage: result.coverage?.length, intervalCoverage: result.intervalCoverage?.length };
          return result;
        } catch (error) { read.status = "rejected"; read.detail = String(error); throw error; }
      },
    } as SqliteHttpClient;
    try {
      await renderGoldReplay([], "2026-06-26T08:30:00.000Z", undefined, false, diagnosticClient);
    } catch (error) {
      console.error("Gold replay diagnostic", JSON.stringify(reads.map(({ signal, ...read }) => ({ ...read, aborted: signal?.aborted }))), document.body.outerHTML);
      throw error;
    }
    expect(screen.getByRole("combobox", { name: "交易回合" })).toBeInTheDocument();
    // An old review-state cursor alone must not reveal a future close in a new Recall draft.
    expect(screen.getByLabelText("行情时间 尚未揭示；目前未显示成交")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "下一根 K 线" }));
    await reenterGoldReplay(user);
    expect(screen.getByRole("button", { name: "下一根 K 线" })).toBeDisabled();
    expect(screen.getByLabelText(/行情时间 2026-06-26 .*；2026-06-26 10:22:15 · Asia\/Hong_Kong/)).toBeInTheDocument();
    openMoreRecords();
    expect(screen.getByRole("button", { name: "查看完整历史" })).toBeEnabled();
  });

  it("does not advance the training cursor when the target timeframe has no known candle yet", async () => {
    const user = userEvent.setup();
    await renderGoldReplay([], "2026-06-26T02:30:00.000Z", "2026-06-26T02:22:15Z", true);

    await user.click(screen.getByRole("button", { name: "切换到 1h" }));
    const cursor = screen.getByLabelText(/行情时间/).getAttribute("aria-label");
    await user.click(screen.getByRole("button", { name: "切换到 1D" }));

    expect(screen.getByRole("button", { name: "切换到 1D" })).toHaveClass("active");
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute("aria-label", cursor);
  });

  it("keeps an actual parent timeframe change in Recall's saved working graph", async () => {
    const user = userEvent.setup();
    await renderGoldReplay([], undefined, "2026-06-26T02:22:15Z", true);

    await user.click(screen.getByRole("button", { name: "切换到 1W" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "切换到 1W" })).toHaveClass("active"));
    await waitFor(() => {
      const saved = [...mockRecallRepository.documents.values()] as Array<ReturnType<typeof createRecallDocument>>;
      const latest = saved.at(-1);
      expect(latest?.working.timeframe).toBe("1W");
      const activePhase = latest?.working.phase ?? "holding";
      expect(latest?.working.phaseContexts?.[activePhase]?.timeframe).toBe("1W");
    }, { timeout: 2500 });
  }, 15_000);

  it("gold replay next execution lands on a market-open fill rather than the first bar close", async () => {
    const user = userEvent.setup();
    await renderGoldReplay([], undefined, "2026-06-26T01:30:00Z", true);
    await user.click(screen.getByRole("button", { name: "下一笔决策" }));
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
  });

  it("restores the prior sidebar layout after focusing the chart without changing the cursor", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("button", { name: "收起交易导航" });
    const cursor = screen.getByTestId("replay-cursor").getAttribute("data-cursor");
    await user.click(screen.getByRole("button", { name: "收起交易导航" }));
    await user.click(screen.getByRole("button", { name: "专注图表" }));
    expect(document.querySelector(".workspace")).toHaveClass("layout-left-hidden", "layout-right-hidden");
    await user.click(screen.getByRole("button", { name: "标准布局" }));
    // Standard layout restores the user's previously collapsed left navigation;
    // focus mode must not silently reopen it.
    expect(document.querySelector(".workspace")).toHaveClass("layout-left-hidden");
    expect(document.querySelector(".workspace")).not.toHaveClass("layout-right-hidden");
    expect(screen.getByTestId("replay-cursor")).toHaveAttribute("data-cursor", cursor);
  });

  it("retries manual revision with the same request and loads authoritative data", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "manual-original", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    const unrelated = { ...original, id: "manual-unrelated", executedAt: "2025-01-08T14:30:00.000Z", quantity: "77" };
    saveImportedExecutions([original, unrelated]);
    const client = mockSqliteClient.current as SqliteHttpClient;
    const read = client.getBootstrap.bind(client);
    let committed: TradeExecution[] | undefined;
    const getBootstrap = vi.spyOn(client, "getBootstrap").mockImplementation(async () => ({...await read(), ...(committed ? {executions: committed} : {})}));

    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    const revise = vi.spyOn(tradeRepairClient, "reviseChanges").mockRejectedValueOnce(new Error("请重试保存"));
    revise.mockImplementationOnce(async request => { const after = { ...request.changes[0].after!, quantity: "222" }; committed = [after, unrelated]; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: [after], removedIds: [] }; });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getAllByRole("button", {name:"编辑成交"})[0]);
    await user.clear(await screen.findByLabelText("数量"));
    await user.type(screen.getByLabelText("数量"), "200");
    await user.type(screen.getByLabelText("修订原因"), "核对数量");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    await screen.findByText("请重试保存", {}, {timeout: 10000});
    expect(screen.getByText("确认本次修订")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(2));
    expect(revise.mock.calls[0][0]).toEqual(revise.mock.calls[1][0]);
    expect(revise.mock.calls[1][0].changes[0].after?.quantity).toBe("200");
    await screen.findByText("修订已保存，成交与回合已更新。", {}, {timeout: 10000});
    expect(getBootstrap.mock.calls.length).toBeGreaterThan(1);
    await waitFor(() => expect(screen.getByText(/222/)).toBeInTheDocument());
    expect(screen.getByText(/77/)).toBeInTheDocument();
  }, 15_000);

  it("preserves fee and updated name across authoritative refresh", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-name-race", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => { committed = [request.changes[0].after!]; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: committed, removedIds: [] }; });
    const nameSave = deferred<void>();
    const client = mockSqliteClient.current as SqliteHttpClient;
    const originalMerge = client.mergeExecutions.bind(client);
    let persistedInstrument: typeof availabilityInstrument | undefined;
    const merge = vi.spyOn(client, "mergeExecutions").mockImplementation(async input => { if (input.instruments?.some(item => item.name === "Updated Name")) { await nameSave.promise; persistedInstrument = input.instruments[0]; } return originalMerge(input); });
    metadataRefreshMock.mockResolvedValue({ ...availabilityInstrument, name: "Updated Name" });
    const originalRead = client.getBootstrap.bind(client);
    let committed: TradeExecution[] | undefined;
    let pendingRead = false;
    const verification = deferred<void>();
    vi.spyOn(client, "getBootstrap").mockImplementation(async () => { if (committed && !pendingRead) { pendingRead = true; await verification.promise; } const snapshot = await originalRead(); return {...snapshot, ...(committed ? {executions: committed.map(row => persistedInstrument && row.instrument.id === persistedInstrument.id ? {...row, instrument: {...row.instrument, ...persistedInstrument}} : row)} : {}), ...(persistedInstrument ? {instruments: [...snapshot.instruments.filter(item => item.id !== persistedInstrument!.id), persistedInstrument]} : {})}; });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"更新当前股票行情"}));
    await waitFor(() => expect(merge).toHaveBeenCalledWith(expect.objectContaining({ instruments: expect.arrayContaining([expect.objectContaining({name:"Updated Name"})]), executions: [] })));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.clear(await screen.findByLabelText(/费用（已知/)); await user.type(screen.getByLabelText(/费用（已知/), "7");
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    await waitFor(() => expect(pendingRead).toBe(true));
    await act(async () => nameSave.resolve());
    await waitFor(() => expect(screen.getByText(/10 @.*费用 7/)).toBeInTheDocument());
    expect(screen.queryByText("修订已保存，成交与回合已更新。")).not.toBeInTheDocument();
    await act(async () => verification.resolve());
    expect(await screen.findByText("修订已保存，成交与回合已更新。", {}, {timeout: 10000})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"关闭数据检查"}));
    await waitFor(() => expect(screen.getAllByText(/Updated Name/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/修订已保存，但本地数据或回合核对未完成/)).not.toBeInTheDocument();
  }, 20_000);

  it("preserves quantity fee and updated name across authoritative refresh", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-name-race", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => { committed = [request.changes[0].after!]; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: committed, removedIds: [] }; });
    const nameSave = deferred<void>();
    const client = mockSqliteClient.current as SqliteHttpClient;
    const originalMerge = client.mergeExecutions.bind(client);
    let persistedInstrument: typeof availabilityInstrument | undefined;
    const merge = vi.spyOn(client, "mergeExecutions").mockImplementation(async input => { if (input.instruments?.some(item => item.name === "Updated Name")) { await nameSave.promise; persistedInstrument = input.instruments[0]; } return originalMerge(input); });
    metadataRefreshMock.mockResolvedValue({ ...availabilityInstrument, name: "Updated Name" });
    const originalRead = client.getBootstrap.bind(client);
    let committed: TradeExecution[] | undefined;
    let pendingRead = false;
    const verification = deferred<void>();
    vi.spyOn(client, "getBootstrap").mockImplementation(async () => { if (committed && !pendingRead) { pendingRead = true; await verification.promise; } const snapshot = await originalRead(); return {...snapshot, ...(committed ? {executions: committed.map(row => persistedInstrument && row.instrument.id === persistedInstrument.id ? {...row, instrument: {...row.instrument, ...persistedInstrument}} : row)} : {}), ...(persistedInstrument ? {instruments: [...snapshot.instruments.filter(item => item.id !== persistedInstrument!.id), persistedInstrument]} : {})}; });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"更新当前股票行情"}));
    await waitFor(() => expect(merge).toHaveBeenCalledWith(expect.objectContaining({ instruments: expect.arrayContaining([expect.objectContaining({name:"Updated Name"})]), executions: [] })));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.clear(await screen.findByLabelText("数量")); await user.type(screen.getByLabelText("数量"), "222");
    await user.clear(await screen.findByLabelText(/费用（已知/)); await user.type(screen.getByLabelText(/费用（已知/), "7");
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    await waitFor(() => expect(pendingRead).toBe(true));
    await act(async () => nameSave.resolve());
    await waitFor(() => expect(screen.getByText(/222 @.*费用 7/)).toBeInTheDocument());
    expect(screen.queryByText("修订已保存，成交与回合已更新。")).not.toBeInTheDocument();
    await act(async () => verification.resolve());
    expect(await screen.findByText("修订已保存，成交与回合已更新。", {}, {timeout: 10000})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"关闭数据检查"}));
    // Opening quantity is part of the episode ID. Check the refreshed name
    // in the library after explicitly leaving the invalidated episode.
    expect(screen.getByText("原交易回合已变化，请重新选择。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "前往交易库选择回合" }));
    await waitFor(() => expect(screen.getAllByText(/Updated Name/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/修订已保存，但本地数据或回合核对未完成/)).not.toBeInTheDocument();
  }, 20_000);

  it("reports changed episode identity after a quantity revision", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-quantity", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => { committed = [{...request.changes[0].after!, executedAt: "2025-01-09T14:30:00.000Z"}]; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: committed, removedIds: [] }; });
    const client = mockSqliteClient.current as SqliteHttpClient;
    const read = client.getBootstrap.bind(client);
    let committed: TradeExecution[] | undefined;
    vi.spyOn(client, "getBootstrap").mockImplementation(async () => ({...await read(), ...(committed ? {executions: committed} : {})}));

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.clear(await screen.findByLabelText("数量")); await user.type(screen.getByLabelText("数量"), "222");
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    expect(await screen.findByText("修订已保存，成交与回合已更新。", {}, {timeout: 10000})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"关闭数据检查"}));
    expect(screen.getAllByText(/原回合身份发生变化/).length).toBeGreaterThan(0);
  }, 20_000);

  it("reports a committed revision when authoritative refresh fails", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-apply-error", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    const client = mockSqliteClient.current as SqliteHttpClient;
    const read = client.getBootstrap.bind(client);
    let failNext = false;
    vi.spyOn(client, "getBootstrap").mockImplementation(async () => { if (failNext) { failNext = false; throw new Error("authoritative read failed"); } return read(); });
    const revise = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => { failNext = true; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: [request.changes[0].after!], removedIds: [] }; });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    {
      await user.click(screen.getByRole("button", {name:"确认保存修订"}));
      expect(await screen.findByRole("button", {name:"重新载入已保存数据"})).toBeInTheDocument();
      expect(screen.queryByRole("button", {name:"确认保存修订"})).not.toBeInTheDocument();
      expect(revise).toHaveBeenCalledOnce();
    }
  }, 15_000);

  it("recovers both committed revisions after authoritative refresh fails", async () => {
    const user = userEvent.setup();
    const first = availabilityExecution({ id: "recovery-first", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    const second = availabilityExecution({ id: "recovery-second", row: 2, side: "buy", executedAt: "2025-01-07T15:30:00.000Z" });
    saveImportedExecutions([first, second]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    let authoritative = [first, second];
    const client = mockSqliteClient.current as SqliteHttpClient;
    const originalBootstrap = client.getBootstrap.bind(client);
    let failNext = false;
    const getBootstrap = vi.spyOn(client, "getBootstrap").mockImplementation(async () => { if (failNext) { failNext = false; throw new Error("authoritative read failed"); } return {...(await originalBootstrap()), executions: authoritative}; });
    vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => {
      const after = request.changes[0].after!;
      authoritative = authoritative.map(row => row.id === after.id ? after : row);
      if (after.fee === "7") failNext = true;
      return {revision:{...request, recordedAt:"2026-09-06T00:00:00Z"}, upserts:[after], removedIds:[]};
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button",{name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getAllByRole("button",{name:"编辑成交"})[0]);
    await user.clear(await screen.findByLabelText(/费用（已知/)); await user.type(screen.getByLabelText(/费用（已知/),"7");
    await user.type(screen.getByLabelText("修订原因"),"核对第一笔"); await user.click(screen.getByRole("button",{name:"预览修改"}));
    await user.click(screen.getByRole("button",{name:"确认保存修订"})); expect(await screen.findByRole("button",{name:"重新载入已保存数据"})).toBeInTheDocument();
    const count = getBootstrap.mock.calls.length;
    await user.click(screen.getAllByRole("button",{name:"编辑成交"})[1]);
    await user.clear(await screen.findByLabelText(/费用（已知/)); await user.type(screen.getByLabelText(/费用（已知/),"9");
    await user.type(screen.getByLabelText("修订原因"),"核对第二笔"); await user.click(screen.getByRole("button",{name:"预览修改"})); await user.click(screen.getByRole("button",{name:"确认保存修订"}));
    await waitFor(() => expect(getBootstrap.mock.calls.length).toBeGreaterThan(count));
    expect(getBootstrap.mock.calls.length).toBeGreaterThan(count);
    const after = (await client.getBootstrap()).executions;
    expect(after.find((row: TradeExecution) => row.id === first.id)?.fee).toBe("7");
    expect(after.find((row: TradeExecution) => row.id === second.id)?.fee).toBe("9");
  }, 20_000);

  it("ignores an authoritative refresh after the dialog is unmounted", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-stale", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async request => { armed = true; return { revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: [request.changes[0].after!], removedIds: [] }; });
    const client = mockSqliteClient.current as SqliteHttpClient;
    const read = client.getBootstrap.bind(client);
    let armed = false;
    let finish!: () => void;
    vi.spyOn(client, "getBootstrap").mockImplementation(async () => { const result = await read(); if (armed) await new Promise<void>(resolve => { finish = resolve; }); return result; });
    const view = render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    await waitFor(() => expect(finish).toBeDefined());
    view.unmount();
    await act(async () => finish());
    expect(screen.queryByText(/原回合身份发生变化/)).not.toBeInTheDocument();
  }, 15_000);

  it("does not reload the workspace when a delayed revision returns after unmount", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "identity-delayed", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    saveImportedExecutions([original]);
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    let finish!: () => void;
    const revise = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(request => new Promise(resolve => { finish = () => resolve({ revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" }, upserts: [request.changes[0].after!], removedIds: [] }); }));
    const getBootstrap = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "getBootstrap");
    const view = render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        activeAliasLoader={testRevisionAliases}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"编辑成交"}));
    await user.type(await screen.findByLabelText("修订原因"), "核对");
    await user.click(screen.getByRole("button", {name:"预览修改"}));
    await user.click(screen.getByRole("button", {name:"确认保存修订"}));
    expect(revise).toHaveBeenCalledOnce();
    const reads = getBootstrap.mock.calls.length;
    view.unmount();
    await act(async () => finish());
    expect(getBootstrap).toHaveBeenCalledTimes(reads);
  }, 15_000);

  // Includes import preview, audit rejection, and retry with the original request.
  it("supplements only the selected stock account and retries the same audited request", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "scope-original", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    const added = { ...original, id: "scope-added", executedAt: "2025-01-08T14:30:00.000Z" };
    saveImportedExecutions([original]);
    const merge = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "mergeExecutions");
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    const revise = vi.spyOn(tradeRepairClient, "revise").mockRejectedValueOnce(new Error("请重试保存"));
    revise.mockImplementationOnce(async request => ({ executions: [original, request.changes[0].after!], revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" } }));
    mockDispatcher.mockResolvedValue({ broker: "tiger", records: [added, {...added,id:"other-account",accountId:"other"}, {...added,id:"other-stock",instrument:{...added.instrument,id:"US:AAPL",symbol:"AAPL"}}], candidates: [], exclusions: [], diagnostics: [], blocked: false });
    mockEnrichment.mockImplementation(async (parsed: StatementParseResult) => ({broker:parsed.broker,importable:parsed.records,unresolved:[],exclusions:[],diagnostics:[],cacheHits:0}));
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"为本股补充文件"}));
    merge.mockClear(); mockMarketDataSync.mockClear();
    const file = new File(["test"], "supplement.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("导入交易记录"), file);
    await waitFor(() => expect(mockDispatcher).toHaveBeenCalledWith(file));
    expect(mockDispatcher).toHaveBeenCalledOnce();
    await waitFor(() => expect(mockEnrichment).toHaveBeenCalledOnce());
    const confirm = await screen.findByRole("button", {name:"确认补充当前股票成交"});
    expect(screen.getByText(/范围外排除 2 笔/)).toBeInTheDocument();
    expect(revise).not.toHaveBeenCalled();
    await user.click(confirm);
    await screen.findAllByText("请重试保存");
    await user.click(screen.getByRole("button", {name:"确认补充当前股票成交"}));
    await waitFor(()=>expect(revise).toHaveBeenCalledTimes(2));
    expect(revise.mock.calls[0][0]).toEqual(revise.mock.calls[1][0]);
    expect(revise.mock.calls[0][0].changes).toEqual([{before:null,after:expect.objectContaining({id:added.id,accountId:original.accountId,instrument:original.instrument})}]);
    expect(merge).not.toHaveBeenCalled(); expect(mockMarketDataSync).not.toHaveBeenCalled();
  }, 15_000);

  it("promotes a previously hydrated stock after a supplement changes its daily range", async () => {
    const user = userEvent.setup();
    const original = availabilityExecution({ id: "range-original", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" });
    const added = { ...original, id: "range-added", executedAt: "2024-12-07T14:30:00.000Z" };
    const others = ["AAA", "BBB", "CCC"].map(symbol => ({ id: `US:${symbol}`, symbol, name: symbol, market: "US" as const, currency: "USD" as const }));
    vi.spyOn(tradeRepairClient, "history").mockResolvedValue([]);
    vi.spyOn(tradeRepairClient, "revise").mockImplementation(async request => ({ executions: [...others.map((instrument, index) => ({ ...original, id: `range-other-${index}`, instrument })), original, request.changes[0].after!], revision: { ...request, recordedAt: "2026-09-06T00:00:00Z" } }));
    mockDispatcher.mockResolvedValue({ broker: "tiger", records: [added], candidates: [], exclusions: [], diagnostics: [], blocked: false });
    mockEnrichment.mockImplementation(async (parsed: StatementParseResult) => ({broker:parsed.broker,importable:parsed.records,unresolved:[],exclusions:[],diagnostics:[],cacheHits:0}));
    const empty = { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
    const held = deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>();
    vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "getBootstrap").mockResolvedValue({ schemaVersion: 1, migration: null, executions: [...others.map((instrument, index) => ({ ...original, id: `range-other-${index}`, instrument })), original], importHistory: [], instruments: [...others, availabilityInstrument], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [], settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } });
    const calls = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "getMarketData").mockImplementation(async input => input.interval === "1D" && others.some(item => item.id === input.instrumentId) ? held.promise : empty);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={mockSqliteClient.current as SqliteHttpClient}
        legacyStateExporter={async () => null}
      />,
    );
    await waitFor(() => expect(calls.mock.calls.filter(([input]) => input.interval === "1D")).toHaveLength(3));
    await enterImportedReviewFromLibrary("小鹏汽车");
    await waitFor(() => expect(calls.mock.calls.filter(([input]) => input.interval === "1D" && input.instrumentId === original.instrument.id)).toHaveLength(1));
    await user.click(await findRecallRepairAction());
    await user.click(screen.getByRole("button", {name:"查看完整数据并暂停复盘"}));
    await user.click(screen.getByRole("button", {name:"为本股补充文件"}));
    const file = new File(["test"], "supplement.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("导入交易记录"), file);
    await waitFor(() => expect(mockDispatcher).toHaveBeenCalledWith(file));
    expect(mockDispatcher).toHaveBeenCalledOnce();
    await waitFor(() => expect(mockEnrichment).toHaveBeenCalledOnce());
    await user.click(await screen.findByRole("button", {name:"确认补充当前股票成交"}));
    await waitFor(() => expect(calls.mock.calls.filter(([input]) => input.interval === "1D" && input.instrumentId === original.instrument.id)).toHaveLength(2));
    const targetReads = calls.mock.calls.filter(([input]) => input.interval === "1D" && input.instrumentId === original.instrument.id);
    expect(targetReads[1][0].start).not.toBe(targetReads[0][0].start);
    await act(async () => { held.resolve(empty); await held.promise; });
  }, 20_000);

  it("boots from the SQLite bootstrap response without reading legacy execution storage", async () => {
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: null,
      executions: [availabilityExecution({
        id: "sqlite-xpev",
        row: 1,
        side: "buy",
        executedAt: "2025-01-07T14:30:00.000Z",
      })],
      importHistory: [],
      instruments: [availabilityInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: {
        version: 1,
        showGrid: true,
        showVolume: true,
        showExecutions: true,
        showAverageCost: true,
        colorScheme: "teal-red",
      },
    } satisfies StorageBootstrap);
    const legacyRead = vi.spyOn(
      await import("../lib/storage/import-library"),
      "loadImportedExecutions",
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...createLegacySqliteClient(), getBootstrap } as SqliteHttpClient}
      />,
    );
    await waitFor(() => expect(getBootstrap).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByLabelText("SQLite 存储状态")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "交易库" })).toBeInTheDocument();
    expect(getBootstrap).toHaveBeenCalledOnce();
    expect(legacyRead).not.toHaveBeenCalled();
  });

  it("does not save review state while hydrating the full trade library", async () => {
    const client = createLegacySqliteClient();
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1, migration: null,
      executions: [availabilityExecution({ id: "library-read", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" })],
      importHistory: [], instruments: [availabilityInstrument], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const getMarketData = vi.fn(async () => ({ candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] }));
    const putReviewState = vi.fn(client.putReviewState);
    render(<TradeReviewWorkspace initialFrame={initialFrame} showDemo={false}
      homeLibraryEntry={{ accounts: [], market: "all", from: null, to: null }}
      storageClient={{ ...client, getBootstrap: vi.fn().mockResolvedValue(bootstrap), getMarketData, putReviewState } as SqliteHttpClient} />);
    await waitFor(() => expect(getMarketData).toHaveBeenCalled());
    await screen.findByText("小鹏汽车");
    expect(putReviewState).not.toHaveBeenCalled();
  });

  it("does not re-read every instrument market cache when metadata hydration updates presentation", async () => {
    const otherInstrument = {
      id: "US:OTHER",
      symbol: "OTHER",
      name: "Other Corporation",
      market: "US" as const,
      currency: "USD" as const,
    };
    const selectedInstrument = { ...availabilityInstrument, name: "XPeng Inc" };
    const executions = [
      { ...availabilityExecution({ id: "hydration-xpev", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }), instrument: selectedInstrument },
      { ...availabilityExecution({ id: "hydration-other", row: 2, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }), instrument: otherInstrument },
    ];
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1,
      migration: null,
      executions,
      importHistory: [],
      instruments: [selectedInstrument, otherInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue(bootstrap);
    const getInstrumentMetadata = vi.fn(async (ids: string[]) => ({ instruments: bootstrap.instruments.filter(i => ids.includes(i.id)).map(i => i.id === "US:XPEV" ? { ...i, localizedName: { name: "小鹏汽车（刷新）", locale: "zh-CN" as const, source: "nasdaq", resolvedAt: "2026-09-12T00:00:00.000Z" } } : i) }));
    const getMarketData = vi.fn(async () => ({ candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] }));
    const putReviewState = vi.fn(client.putReviewState);
    const metadataResponse = deferred<Response>();
    vi.mocked(fetch).mockImplementation(async input => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname !== "/api/instruments/resolve") return Response.json(nextFrame);
      const symbol = url.searchParams.get("symbol") ?? "UNKNOWN";
      return metadataResponse.promise.then(() => Response.json({
          market: "US",
          symbol,
          name: `${symbol} 中文名`,
          assetType: "stock",
          source: "nasdaq",
          confidence: "official",
          resolvedAt: "2026-09-12T00:00:00.000Z",
        }));
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getInstrumentMetadata, putInstrumentMetadata: vi.fn().mockResolvedValue(undefined), getMarketData, putReviewState } as SqliteHttpClient}
      />,
    );
    await enterImportedReviewFromLibrary("XPeng Inc");
    await findRecallRepairAction();
    // Homepage hydration reads one combined daily/coverage payload per
    // instrument; opening the selected replay reads the hourly payload and
    // only falls back to the legacy interval when hourly is empty.
    await waitFor(() => expect(getMarketData).toHaveBeenCalledTimes(4));
    expect(mockBuildIntradaySyncRanges).toHaveBeenCalledTimes(1);
    const writesBeforeMetadata = putReviewState.mock.calls.length;
    const cursorBeforeMetadata = screen.getByLabelText(/行情时间 .*；/).getAttribute("aria-label");
    await act(async () => { metadataResponse.resolve(Response.json({})); });
    await waitFor(() => expect(getInstrumentMetadata).toHaveBeenCalled());
    expect(getBootstrap).toHaveBeenCalledTimes(1);
    expect(getInstrumentMetadata.mock.calls.flatMap(([ids]) => ids).sort()).toEqual(["US:OTHER", "US:XPEV"]);
    await waitFor(() => expect(putReviewState).toHaveBeenCalledTimes(writesBeforeMetadata));
    expect(getMarketData.mock.calls).toHaveLength(4);
    expect(screen.getByLabelText(/行情时间 .*；/)).toHaveAttribute("aria-label", cursorBeforeMetadata);
    await userEvent.click(screen.getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    await userEvent.click(within(library).getByRole("tab", { name: "按回合浏览" }));
    await within(library).findByText("小鹏汽车（刷新）");
  });

  it("hydrates the trade library with daily data only until a replay consumer is opened", async () => {
    const otherInstrument = {
      id: "US:ZZZ",
      symbol: "ZZZ",
      name: "Other Corporation",
      market: "US" as const,
      currency: "USD" as const,
    };
    const executions = [
      availabilityExecution({ id: "daily-first-xpev-buy", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }),
      availabilityExecution({ id: "daily-first-xpev-sell", row: 2, side: "sell", executedAt: "2025-01-08T14:30:00.000Z" }),
      { ...availabilityExecution({ id: "daily-first-zzz", row: 3, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }), instrument: otherInstrument },
    ];
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1,
      migration: null,
      executions,
      importHistory: [],
      instruments: [availabilityInstrument, otherInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue(bootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async () => ({
      candles: [],
      dailyCandles: [],
      intervalCoverage: [],
      coverage: [],
    }));

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData } as SqliteHttpClient}
      />,
    );
    await screen.findByRole("region", { name: "交易库" });
    await waitFor(() => expect(getMarketData).toHaveBeenCalledTimes(2));

    expect(getMarketData.mock.calls.map(([input]) => input.instrumentId)).toEqual([
      "US:ZZZ",
      "US:XPEV",
    ]);
    expect(getMarketData.mock.calls.every(([input]) => input.interval === "1D" && input.dailyOnly === true)).toBe(true);
    expect(mockBuildIntradaySyncRanges).not.toHaveBeenCalled();
  });

  it("keeps saved intraday replay state pending until lazy data settles", async () => {
    const user = userEvent.setup();
    const execution = availabilityExecution({
      id: "pending-replay-xpev",
      row: 1,
      side: "buy",
      executedAt: "2025-01-07T14:30:00.000Z",
    });
    const [episode] = buildTradeEpisodes([execution]);
    const savedDocument = createRecallDocument(episode, "2025-01-08T00:00:00.000Z");
    mockRecallRepository.documents.set(episode.id, {
      ...savedDocument,
      working: {
        ...savedDocument.working,
        timeframe: "15m",
        cursor: "2025-01-07T14:45:00.000Z",
      },
    });
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1,
      migration: null,
      executions: [execution],
      importHistory: [],
      instruments: [availabilityInstrument],
      reviews: [],
      reviewStates: [{
        version: 2,
        episodeId: episode.id,
        replayCursor: "2025-01-07T14:45:00.000Z",
        timeframe: "15m",
        activePanelTab: "stats",
        drawings: [],
      }],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const client = createLegacySqliteClient();
    const putReviewState = vi.fn(client.putReviewState);
    const daily = deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>();
    const intraday = deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>();
    const getBootstrap = vi.fn().mockResolvedValue(bootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async input => {
      if (input.interval === "1D") return daily.promise;
      if (input.interval === "1h") return { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
      return intraday.promise;
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData, putReviewState } as SqliteHttpClient}
      />,
    );
    await waitFor(() => expect(getMarketData).toHaveBeenCalled());
    expect(screen.queryByLabelText("图表工具栏")).not.toBeInTheDocument();

    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    await user.click(within(library).getByRole("tab", { name: "按标的浏览" }));
    const stockRow = within(library).getByRole("button", { name: /^展开.*交易回合（[^，]+，[^）]+）$/ });
    await user.click(stockRow);
    await user.click(within(library).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    expect(await screen.findByLabelText("交易复盘图表工作区")).toHaveAttribute("aria-busy", "true");

    daily.resolve({ candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] });
    await waitFor(() => expect(getMarketData.mock.calls.some(([input]) => input.interval === "15m")).toBe(true));
    expect(screen.queryByLabelText("图表工具栏")).not.toBeInTheDocument();

    await user.click(within(screen.getByRole("navigation", { name: "主导航" })).getByRole("button", { name: "交易库" }));
    const secondLibrary = await screen.findByRole("region", { name: "交易库" });
    const writesBeforeOldResponse = putReviewState.mock.calls.length;
    await act(async () => { intraday.resolve({
      candles: [{
        instrumentId: availabilityInstrument.id,
        interval: "15m",
        timestamp: "2025-01-07T14:30:00.000Z",
        knowledgeAt: "2025-01-07T14:45:00.000Z",
        open: "10",
        high: "11",
        low: "9",
        close: "10.5",
        volume: "1000",
        currency: "USD",
        provider: "yahoo",
        providerSymbol: "XPEV",
        adjustmentMode: "raw",
        fetchedAt: "2025-01-08T00:00:00.000Z",
      }],
      dailyCandles: [],
      intervalCoverage: [],
      coverage: [],
    }); await intraday.promise; });
    expect(putReviewState).toHaveBeenCalledTimes(writesBeforeOldResponse);
    expect(screen.getByRole("region", { name: "交易库" })).toBeInTheDocument();
    expect(screen.queryByLabelText("图表工具栏")).not.toBeInTheDocument();

    // The old completion must not restore its cursor into the new navigation.

    await user.click(within(secondLibrary).getByRole("tab", { name: "按标的浏览" }));
    const secondRow = within(secondLibrary).getByRole("button", { name: /^(展开|收起).*交易回合（[^，]+，[^）]+）$/ });
    if (secondRow.getAttribute("aria-expanded") !== "true") await user.click(secondRow);
    await user.click(within(secondLibrary).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    await waitFor(() => expect(screen.queryByLabelText("交易复盘图表工作区")).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "切换到 15m" })).toBeEnabled();
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("2025-01-07 09:45:00 · America/New_York"),
    );
  });

  it("retries a holding valuation from data health with daily data only", async () => {
    const execution = availabilityExecution({
      id: "homepage-retry-xpev",
      row: 1,
      side: "buy",
      executedAt: "2025-01-07T14:30:00.000Z",
    });
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1,
      migration: null,
      executions: [execution],
      importHistory: [],
      instruments: [availabilityInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue(bootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async () => ({
      candles: [],
      dailyCandles: [],
      intervalCoverage: [],
      coverage: [],
    }));
    const putMarketData = vi.fn().mockResolvedValue({ ok: true });
    const putMarketDataJob = vi.fn().mockImplementation(async (job) => job);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry({ view: "data" })}
        initialView="data"
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{
          ...client,
          getBootstrap,
          getMarketData,
          putMarketData,
          putMarketDataJob,
        } as SqliteHttpClient}
      />,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "数据健康" }));
    const quality = await screen.findByRole("region", { name: "数据质量明细" });
    const retry = await within(quality).findByRole("button", { name: "重试持仓估值行情" });
    const initialReads = getMarketData.mock.calls.length;
    await user.click(retry);
    await waitFor(() => expect(getMarketData.mock.calls.length).toBeGreaterThan(initialReads));
    const retries = getMarketData.mock.calls.slice(initialReads);
    expect(retries.every(([input]) => input.interval === "1D")).toBe(true);
    expect(retries.some(([input]) => input.interval === "1h" || input.interval === "15m")).toBe(false);
  });

  it("does not label daily-only partial coverage as overall market data availability", async () => {
    const execution = availabilityExecution({
      id: "daily-only-xpev",
      row: 1,
      side: "buy",
      executedAt: "2025-01-07T14:30:00.000Z",
    });
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: availabilityInstrument.id,
      candles: [
        {
          instrumentId: availabilityInstrument.id,
          tradingDate: "2025-01-07",
          open: "10",
          high: "11",
          low: "9",
          close: "10.5",
          volume: "1000",
          currency: "USD",
          provider: "yahoo",
          providerSymbol: "XPEV",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-08T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2023-12-04",
          endDate: "2025-02-11",
          status: "partial",
          provider: "yahoo",
          fetchedAt: "2025-01-08T00:00:00.000Z",
          missingTradingDates: ["2025-01-06"],
        },
      ],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: {
        sourceFingerprint: "daily-only",
        inserted: 0,
        duplicate: 0,
        conflict: 0,
        failed: 0,
        validationDigest: "daily-only",
      },
      executions: [execution],
      importHistory: [],
      instruments: [availabilityInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: {
        version: 1,
        showGrid: true,
        showVolume: true,
        showExecutions: true,
        showAverageCost: true,
        colorScheme: "teal-red",
      },
    } satisfies StorageBootstrap);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap } as SqliteHttpClient}
      />,
    );
    await enterImportedReviewFromLibrary("小鹏汽车");

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "切换到 1D" })).toBeEnabled(),
    );
    await userEvent.setup().click(
      await screen.findByRole("button", { name: "行情数据详情" }),
    );
    expect(screen.getByText("行情源待连接")).toBeInTheDocument();
  });

  it("marks a short hourly cache as updatable even when daily data is absent", async () => {
    const execution = availabilityExecution({
      id: "hourly-only-xpev",
      row: 1,
      side: "buy",
      executedAt: "2025-01-07T14:30:00.000Z",
    });
    saveImportedExecutions([execution]);
    await cacheAvailabilityCandles(["2025-01-07T14:30:00.000Z"]);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 1h" }),
      ).toBeEnabled(),
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "行情数据详情" }));
    expect(screen.getByText("行情可更新")).toBeInTheDocument();
  });

  it.each([false, true])("promotes queued selected daily hydration (exit=%s)", async (exit) => {
    const others = ["AAA", "BBB", "CCC"].map(symbol => ({ id: `US:${symbol}`, symbol, name: symbol, market: "US" as const, currency: "USD" as const }));
    const executions = [...others.map((instrument, index) => ({ ...availabilityExecution({ id: `held-${index}`, row: index + 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }), instrument })), availabilityExecution({ id: "target", row: 4, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" })];
    const empty = { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
    const pending = [...others, availabilityInstrument].map(() => deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>());
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({ schemaVersion: 1, migration: null, executions, importHistory: [], instruments: [...others, availabilityInstrument], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [], settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" } } satisfies StorageBootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async input => {
      const index = [...others, availabilityInstrument].findIndex(item => item.id === input.instrumentId);
      if (input.interval === "1D" && index >= 0) return pending[index].promise;
      if (input.interval === "1h" && input.instrumentId === availabilityInstrument.id) return { ...empty, candles: [{ instrumentId: availabilityInstrument.id, interval: "1h", timestamp: "2025-01-07T14:00:00.000Z", knowledgeAt: "2025-01-07T15:00:00.000Z", open: "10", high: "11", low: "9", close: "10.5", volume: "1000", currency: "USD", provider: "yahoo", providerSymbol: "XPEV", adjustmentMode: "raw", fetchedAt: "2025-01-08T00:00:00.000Z" }] };
      return empty;
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData } as SqliteHttpClient}
      />,
    );
    const dailyCalls = () => getMarketData.mock.calls.filter(([input]) => input.interval === "1D");
    await waitFor(() => expect(dailyCalls()).toHaveLength(3));
    const background = dailyCalls();
    expect(background.map(([input]) => input.instrumentId).sort()).toEqual(others.map(item => item.id));
    const user = userEvent.setup();
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    await user.click(within(library).getByRole("tab", { name: "按标的浏览" }));
    await user.click(within(library).getByRole("button", { name: /^展开.*小鹏汽车.*交易回合（[^，]+，[^）]+）$/ }));
    await user.click(within(library).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    await waitFor(() => expect(dailyCalls().filter(([input]) => input.instrumentId === availabilityInstrument.id)).toHaveLength(1));
    const signal = dailyCalls().find(([input]) => input.instrumentId === availabilityInstrument.id)?.[1];
    if (exit) await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    expect(signal?.aborted).toBe(false);
    await act(async () => { pending[3].resolve({ ...empty, dailyCandles: [{ instrumentId: availabilityInstrument.id, tradingDate: "2025-01-07", open: "10", high: "11", low: "9", close: "10.5", volume: "1000", currency: "USD", provider: "yahoo", providerSymbol: "XPEV", adjustmentMode: "raw", fetchedAt: "2025-01-08T00:00:00.000Z" }] }); await pending[3].promise; });
    if (exit) {
      expect(screen.getByRole("region", { name: "交易库" })).toBeInTheDocument();
      const reopened = screen.getByRole("region", { name: "交易库" });
      await user.click(within(reopened).getByRole("tab", { name: "按标的浏览" }));
      const expand = within(reopened).queryByRole("button", { name: /^展开.*小鹏汽车.*交易回合（[^，]+，[^）]+）$/ });
      if (expand) await user.click(expand);
      await user.click(within(reopened).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    }
    const toolbar = within(await screen.findByLabelText("图表工具栏"));
    await waitFor(() => expect(toolbar.getByRole("button", { name: "切换到 1h" })).toBeEnabled());
    const hourlyCalls = getMarketData.mock.calls.filter(([input]) => input.interval === "1h" && input.instrumentId === availabilityInstrument.id);
    expect(hourlyCalls).toHaveLength(1);
    expect(hourlyCalls[0][1]?.aborted).toBe(false);
    expect(await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "复盘阶段" })).toHaveValue("pre-entry");
    expect(screen.getByLabelText("行情时间 尚未揭示；目前未显示成交")).toBeInTheDocument();
    for (const [, backgroundSignal] of background) expect(backgroundSignal?.aborted).toBe(false);
    for (const item of pending.slice(0, 3)) await act(async () => { item.resolve(empty); await item.promise; });
    expect(dailyCalls()).toHaveLength(4);
    if (!exit) {
      // The non-empty hourly result must supply a real step without disclosing
      // the execution before the user advances to the completed candle.
      await user.click(toolbar.getByRole("button", { name: "切换到 1h" }));
      expect(screen.getByLabelText("行情时间 尚未揭示；目前未显示成交")).toBeInTheDocument();
      await user.click(within(screen.getByLabelText("回放控制")).getByRole("button", { name: "下一根 K 线" }));
      expect(screen.getByLabelText("行情时间 2025-01-07 10:00:00 · America/New_York；2025-01-07 09:30:00 · America/New_York")).toBeInTheDocument();
      expect(getMarketData.mock.calls.filter(([input]) => input.interval === "1h")).toHaveLength(1);
    }
  });

  it("does not restart selected hourly hydration when unrelated daily data completes", async () => {
    const others = ["AAA", "ZZZ"].map(symbol => ({
      id: `US:${symbol}`, symbol, name: symbol,
      market: "US" as const, currency: "USD" as const,
    }));
    const executions = [
      availabilityExecution({ id: "selected-stable", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }),
      ...others.map((instrument, index) => ({
        ...availabilityExecution({ id: `background-${index}`, row: index + 2, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }),
        instrument,
      })),
    ];
    const empty = { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
    const daily = others.map(() => deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>());
    const hourly = deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>();
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1, migration: null, executions, importHistory: [],
      instruments: [availabilityInstrument, ...others], reviews: [], reviewStates: [],
      tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async input => {
      const other = others.findIndex(instrument => instrument.id === input.instrumentId);
      if (input.interval === "1D" && other >= 0) return daily[other].promise;
      if (input.interval === "1h" && input.instrumentId === availabilityInstrument.id) return hourly.promise;
      return empty;
    });
    const replaySpy = vi.spyOn(importedReplayHelpers, "createImportedReplay");
    const originalHistory = importedReplayHelpers.latestImportedHistoryCursor;
    const historySpy = vi.spyOn(importedReplayHelpers, "latestImportedHistoryCursor");
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData } as SqliteHttpClient}
      />,
    );
    const user = userEvent.setup();
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    await user.click(within(library).getByRole("tab", { name: "按标的浏览" }));
    await user.click(within(library).getByRole("button", { name: /^展开.*小鹏汽车.*交易回合（[^，]+，[^）]+）$/ }));
    await user.click(within(library).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    await waitFor(() => expect(getMarketData.mock.calls.filter(([input]) => input.interval === "1h" && input.instrumentId === availabilityInstrument.id)).toHaveLength(1));
    expect(replaySpy.mock.calls.at(-1)?.[0].executions.map(row => row.id)).toEqual(["selected-stable"]);
    const historyArgs = historySpy.mock.calls.at(-1)!;
    expect(historySpy.mock.results.at(-1)!.value).toBe(originalHistory(...historyArgs));
    expect(historySpy.mock.results.at(-1)!.value).toBe("2025-01-07T14:30:00.000Z");
    replaySpy.mockClear();
    historySpy.mockClear();
    const signal = getMarketData.mock.calls.find(([input]) => input.interval === "1h" && input.instrumentId === availabilityInstrument.id)?.[1];
    for (const pending of daily) {
      await act(async () => { pending.resolve(empty); await pending.promise; });
      expect(replaySpy).not.toHaveBeenCalled();
      expect(historySpy).not.toHaveBeenCalled();
      expect(signal?.aborted).toBe(false);
      expect(getMarketData.mock.calls.filter(([input]) => input.interval === "1h" && input.instrumentId === availabilityInstrument.id)).toHaveLength(1);
    }
    await act(async () => { hourly.resolve(empty); await hourly.promise; });
    expect(await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 })).toBeInTheDocument();
    // The fallback read proves the hourly result was consumed. With both
    // intervals empty, neither the timeline nor the history cutoff changed.
    await waitFor(() => expect(getMarketData.mock.calls
      .filter(([input]) => input.instrumentId === availabilityInstrument.id)
      .map(([input]) => input.interval)).toEqual(["1D", "1h", "15m"]));
    expect(screen.getByRole("button", { name: "切换到 1h" })).toBeDisabled();
    expect(screen.getByLabelText("行情时间 尚未揭示；目前未显示成交")).toBeInTheDocument();
    expect(replaySpy).not.toHaveBeenCalled();
    expect(historySpy).not.toHaveBeenCalled();
    replaySpy.mockRestore();
    historySpy.mockRestore();
  });

  it("aborts pending hourly hydration on exit and reloads on reopening", async () => {
    const others = ["AAA", "ZZZ"].map(symbol => ({
      id: `US:${symbol}`, symbol, name: symbol,
      market: "US" as const, currency: "USD" as const,
    }));
    const executions = [
      availabilityExecution({ id: "selected-stable", row: 1, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }),
      ...others.map((instrument, index) => ({
        ...availabilityExecution({ id: `background-${index}`, row: index + 2, side: "buy", executedAt: "2025-01-07T14:30:00.000Z" }),
        instrument,
      })),
    ];
    const empty = { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
    const daily = others.map(() => deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>());
    const hourly = [deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>(), deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>()];
    let hourlyCount = 0;
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1, migration: null, executions, importHistory: [],
      instruments: [availabilityInstrument, ...others], reviews: [], reviewStates: [],
      tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    const getMarketData = vi.fn<SqliteHttpClient["getMarketData"]>(async input => {
      const other = others.findIndex(instrument => instrument.id === input.instrumentId);
      if (input.interval === "1D" && other >= 0) return daily[other].promise;
      if (input.interval === "1h" && input.instrumentId === availabilityInstrument.id) return hourly[hourlyCount++].promise;
      return empty;
    });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData } as SqliteHttpClient}
      />,
    );
    const user = userEvent.setup();
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    await user.click(within(library).getByRole("tab", { name: "按标的浏览" }));
    await user.click(within(library).getByRole("button", { name: /^展开.*小鹏汽车.*交易回合（[^，]+，[^）]+）$/ }));
    await user.click(within(library).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    await waitFor(() => expect(hourlyCount).toBe(1));
    const signal = getMarketData.mock.calls.find(([input]) => input.interval === "1h")?.[1];
    for (const pending of daily) {
      await act(async () => { pending.resolve(empty); await pending.promise; });
    }
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    expect(signal?.aborted).toBe(true);
    const reopenedLibrary = await screen.findByRole("region", { name: "交易库" });
    await user.click(within(reopenedLibrary).getByRole("tab", { name: "按标的浏览" }));
      const expand = within(reopenedLibrary).queryByRole("button", { name: /^展开.*小鹏汽车.*交易回合（[^，]+，[^）]+）$/ });
    if (expand) await user.click(expand);
    await user.click(within(reopenedLibrary).getByRole("button", { name: /^打开.*第\d+次交易/ }));
    await waitFor(() => expect(hourlyCount).toBe(2));
    await act(async () => { hourly[1].resolve(empty); await hourly[1].promise; });
    expect(await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 })).toBeInTheDocument();
  });


  it("does not block the selected replay on another stock's market data", async () => {
    const otherInstrument = {
      id: "US:ZZZ",
      symbol: "ZZZ",
      name: "后台加载标的",
      market: "US" as const,
      currency: "USD" as const,
    };
    const executions = [
      availabilityExecution({
        id: "selected-xpev",
        row: 1,
        side: "buy" as const,
        executedAt: "2025-01-07T14:30:00.000Z",
      }),
      {
        ...availabilityExecution({
          id: "background-zzz",
          row: 2,
          side: "buy" as const,
          executedAt: "2025-01-07T14:30:00.000Z",
        }),
        instrument: otherInstrument,
      },
    ];
    const blocked = deferred<Awaited<ReturnType<SqliteHttpClient["getMarketData"]>>>();
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: { sourceFingerprint: "hydration", inserted: 0, duplicate: 0, conflict: 0, failed: 0, validationDigest: "hydration" },
      executions,
      importHistory: [],
      instruments: [availabilityInstrument, otherInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: {
        version: 1,
        showGrid: true,
        showVolume: true,
        showExecutions: true,
        showAverageCost: true,
        colorScheme: "teal-red",
      },
    } satisfies StorageBootstrap);
    const getMarketData = vi.fn(async (input: Parameters<SqliteHttpClient["getMarketData"]>[0]) => {
      if (input.instrumentId === otherInstrument.id) return blocked.promise;
      return { candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] };
    });

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap, getMarketData } as SqliteHttpClient}
      />,
    );
    await enterImportedReviewFromLibrary("小鹏汽车");

    expect(
      await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 }, { timeout: 500 }),
    ).toBeInTheDocument();
    expect(getMarketData).toHaveBeenCalledWith(
      expect.objectContaining({ instrumentId: availabilityInstrument.id }),
      expect.any(AbortSignal),
    );
    blocked.resolve({ candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] });
  });

  it("keeps a persisted hourly provider failure visible when no cache exists", async () => {
    const execution = availabilityExecution({
      id: "hourly-failure-xpev",
      row: 1,
      side: "buy",
      executedAt: "2025-01-07T14:30:00.000Z",
    });
    const client = createLegacySqliteClient();
    const getMarketData = vi.spyOn(client, "getMarketData");
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: null,
      executions: [execution],
      importHistory: [],
      instruments: [availabilityInstrument],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [
        {
          instrumentId: availabilityInstrument.id,
          symbol: availabilityInstrument.symbol,
          market: availabilityInstrument.market,
          requestedAt: "2025-01-08T00:00:00.000Z",
          status: "source-unavailable",
          error: {
            code: "source-unavailable",
            message: "百度行情源未返回该股票数据",
          },
          intervals: [
            { interval: "1D", status: "not-requested" },
            {
              interval: "1h",
              status: "source-unavailable",
              message: "1 小时行情请求失败",
              error: {
                code: "source-unavailable",
                message: "百度行情源未返回该股票数据",
              },
            },
          ],
        },
      ],
      settings: {
        version: 1,
        showGrid: true,
        showVolume: true,
        showExecutions: true,
        showAverageCost: true,
        colorScheme: "teal-red",
      },
    } satisfies StorageBootstrap);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap } as SqliteHttpClient}
      />,
    );
    await enterImportedReviewFromLibrary();

    await waitFor(() => expect(getMarketData).toHaveBeenCalledTimes(3));
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    await userEvent.setup().click(
      await screen.findByRole("button", { name: "行情数据详情" }),
    );
    const dataDetails = screen.getByRole("dialog", { name: "行情数据详情" });
    expect(within(dataDetails).getAllByText("行情源暂不可用").length).toBeGreaterThan(0);
  });

  it("keeps XPEV absent when an empty SQLite bootstrap is used in production mode", async () => {
    const bootstrap: StorageBootstrap = {
      schemaVersion: 1, migration: null, executions: [], importHistory: [], instruments: [], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    };
    const client = createLegacySqliteClient();
    const putReviewState = vi.fn(client.putReviewState);
    const exporter = vi.fn().mockResolvedValue(null);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap: vi.fn().mockResolvedValue(bootstrap), putReviewState } as SqliteHttpClient}
        legacyStateExporter={exporter}
      />,
    );
    await expectEmptyProductionLibrary();
    expect(screen.queryByText("小鹏汽车")).not.toBeInTheDocument();
    expect(exporter).toHaveBeenCalledWith({ excludeDemo: true });
    expect(putReviewState).not.toHaveBeenCalled();
  });

  it("does not export legacy browser state after the SQLite server confirms migration", async () => {
    const exporter = vi.fn();
    window.localStorage.setItem("trade-reviewer:sqlite-migration:complete:v1", JSON.stringify({ sourceFingerprint: "done", validationDigest: "digest" }));
    const client = createLegacySqliteClient();
    const getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      migration: {
        sourceFingerprint: "done",
        inserted: 0,
        duplicate: 0,
        conflict: 0,
        failed: 0,
        validationDigest: "digest",
      },
      executions: [],
      importHistory: [],
      instruments: [],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, getBootstrap }}
        legacyStateExporter={exporter}
      />,
    );
    await expectEmptyProductionLibrary();
    expect(exporter).not.toHaveBeenCalled();
  });

  it("migrates legacy browser state when SQLite has no migration despite a local marker", async () => {
    window.localStorage.setItem("trade-reviewer:sqlite-migration:complete:v1", JSON.stringify({ sourceFingerprint: "stale-browser-marker", validationDigest: "digest" }));
    const client = createLegacySqliteClient();
    const migrate = vi.fn(client.migrate);
    const exporter = vi.fn().mockResolvedValue({
      version: 1,
      sourceClientId: "browser-a",
      sourceFingerprint: "browser-a:empty",
      executions: [],
      importHistory: [],
      instruments: [],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
      dailyCandles: [],
      marketCandles: [],
      coverage: [],
      intervalCoverage: [],
      providerSymbols: [],
    } satisfies BrowserStatePayload);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={{ ...client, migrate }}
        legacyStateExporter={exporter}
      />,
    );
    await expectEmptyProductionLibrary();
    expect(exporter).toHaveBeenCalledOnce();
    expect(migrate).toHaveBeenCalledOnce();
  });

  it("supports multiple statements and an independent multi-image screenshot input", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await openImportManagement(user);

    const statementInput = screen.getAllByLabelText("导入交易记录", {
      selector: "input",
    }).at(-1)!;
    expect(statementInput).toHaveAttribute("accept", ".xlsx,.xls,.pdf");
    expect(statementInput).toHaveAttribute("multiple");

    const screenshotInput = screen.getAllByLabelText("从截图恢复交易", {
      selector: "input",
    }).at(-1)!;
    expect(screenshotInput).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp",
    );
    expect(screenshotInput).toHaveAttribute("multiple");
  });

  it("does not expose the bundled demo in production mode", async () => {
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await expectEmptyProductionLibrary();
    expect(screen.queryByText("小鹏汽车")).not.toBeInTheDocument();
    expect(screen.queryByText("演示行情")).not.toBeInTheDocument();
  });

  it("reviews two screenshots and applies duplicate, use-incoming, and keep-both decisions through the existing import transaction", async () => {
    const user = userEvent.setup();
    const client = createLegacySqliteClient();
    const mergeExecutions = vi.fn(client.mergeExecutions);
    mockSqliteClient.current = { ...client, mergeExecutions };
    mockMarketDataSync.mockResolvedValue({
      source: "cache",
      status: "complete",
      candles: [],
      requestedRanges: [],
    });
    const existing = [
      screenshotExecution(
        "existing-nvda",
        "NVDA",
        "英伟达",
        "2025-03-01T01:30:00Z",
        "100",
      ),
      screenshotExecution(
        "existing-msft",
        "MSFT",
        "微软",
        "2025-03-02T01:30:00Z",
        "200",
      ),
      screenshotExecution(
        "existing-tsla",
        "TSLA",
        "特斯拉",
        "2025-03-03T01:30:00Z",
        "300",
      ),
    ];
    saveImportedExecutions(existing);
    const draftsByImage = new Map([
      [
        "capture-1",
        [
          screenshotDraft(
            "capture-1",
            0,
            "NVDA",
            "英伟达",
            "2025-03-01 09:30:00",
            "100",
          ),
          screenshotDraft(
            "capture-1",
            1,
            "MSFT",
            "微软",
            "2025-03-02 09:30:00",
            "201",
          ),
        ],
      ],
      [
        "capture-2",
        [
          screenshotDraft(
            "capture-2",
            0,
            "TSLA",
            "特斯拉",
            "2025-03-03 09:30:00",
            "301",
          ),
          screenshotDraft(
            "capture-2",
            1,
            "AAPL",
            "苹果",
            "2025-04-10 09:30:00",
            "150",
            { lowConfidencePrice: true },
          ),
        ],
      ],
    ]);
    mockEnrichment.mockImplementation(async (parsed: StatementParseResult) => ({
      broker: parsed.broker,
      importable: parsed.records,
      unresolved: [],
      exclusions: [],
      diagnostics: [],
      cacheHits: 0,
    }));
    render(
      <TradeReviewWorkspace Dashboard={UnexpectedDashboard}
        initialFrame={initialFrame}
        screenshotImportDependencies={screenshotDependencies(draftsByImage)}
      />,
    );

    await uploadScreenshots(user, [
      new File(["one"], "one.png", { type: "image/png" }),
      new File(["two"], "two.png", { type: "image/png" }),
    ]);
    expect(
      await screen.findByRole("heading", { name: "从截图恢复交易" }),
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("截图成交时区"),
      "Asia/Shanghai",
    );
    await user.click(screen.getByRole("button", { name: "选择 two.png" }));
    await user.selectOptions(
      screen.getByLabelText("截图成交时区"),
      "Asia/Shanghai",
    );
    await user.clear(screen.getByLabelText("交易账户"));
    await user.type(screen.getByLabelText("交易账户"), "截图测试账户");
    await user.click(
      screen.getByRole("cell", { name: "AAPL 价格 150，待确认" }),
    );
    await user.clear(screen.getByRole("textbox", { name: "修改价格" }));
    await user.type(screen.getByRole("textbox", { name: "修改价格" }), "151");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    await user.click(
      screen.getByRole("button", { name: "关闭截图识别依据" }),
    );

    expect(
      screen.getByRole("status", {
        name: "批次统计：总成交 4，待确认 0，自动重复 1，冲突 2",
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "处理 MSFT 冲突" }));
    await user.click(screen.getByRole("radio", { name: /使用截图记录/ }));
    await user.click(
      screen.getByRole("button", { name: "关闭截图识别依据" }),
    );
    await user.click(screen.getByRole("button", { name: "处理 TSLA 冲突" }));
    await user.click(screen.getByRole("radio", { name: /全部保留/ }));
    await user.click(
      screen.getByRole("button", { name: "关闭截图识别依据" }),
    );
    await user.click(screen.getByRole("button", { name: "确认导入" }));

    expect(
      await screen.findByRole("heading", { name: "确认导入交易记录" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2 张交易截图")).toBeInTheDocument();
    expect(screen.getByText(/已自动识别为 富途截图 交易记录/)).toBeInTheDocument();
    expect(screen.getByText("1 笔已跳过")).toBeInTheDocument();
    expect(screen.getByText("2 笔已处理")).toBeInTheDocument();
    expect(screen.getByText("3 笔成交")).toBeInTheDocument();
    expect(mockEnrichment).toHaveBeenCalledWith(
      expect.objectContaining({
        records: expect.arrayContaining([
          expect.objectContaining({ instrument: expect.objectContaining({ symbol: "MSFT" }) }),
          expect.objectContaining({ instrument: expect.objectContaining({ symbol: "TSLA" }) }),
          expect.objectContaining({ instrument: expect.objectContaining({ symbol: "AAPL" }) }),
        ]),
      }),
      expect.anything(),
    );
    expect(mockEnrichment.mock.calls[0][0].records).toHaveLength(3);

    await user.click(
      screen.getByRole("button", { name: "确认导入并开始更新行情" }),
    );

    const persisted = loadImportedExecutions();
    expect(persisted.map(({ id }) => id)).not.toContain("existing-msft");
    expect(persisted.map(({ id }) => id)).toContain("existing-nvda");
    expect(persisted.filter(({ instrument }) => instrument.symbol === "NVDA"))
      .toHaveLength(1);
    expect(persisted.filter(({ instrument }) => instrument.symbol === "TSLA"))
      .toHaveLength(2);
    expect(persisted).toHaveLength(5);
    const changed = persisted.filter(row => !existing.some(original => original.id === row.id));
    expect(changed.map(row => row.instrument.symbol).sort()).toEqual(["AAPL", "MSFT", "TSLA"]);
    expect(persisted).toEqual(expect.arrayContaining([existing[0], existing[2]]));
    await waitFor(() =>
      expect(mergeExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          executions: changed,
          replaceExecutionIds: ["existing-msft"],
          importHistory: expect.arrayContaining([
            expect.objectContaining({
              sourceKind: "screenshot",
              captureCount: 2,
              conflictTradeCount: 2,
            }),
          ]),
        }),
      ),
    );
    await waitFor(() =>
      expect(mockMarketDataSync).toHaveBeenCalledWith(
        expect.objectContaining({
          instrumentId: "US:AAPL",
          required: requiredMarketDataRange(
            "2025-04-10T01:30:00Z",
            "2025-04-10T01:30:00Z",
            { open: true, market: "US" },
          ),
        }),
      ),
    );
  }, 15_000);

  it("does not persist when a prepared screenshot import preview is canceled", async () => {
    const user = userEvent.setup();
    const client = createLegacySqliteClient();
    const mergeExecutions = vi.fn(client.mergeExecutions);
    mockSqliteClient.current = { ...client, mergeExecutions };
    const draftsByImage = new Map([
      [
        "capture-1",
        [
          screenshotDraft(
            "capture-1",
            0,
            "AAPL",
            "苹果",
            "2025-04-10 09:30:00",
            "150",
            { timestampConfirmed: true },
          ),
        ],
      ],
    ]);
    mockEnrichment.mockImplementation(async (parsed: StatementParseResult) => ({
      broker: parsed.broker,
      importable: parsed.records,
      unresolved: [],
      exclusions: [],
      diagnostics: [],
      cacheHits: 0,
    }));
    render(
      <TradeReviewWorkspace Dashboard={UnexpectedDashboard}
        initialFrame={initialFrame}
        screenshotImportDependencies={screenshotDependencies(draftsByImage)}
      />,
    );

    await uploadScreenshots(user,
      new File(["one"], "one.png", { type: "image/png" }),
    );
    await user.selectOptions(
      await screen.findByLabelText("截图成交时区"),
      "Asia/Shanghai",
    );
    await user.click(screen.getByRole("button", { name: "确认导入" }));
    await screen.findByRole("heading", { name: "确认导入交易记录" });
    await user.click(screen.getByRole("button", { name: "取消" }));

    expect(loadImportedExecutions()).toEqual([]);
    expect(loadImportHistory()).toEqual([]);
    expect(mergeExecutions).not.toHaveBeenCalled();
    expect(mockMarketDataSync).not.toHaveBeenCalled();
  });

  it("keeps an existing conflict when the selected screenshot replacement does not survive enrichment", async () => {
    const user = userEvent.setup();
    const existing = screenshotExecution(
      "existing-msft",
      "MSFT",
      "微软",
      "2025-03-02T01:30:00Z",
      "200",
    );
    saveImportedExecutions([existing]);
    const draftsByImage = new Map([
      [
        "capture-1",
        [
          screenshotDraft(
            "capture-1",
            0,
            "MSFT",
            "微软",
            "2025-03-02 09:30:00",
            "201",
            { timestampConfirmed: true },
          ),
          screenshotDraft(
            "capture-1",
            1,
            "AAPL",
            "苹果",
            "2025-04-10 09:30:00",
            "150",
            { timestampConfirmed: true },
          ),
        ],
      ],
    ]);
    mockEnrichment.mockImplementation(async (parsed: StatementParseResult) => ({
      broker: parsed.broker,
      importable: parsed.records.filter(
        ({ instrument }) => instrument.symbol === "AAPL",
      ),
      unresolved: [
        { market: "US", symbol: "MSFT", attempts: [] },
      ],
      exclusions: [],
      diagnostics: [],
      cacheHits: 0,
    }));
    render(
      <TradeReviewWorkspace Dashboard={UnexpectedDashboard}
        initialFrame={initialFrame}
        screenshotImportDependencies={screenshotDependencies(draftsByImage)}
      />,
    );

    await uploadScreenshots(
      user,
      new File(["synthetic"], "synthetic.png", { type: "image/png" }),
    );
    await user.selectOptions(
      await screen.findByLabelText("截图成交时区"),
      "Asia/Shanghai",
    );
    await user.click(screen.getByRole("button", { name: "处理 MSFT 冲突" }));
    await user.click(screen.getByRole("radio", { name: /使用截图记录/ }));
    await user.click(
      screen.getByRole("button", { name: "关闭截图识别依据" }),
    );
    await user.click(screen.getByRole("button", { name: "确认导入" }));

    expect(
      await screen.findByRole("heading", { name: "确认导入交易记录" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "确认导入并开始更新行情" }),
    );

    expect(loadImportedExecutions()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "existing-msft" }),
        expect.objectContaining({
          instrument: expect.objectContaining({ symbol: "AAPL" }),
        }),
      ]),
    );
  });

  it("hides the frozen screenshot review while import preparation is pending", async () => {
    const user = userEvent.setup();
    const enrichment = deferred<EnrichedImportResult>();
    const draftsByImage = new Map([
      [
        "capture-1",
        [
          screenshotDraft(
            "capture-1",
            0,
            "AAPL",
            "苹果",
            "2025-04-10 09:30:00",
            "150",
            { timestampConfirmed: true },
          ),
        ],
      ],
    ]);
    mockEnrichment.mockReturnValue(enrichment.promise);
    render(
      <TradeReviewWorkspace Dashboard={UnexpectedDashboard}
        initialFrame={initialFrame}
        screenshotImportDependencies={screenshotDependencies(draftsByImage)}
      />,
    );

    await uploadScreenshots(user, [
      new File(["one"], "one.png", { type: "image/png" }),
    ]);
    await user.selectOptions(
      await screen.findByLabelText("截图成交时区"),
      "Asia/Shanghai",
    );
    await user.clear(screen.getByLabelText("交易账户"));
    await user.type(screen.getByLabelText("交易账户"), "截图测试账户");
    await user.click(screen.getByRole("button", { name: "确认导入" }));

    expect(
      screen.queryByRole("heading", { name: "从截图恢复交易" }),
    ).not.toBeInTheDocument();

    enrichment.resolve({
      broker: "futu",
      importable: [],
      unresolved: [],
      exclusions: [],
      diagnostics: [],
      cacheHits: 0,
    });
    expect(
      await screen.findByRole("heading", { name: "确认导入交易记录" }),
    ).toBeInTheDocument();
  });

  it("advances one candle without revealing the future and preserves the cursor across periods", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    const cursorBefore = (await screen.findByTestId("replay-cursor")).textContent;

    expect(screen.queryByText("未来成交")).not.toBeInTheDocument();
    expect(screen.queryByText(/共 \d+ 根/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开股票列表" }));
    const drawer = await screen.findByRole("dialog", { name: "选择复盘股票" });
    expect(within(drawer).getByText("尚未成交")).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "关闭股票列表" }));

    await user.click(
      await screen.findByRole("button", { name: "下一根 K 线" }),
    );

    expect(screen.getByTestId("replay-cursor").textContent).not.toBe(
      cursorBefore,
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("mode=next"),
      { cache: "no-store" },
    );

    const cursorAfterAdvance =
      screen.getByTestId("replay-cursor").textContent;
    await user.click(screen.getByRole("button", { name: "切换到 1W" }));

    expect(screen.getByTestId("replay-cursor")).toHaveTextContent(
      cursorAfterAdvance ?? "",
    );
  });

  it("preserves the review timeframe and cursor while top navigation re-enters training mode", async () => {
    const user = userEvent.setup();
    await renderGoldReplay([], "2026-06-26T08:30:00.000Z", "2026-06-26T02:22:15Z", true);

    await screen.findByLabelText("图表工具栏");
    await user.click(screen.getByRole("button", { name: "切换到 1h" }));
    const cursor = screen.getByLabelText(/行情时间/).getAttribute("aria-label");
    await reenterGoldReplay(user);

    expect(screen.getByRole("button", { name: "切换到 1h" })).toHaveClass("active");
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute("aria-label", cursor);
    expect(screen.getByLabelText(/行情时间 .*；/)).toBeInTheDocument();
    await waitFor(() => {
      const saved = [...mockRecallRepository.documents.values()] as Array<ReturnType<typeof createRecallDocument>>;
      const latest = saved.at(-1);
      expect(latest?.working.timeframe).toBe("1h");
      const activePhase = latest?.working.phase ?? "holding";
      expect(latest?.working.phaseContexts?.[activePhase]?.timeframe).toBe("1h");
    }, { timeout: 2500 });
  });

  it("pauses replay when returning to the library through top navigation", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByLabelText("图表工具栏");
    await user.click(screen.getByRole("button", { name: "开始回放" }));
    expect(screen.getByRole("button", { name: "暂停回放" })).toBeInTheDocument();

    await user.click(
      within(screen.getByRole("navigation", { name: "主导航" })).getByRole(
        "button",
        { name: "交易库" },
      ),
    );
    expect(await screen.findByRole("region", { name: "交易库" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "暂停回放" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "返回演示复盘" }));
    expect(await screen.findByRole("button", { name: "开始回放" })).toBeInTheDocument();
  });

  it("retains a Recall drawing draft per episode and gates completion until a snapshot exists", async () => {
    await renderGoldReplay([], "2026-06-26T08:30:00.000Z", "2026-06-26T02:22:15Z", true);
    const workspace = screen.getByRole("region", { name: "导入交易回忆复盘工作区" });
    const recall = within(workspace);
    const replay = within(recall.getByLabelText("回放控制"));
    const drawingToolbar = within(recall.getByLabelText("绘图工具"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    try {
      // A drawing needs a visible, completed candle to map its coordinates.
      await user.click(replay.getByRole("button", { name: "下一根 K 线" }));
      await user.click(drawingToolbar.getByRole("button", { name: "文字标注" }));
      const canvas = recall.getByRole("img", { name: "绘图画布" });
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 40, clientY: 40 });
      const editor = recall.getByRole("textbox", { name: "文字标注" });
      await user.type(editor, "QA故障注释");
      await user.keyboard("{Enter}");
      await user.click(drawingToolbar.getByRole("button", { name: "打开图层管理" }));
      const layerPanel = recall.getByRole("region", { name: "绘图图层面板" });
      const layerName = within(layerPanel).getByRole("textbox", { name: "重命名文字标注" });
      await user.clear(layerName);
      await user.type(layerName, "QA故障注释");
      await user.keyboard("{Enter}");

      expect(recall.getByRole("status", { name: "保存中…" })).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(await screen.findByRole("status", { name: "已保存" }, { timeout: 2500 })).toBeInTheDocument();
      await waitFor(() => {
        const saved = [...mockRecallRepository.documents.values()].some((value) =>
          (value as { working?: { drawings?: Array<{ name?: string }> } }).working?.drawings?.some(
            (drawing) => drawing.name === "QA故障注释",
          ),
        );
        expect(saved).toBe(true);
      });
      vi.useRealTimers();
      const postSaveUser = userEvent.setup();
      const reviewSubject = within(workspace).getByRole("button", { name: "搜索标的" });
      const reviewHeader = reviewSubject.closest("header");
      expect(reviewHeader).not.toBeNull();
      await postSaveUser.click(within(reviewHeader!).getByRole("button", { name: "返回交易库" }));
      const library = await screen.findByRole("region", { name: "交易库" });
      const browseTabs = within(library).getByRole("tablist", { name: "交易库浏览视图" });
      await postSaveUser.click(within(browseTabs).getByRole("tab", { name: "按标的浏览" }));
      const goldStock = await within(library).findByRole("button", { name: /^(展开|收起)示例金-甲交易回合（[^，]+，[^）]+）$/ });
      if (goldStock.getAttribute("aria-expanded") !== "true") await postSaveUser.click(goldStock);
      const goldRounds = within(library).getByRole("region", { name: "示例金-甲交易回合" });
      await postSaveUser.click(within(goldRounds).getByRole("button", { name: /^打开示例金-甲第\d+次交易/ }));
      const reopened = await screen.findByRole("region", { name: "导入交易回忆复盘工作区" });
      const reopenedRecall = within(reopened);
      const reopenedDrawingToolbar = await reopenedRecall.findByLabelText("绘图工具");
      await postSaveUser.click(within(reopenedDrawingToolbar).getByRole("button", { name: "打开图层管理" }));
      const reopenedLayers = reopenedRecall.getByRole("region", { name: "绘图图层面板" });
      expect(within(reopenedLayers).getByDisplayValue("QA故障注释")).toBeInTheDocument();
      openMoreRecords(reopened);
      const reopenedActions = reopenedRecall.getByLabelText("更多回放与记录动作");
      await postSaveUser.click(within(reopenedActions).getByRole("button", { name: "完成本次复盘…" }));
      await postSaveUser.click(within(reopenedActions).getByRole("button", { name: "保存并完成回合复盘" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/仍缺少决策快照|尚未清仓/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the latest Recall drawing draft while completion is gated", async () => {
    await renderGoldReplay([], "2026-06-26T08:30:00.000Z", "2026-06-26T02:22:15Z", true);
    const workspace = screen.getByRole("region", { name: "导入交易回忆复盘工作区" });
    const recall = within(workspace);
    const replay = within(recall.getByLabelText("回放控制"));
    const drawingToolbar = within(recall.getByLabelText("绘图工具"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    try {
      // A drawing needs a visible, completed candle to map its coordinates.
      await user.click(replay.getByRole("button", { name: "下一根 K 线" }));
      await user.click(drawingToolbar.getByRole("button", { name: "文字标注" }));
      const canvas = recall.getByRole("img", { name: "绘图画布" });
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 40, clientY: 40 });
      const editor = recall.getByRole("textbox", { name: "文字标注" });
      await user.type(editor, "队列稳定性");
      await user.keyboard("{Enter}");
      await user.click(drawingToolbar.getByRole("button", { name: "打开图层管理" }));
      const layerPanel = recall.getByRole("region", { name: "绘图图层面板" });
      const layerName = within(layerPanel).getByRole("textbox", { name: "重命名文字标注" });
      await user.clear(layerName);
      await user.type(layerName, "队列稳定性");
      await user.keyboard("{Enter}");
      expect(recall.getByRole("status", { name: "保存中…" })).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(await screen.findByRole("status", { name: "已保存" }, { timeout: 2500 })).toBeInTheDocument();
      await waitFor(() => {
        const saved = [...mockRecallRepository.documents.values()].some((value) =>
          (value as { working?: { drawings?: Array<{ name?: string }> } }).working?.drawings?.some(
            (drawing) => drawing.name === "队列稳定性",
          ),
        );
        expect(saved).toBe(true);
      });
      vi.useRealTimers();
      const postSaveUser = userEvent.setup();
      openMoreRecords(workspace);
      const reviewActions = recall.getByLabelText("更多回放与记录动作");
      await postSaveUser.click(within(reviewActions).getByRole("button", { name: "完成本次复盘…" }));
      await postSaveUser.click(within(reviewActions).getByRole("button", { name: "保存并完成回合复盘" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/仍缺少决策快照|尚未清仓/);
    } finally {
      vi.useRealTimers();
    }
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

  it("switches from the desktop review panel to an operable narrow drawer", async () => {
    const user = userEvent.setup();

    expect(
      declarationsAt(".workspace", 1260).get("grid-template-columns"),
    ).toBe("260px minmax(0, 1fr) 320px");
    expect(
      declarationsAt(".review-side-panel-trigger", 1260).get("display"),
    ).toBe("none");
    expect(
      declarationsAt(".workspace", 1259).get("grid-template-columns"),
    ).toBe("260px minmax(0, 1fr)");
    expect(
      declarationsAt(".review-side-panel-desktop", 1259).get("display"),
    ).toBe("none");
    expect(
      declarationsAt(".review-side-panel-trigger", 1259).get("display"),
    ).toBe("grid");
    expect(
      declarationsAt(".workspace", 1060).get("grid-template-columns"),
    ).toBe("260px minmax(0, 1fr)");
    expect(
      declarationsAt(".workspace", 1059).get("grid-template-columns"),
    ).toBe("minmax(0, 1fr)");
    expect(
      declarationsAt(".episode-sidebar", 1059).get("display"),
    ).toBe("none");
    expect(
      declarationsAt(".instrument-search-popover", 1059).get("left"),
    ).toBe("9px");
    expect(
      declarationsAt(".instrument-search-popover", 1059).get("right"),
    ).toBe("9px");
    expect(
      declarationsAt(".instrument-search-popover", 1059).get("width"),
    ).toBe("auto");
    expect(
      declarationsAt(".review-side-panel-drawer", 1259).get("animation"),
    ).toContain("review-drawer-in");
    expect(
      reducedMotionDeclarations(".review-side-panel-drawer").get("animation"),
    ).toBe("none");
    expect(
      reducedMotionDeclarations(".spinning").get("animation"),
    ).toBe("none");
    expect(
      reducedMotionDeclarations(".live-dot.playing").get("animation"),
    ).toBe("none");
    expect(
      declarationsAt(".timeframe-group button:disabled", 1260).get("cursor"),
    ).toBe("not-allowed");
    expect(
      declarationsAt(".icon-button:disabled", 1260).get("opacity"),
    ).toBe("0.35");
    expect(
      declarationsAt(".icon-button:hover:not(:disabled)", 1260).get(
        "background",
      ),
    ).toBe("var(--surface-soft)");
    expect(
      declarationsAt(
        '.episode-notes-status [role="status"]',
        1260,
      ).get("background"),
    ).toBe("rgba(47, 128, 237, 0.1)");
    expect(
      declarationsAt(".market-data-state.stale", 1260).get("color"),
    ).toBe("#e7c76f");
    expect(
      declarationsAt(".replay-error", 1260).get("background"),
    ).toBe("rgba(239, 83, 80, 0.1)");
    expect(
      declarationsAt('[role="button"]:focus-visible', 1260).get("outline"),
    ).toBe("2px solid var(--blue)");

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    expect(
      await screen.findByRole("heading", { name: "持仓统计" }),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".review-side-panel-desktop"),
    ).toBeInTheDocument();

    const trigger = screen.getByRole("button", {
      name: "打开复盘面板",
    });
    expect(trigger).toHaveClass("review-side-panel-trigger");
    await user.click(trigger);

    expect(
      screen.getByRole("dialog", { name: "复盘面板" }),
    ).toHaveClass("review-side-panel-drawer");
    expect(
      document.querySelector(".review-side-panel-desktop"),
    ).not.toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(
      screen.queryByRole("dialog", { name: "复盘面板" }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector(".review-side-panel-desktop"),
    ).toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("contains the toolbar and every chart popover within a 390px viewport", () => {
    expect(
      declarationsAt(".trade-review-app", 390).get("min-width"),
    ).toBe("0");
    expect(
      declarationsAt(".chart-toolbar", 390).get("flex-wrap"),
    ).toBe("wrap");

    const genericPopover = declarationsAt(".chart-popover", 390);
    expect(genericPopover.get("position")).toBe("fixed");
    expect(genericPopover.get("top")).toBe("70px");
    expect(genericPopover.get("right")).toBe("12px");
    expect(genericPopover.get("left")).toBe("12px");
    expect(genericPopover.get("width")).toBe("auto");
    expect(genericPopover.get("max-width")).toBe("none");
    expect(genericPopover.get("max-height")).toBe("calc(100vh - 82px)");
    expect(genericPopover.get("overflow-y")).toBe("auto");

    const searchPopover = declarationsAt(
      [".chart-popover", ".instrument-search-popover"],
      390,
    );
    expect(searchPopover.get("position")).toBe("fixed");
    expect(searchPopover.get("right")).toBe("12px");
    expect(searchPopover.get("left")).toBe("12px");
    expect(searchPopover.get("width")).toBe("auto");
    expect(searchPopover.get("max-width")).toBe("none");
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
    expectOnlyLocalFxFetches();
  });

  it("keeps demo reachable with imports and restores its saved server frame and UI state", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      {
        id: "imported-open",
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
        fee: "0",
      },
    ]);
    saveReviewState("demo-xpev-2025", {
      version: 2,
      episodeId: "demo-xpev-2025",
      replayCursor: nextFrame.cursor,
      timeframe: "1W",
      activePanelTab: "stats",
      drawings: [
        {
          version: 2,
          id: "demo-saved-drawing",
          episodeId: "demo-xpev-2025",
          name: "演示保存趋势",
          tool: "trend-line",
          anchors: [
            { time: initialFrame.cursor, price: 10 },
            { time: nextFrame.cursor, price: 10.4 },
          ],
          style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
          zIndex: 0,
          hidden: false,
          locked: false,
          visibleOn: "all",
          stage: "during-replay",
          createdAtCursor: initialFrame.cursor,
        },
      ],
    });

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByRole("heading", {
      name: /小米集团-W/,
    });
    await settleWorkspaceImports();
    await screen.findByLabelText("图表工具栏");
    await user.click(screen.getByRole("button", { name: "搜索标的" }));
    const search = await screen.findByRole("searchbox", { name: "搜索标的" });
    await user.type(search, "小鹏汽车");
    await user.click(await screen.findByRole("option", { name: /小鹏汽车/ }));

    expect(
      await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining(
          `cursor=${encodeURIComponent(nextFrame.cursor)}&mode=restore`,
        ),
        { cache: "no-store" },
      ),
    );
    expect(screen.getByTestId("replay-cursor")).toHaveAttribute(
      "data-cursor",
      nextFrame.cursor,
    );
    expect(
      screen.getByRole("button", { name: "切换到 1W" }),
    ).toHaveClass("active");
    await user.click(screen.getByRole("button", { name: "图层" }));
    expect(
      screen.getByDisplayValue("演示保存趋势"),
    ).toBeInTheDocument();
  });

  it("refreshes the selected demo frame from the existing replay backend", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await user.click(
      await screen.findByRole("button", { name: "行情数据详情" }),
    );
    await user.click(
      screen.getByRole("button", { name: "刷新行情数据" }),
    );

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("mode=restore"),
        { cache: "no-store" },
      ),
    );
    expect(screen.getByTestId("replay-cursor")).toHaveAttribute(
      "data-cursor",
      nextFrame.cursor,
    );
  });

  it("disables demo refresh accessibly while a replay request is active", async () => {
    const user = userEvent.setup();
    let resolveRequest: ((response: Response) => void) | undefined;
    const fallback = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).startsWith("/api/demo-replay?")
        ? new Promise<Response>((resolve) => { resolveRequest = resolve; })
        : fallback!(input, init),
    );
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await user.click(
      await screen.findByRole("button", { name: "下一根 K 线" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "行情数据详情" }),
    );

    const refresh = screen.getByRole("button", {
      name: "刷新行情数据",
    });
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute(
      "title",
      "正在读取演示回放数据",
    );
    expect(refresh).toHaveAccessibleDescription(
      "正在读取演示回放数据",
    );
    await user.click(refresh);
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith("/api/demo-replay?"))).toHaveLength(1);

    resolveRequest?.({
      ok: true,
      json: async () => nextFrame,
    } as Response);
    await waitFor(() =>
      expect(screen.getByTestId("replay-cursor")).toHaveAttribute(
        "data-cursor",
        nextFrame.cursor,
      ),
    );
  });

  it("uses the containing 15 minute bar for non-aligned closed fills", async () => {
    saveImportedExecutions([
      availabilityExecution({
        id: "non-aligned-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
      availabilityExecution({
        id: "non-aligned-close",
        row: 3,
        side: "sell",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
    ]);
    await cacheAvailabilityCandles([
      "2025-01-02T10:00:00.000Z",
    ]);

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByLabelText("图表工具栏");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeEnabled(),
    );
  });

  it("accepts bounded pre-entry candles as episode chart context", async () => {
    saveImportedExecutions([
      availabilityExecution({
        id: "context-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
      availabilityExecution({
        id: "context-close",
        row: 3,
        side: "sell",
        executedAt: "2025-01-02T10:22:00.000Z",
      }),
    ]);
    await cacheAvailabilityCandles([
      "2025-01-01T10:00:00.000Z",
    ]);

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByLabelText("图表工具栏");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeEnabled(),
    );
  });

  it("does not use candles before the bounded pre-entry context", async () => {
    saveImportedExecutions([
      availabilityExecution({
        id: "bounded-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
      availabilityExecution({
        id: "bounded-close",
        row: 3,
        side: "sell",
        executedAt: "2025-01-02T10:22:00.000Z",
      }),
    ]);
    await cacheAvailabilityCandles([
      "2024-12-25T10:00:00.000Z",
    ]);

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByLabelText("图表工具栏");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeDisabled(),
    );
  });

  it("does not describe confirmed grey-market trades as a regular-market history gap", async () => {
    const fill = availabilityExecution({ id: "grey-anchor", row: 2, side: "buy", executedAt: "2025-01-02T10:07:00.000Z" });
    saveImportedExecutions([{ ...fill, source: { ...fill.source, tradingSession: "grey-market" } }]);
    await cacheAvailabilityCandles(["2025-01-03T10:00:00.000Z"]);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    expect(screen.queryByText(/有成交找不到对应 K 线/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "下一笔决策" }));
    expect(await screen.findByRole("button", { name: "成交缺少行情" })).toBeVisible();
    expect(screen.queryByText(/成交所在区间仍缺少行情/)).not.toBeInTheDocument();
  });

  it("shows all daily history by default and explains trades before the first candle", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([availabilityExecution({ id: "missing-anchor", row: 2, side: "buy", executedAt: "2025-01-02T10:07:00.000Z" })]);
    await cacheAvailabilityCandles(["2025-01-03T10:00:00.000Z"]);
    await new IndexedDbMarketDataRepository().commitSyncResult({ instrumentId: "US:XPEV", candles: ["2025-01-03", "2025-01-06"].map(tradingDate => ({
      instrumentId: "US:XPEV", tradingDate, open: "10", high: "11", low: "9", close: "10.5", volume: "1000", currency: "USD", provider: "yahoo" as const, providerSymbol: "XPEV", adjustmentMode: "raw" as const, fetchedAt: "2025-01-07T00:00:00Z"
    })), coverage: [] });
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    await user.click(screen.getByRole("button", { name: "切换到 1D" }));
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    expect(screen.getByRole("region", { name: "1D 行情详情" })).toHaveTextContent(
      "2025-01-03 至 2025-01-06",
    );
    // 统计 is part of the compact 复盘工具 menu in the B layout.
    openRecallTools();
    await user.click(screen.getByRole("button", { name: "统计" }));
    expect(screen.getByRole("complementary", { name: "当前统计" })).toHaveTextContent(
      "已揭示成交",
    );
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    openMoreRecords();
    await openCompleteHistory(user);
    expect(within(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).getByText("本回合成交已全部显示")).toBeInTheDocument();
  });

  it("scopes Recall history and replay to the selected episode", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({ id: "old-buy", row: 1, side: "buy", executedAt: "2025-01-02T10:01:00Z" }),
      availabilityExecution({ id: "old-sell", row: 2, side: "sell", executedAt: "2025-01-02T10:05:00Z" }),
      availabilityExecution({ id: "new-buy", row: 3, side: "buy", executedAt: "2025-01-03T10:01:00Z" }),
    ]);
    await cacheAvailabilityCandles(["2025-01-02T10:00:00Z", "2025-01-03T10:00:00Z"]);
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary("小鹏汽车");
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    openMoreRecords();
    await openCompleteHistory(user);
    openRecallTools();
    await user.click(screen.getByRole("button", { name: "统计" }));
    expect(screen.getByRole("complementary", { name: "当前统计" })).toHaveTextContent(
      "1 / 1",
    );
    await user.click(screen.getAllByRole("button", { name: "返回回放" }).at(-1)!);
    const stats = within(screen.getByRole("complementary", { name: "当前统计" }));
    expect(stats.getByText("已揭示成交").nextElementSibling).toHaveTextContent(/^0$/);
  });

  it("starts before entry and advances to the first known candle when history begins after the trade", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "late-history-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
    ]);
    await cacheAvailabilityCandles(["2025-01-03T10:00:00.000Z"]);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    expect(screen.getByLabelText(/行情时间 .*目前未显示成交/)).toBeInTheDocument();
    expect(screen.queryByText(/有成交找不到对应 K 线/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下一根 K 线" }));
    expect(screen.getByLabelText(/行情时间 2025-01-03/)).toBeInTheDocument();
    expect(screen.queryByText("No candle is available at or before the replay cursor.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "成交缺少行情" })).toBeVisible();
    expect(screen.getByText(/有成交找不到对应 K 线/, { selector: '[role="status"] > span' })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存快照" })).toBeDisabled();
  });

  it("extends an open episode through cached data after its latest fill", async () => {
    saveImportedExecutions([
      availabilityExecution({
        id: "open-position",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T10:07:00.000Z",
      }),
    ]);
    await cacheAvailabilityCandles([
      "2025-01-03T10:00:00.000Z",
    ]);

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByLabelText("图表工具栏");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeEnabled(),
    );
  });

  it("refreshes every trade episode regardless of the selected episode", async () => {
    const user = userEvent.setup();
    const executions = [
      availabilityExecution({
        id: "old-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
      }),
      availabilityExecution({
        id: "old-close",
        row: 3,
        side: "sell",
        executedAt: "2025-01-02T15:00:00.000Z",
      }),
      availabilityExecution({
        id: "new-open",
        row: 4,
        side: "buy",
        executedAt: "2025-01-06T14:30:00.000Z",
      }),
      availabilityExecution({
        id: "new-close",
        row: 5,
        side: "sell",
        executedAt: "2025-01-06T15:00:00.000Z",
      }),
    ];
    saveImportedExecutions(executions);
    const [oldEpisode] = buildTradeEpisodes(executions);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input) === "/api/storage/tradingview-account-migration/aliases"
        ? Response.json({ aliases: [] })
        : String(input).includes("/api/instruments/resolve")
        ? Response.json({
            market: "US",
            symbol: "XPEV",
            name: "小鹏汽车",
            assetType: "stock",
            source: "nasdaq",
            confidence: "official",
            resolvedAt: "2026-07-30T00:00:00.000Z",
          })
        : Response.json(
            { error: { code: "source-unavailable" } },
            { status: 502 },
          ),
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    const refreshEpisodeSelect = await screen.findByRole("combobox", { name: "交易回合" });
    const refreshToolbar = await screen.findByLabelText("图表工具栏");
    mockRecallRepository.loadDelayMs = 10;
    fireEvent.change(screen.getByLabelText("计划入场"), { target: { value: "12" } });
    await user.click(within(refreshToolbar).getByRole("button", { name: "行情数据详情" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "行情数据详情" })).getByRole("button", { name: "刷新行情数据" }),
    );
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([input]) =>
          String(input).includes("/api/market-data/intraday"),
        ),
      ).toBe(true),
    );

    await waitFor(() => expect(intradayRequests()).toHaveLength(1));
    // The first refresh also persists terminal job/state asynchronously. Wait
    // until the control is usable before switching episodes so the second
    // refresh cannot race the first request's state transition.
    await waitFor(() =>
      expect(within(screen.getByRole("dialog", { name: "行情数据详情" })).getByRole("button", { name: "刷新行情数据" })).toBeEnabled(),
    );
    expect(screen.getByLabelText("图表工具栏")).toBe(refreshToolbar);
    expect(screen.getByRole("combobox", { name: "交易回合" })).toBe(refreshEpisodeSelect);
    expect(screen.getByLabelText("计划入场")).toHaveValue("12");
    expect(
      intradayRequests().map((request) => [
        request.searchParams.get("start"),
        request.searchParams.get("end"),
      ]),
    ).toEqual([
      ["2024-12-26T14:30:00.000Z", "2025-01-06T15:59:59.999Z"],
    ]);

    await user.selectOptions(refreshEpisodeSelect, oldEpisode.id);
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "交易回合" })).toHaveValue(oldEpisode.id),
    );
    const episodeToolbar = await screen.findByLabelText("图表工具栏");
    vi.mocked(fetch).mockClear();
    const dataDetailsButton = within(episodeToolbar).getByRole("button", { name: "行情数据详情" });
    expect(dataDetailsButton).toBeVisible();
    await waitFor(() => expect(dataDetailsButton).toHaveAttribute("aria-expanded", "false"));
    if (!screen.queryByRole("dialog", { name: "行情数据详情" })) {
      await user.click(dataDetailsButton);
      if (dataDetailsButton.getAttribute("aria-expanded") !== "true") {
        await user.click(within(screen.getByLabelText("图表工具栏")).getByRole("button", { name: "行情数据详情" }));
      }
      await waitFor(() => expect(within(screen.getByLabelText("图表工具栏")).getByRole("button", { name: "行情数据详情" })).toHaveAttribute("aria-expanded", "true"));
    }
    const details = await screen.findByRole("dialog", { name: "行情数据详情" });
    expect(details).toBeVisible();
    await user.click(within(details).getByRole("button", { name: "刷新行情数据" }));
    await waitFor(() => expect(intradayRequests()).toHaveLength(1));
    expect(
      intradayRequests().map((request) => [
        request.searchParams.get("start"),
        request.searchParams.get("end"),
      ]),
    ).toEqual([
      ["2024-12-26T14:30:00.000Z", "2025-01-06T15:59:59.999Z"],
    ]);
  });

  it("uses META as the market-data symbol for historical FB trades", async () => {
    const user = userEvent.setup();
    const client = createLegacySqliteClient();
    const mergeExecutions = vi.fn(client.mergeExecutions);
    mockSqliteClient.current = { ...client, mergeExecutions };
    saveImportedExecutions([
      {
        ...availabilityExecution({
          id: "historical-fb",
          row: 2,
          side: "buy",
          executedAt: "2019-01-31T18:28:15.000Z",
        }),
        instrument: {
          id: "US:FB",
          symbol: "FB",
          name: "ProShares S&P 500 Dynamic Buffer ETF",
          market: "US",
          currency: "USD",
        },
      },
    ]);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input) === "/api/storage/tradingview-account-migration/aliases"
        ? Response.json({ aliases: [] })
        : String(input).includes("/api/market-data/")
        ? Response.json(
            { error: { code: "source-unavailable" } },
            { status: 502 },
          )
        : Response.json(nextFrame),
    );

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await enterImportedReviewFromLibrary();
    await screen.findByRole("combobox", { name: "交易回合" });
    await user.click(
      await screen.findByRole("button", { name: "行情数据详情" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "刷新行情数据" }),
    );

    await waitFor(() => expect(intradayRequests()).not.toHaveLength(0));
    expect(
      intradayRequests().every(
        (request) => request.searchParams.get("symbol") === "META",
      ),
    ).toBe(true);
    await waitFor(() =>
      expect(mergeExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          instruments: [
            expect.objectContaining({
              id: "US:FB",
              name: "Meta Platforms, Inc. (historical FB)",
            }),
          ],
        }),
      ),
    );
  });

  it("keeps the library chart available after a cancelled import with failed market refresh", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({ id: "library-open", row: 2, side: "buy", executedAt: "2025-01-02T14:30:00.000Z" }),
      availabilityExecution({ id: "library-close", row: 3, side: "sell", executedAt: "2025-01-02T15:00:00.000Z" }),
    ]);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input) === "/api/storage/tradingview-account-migration/aliases"
        ? Response.json({ aliases: [] })
        : String(input).includes("/api/instruments/resolve")
          ? Response.json({ market: "US", symbol: "XPEV", name: "小鹏汽车", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-07-30T00:00:00.000Z" })
          : Response.json({ error: { code: "source-unavailable" } }, { status: 502 }));
    const merge = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "mergeExecutions");
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "交易库" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索股票" }), "XPEV");
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = screen.getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(screen.getByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));
    await screen.findByLabelText("图表工具栏");
    const file = futuImportFile([["2025-01-06 22:30:00", "富途", "acct", "证券", "XPEV 小鹏汽车", "US", "买入开仓", "20250106", "USD", "10", "10", "-100", "0", "-100"]]);
    const input = screen.getByLabelText("导入交易记录");
    merge.mockClear();
    await user.upload(input, file);
    await findImportConfirmation();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(merge.mock.calls.flatMap(([payload]) => payload.executions)).toEqual([]);
    expect(screen.getByLabelText("图表工具栏")).toBeInTheDocument();
  });

  it("keeps library context through a confirmed import with failed market refresh", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({ id: "library-open-confirm", row: 2, side: "buy", executedAt: "2025-01-02T14:30:00.000Z" }),
      availabilityExecution({ id: "library-close-confirm", row: 3, side: "sell", executedAt: "2025-01-02T15:00:00.000Z" }),
    ]);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input) === "/api/storage/tradingview-account-migration/aliases"
        ? Response.json({ aliases: [] })
        : String(input).includes("/api/instruments/resolve")
          ? Response.json({ market: "US", symbol: "XPEV", name: "小鹏汽车", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-07-30T00:00:00.000Z" })
          : Response.json({ error: { code: "source-unavailable" } }, { status: 502 }));
    const merge = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "mergeExecutions");
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    await user.click(within(navigation).getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    const libraryQueries = within(library);
    await user.type(libraryQueries.getByRole("searchbox", { name: "搜索股票" }), "XPEV");
    const browseTabs = libraryQueries.getByRole("tablist", { name: "交易库浏览视图" });
    await user.click(within(browseTabs).getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = libraryQueries.getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    const xpevRounds = libraryQueries.getByRole("region", { name: "小鹏汽车交易回合" });
    await user.click(within(xpevRounds).getByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));
    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    const file = futuImportFile([["2025-01-06 22:30:00", "富途", "acct", "证券", "XPEV 小鹏汽车", "US", "买入开仓", "20250106", "USD", "10", "10", "-100", "0", "-100"]]);
    const input = screen.getByLabelText("导入交易记录");
    merge.mockClear();
    await user.upload(input, file);
    const confirmation = await findImportConfirmation();
    await user.click(confirmation);
    await waitFor(() => expect(merge).toHaveBeenCalledWith(expect.objectContaining({
      executions: [expect.objectContaining({
        instrument: expect.objectContaining({ id: "US:XPEV" }),
        executedAt: "2025-01-06T14:30:00.000Z",
      })],
    })));
    const saved = loadImportedExecutions();
    expect(saved).toHaveLength(3);
    expect(saved.map(row => row.id)).toEqual(expect.arrayContaining(["library-open-confirm", "library-close-confirm"]));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "确认导入交易记录" })).not.toBeInTheDocument(),
    );
    const hydratedRecall = await screen.findByRole("region", { name: "导入交易回忆复盘工作区" });
    expect(await within(hydratedRecall).findByLabelText("图表工具栏")).toBeInTheDocument();
    const hydratedSubject = within(hydratedRecall).getByRole("button", { name: "搜索标的" });
    const hydratedHeader = hydratedSubject.closest("header");
    expect(hydratedHeader).not.toBeNull();
    await user.click(within(hydratedHeader!).getByRole("button", { name: "返回交易库" }));
    const returnedLibrary = await screen.findByRole("region", { name: "交易库" });
    expect(within(returnedLibrary).getByRole("heading", { name: "交易库" })).toBeInTheDocument();
    expect(within(returnedLibrary).getByRole("searchbox", { name: "搜索股票" })).toHaveValue("XPEV");
  });

  it("opens a library queue entry directly in the shared history workbench", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "library-workbench-entry",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
      }),
    ]);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );

    await user.click(
      within(await screen.findByRole("navigation", { name: "主导航" })).getByRole(
        "button",
        { name: "交易库" },
      ),
    );
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = await screen.findByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(await screen.findByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));

    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    openMoreRecords();
    await openCompleteHistory(user);
    expect(within(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).getByText("本回合成交已全部显示")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "返回交易库" }));
    expect(await screen.findByRole("button", { name: /^收起小鹏汽车交易回合（[^，]+，[^）]+）$/ })).toBeInTheDocument();
  });

  it("keeps complete-history executions within the selected account", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "account-a-entry",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
      }),
      {
        ...availabilityExecution({
          id: "account-b-entry",
          row: 3,
          side: "buy",
          executedAt: "2025-01-03T14:30:00.000Z",
        }),
        accountId: "other-account",
        accountLabel: "其他账户",
      },
    ]);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );

    await user.click(
      within(await screen.findByRole("navigation", { name: "主导航" })).getByRole(
        "button",
        { name: "交易库" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "高级筛选" }));
    const filterDrawer = await screen.findByRole("dialog", {
      name: "高级筛选",
    });
    const accountGroup = within(filterDrawer)
      .getAllByRole("group", { name: "账户" })
      .find((group) =>
        within(group).queryByRole("checkbox", { name: "富途" }),
      );
    if (!accountGroup) {
      throw new Error("高级筛选抽屉缺少富途账户选项");
    }
    await user.click(
      within(accountGroup).getByRole("checkbox", { name: "富途" }),
    );
    await user.click(
      within(filterDrawer).getByRole("button", { name: "应用筛选" }),
    );
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = screen.getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(screen.getByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));

    await screen.findByLabelText("图表工具栏");
    openMoreRecords();
    await openCompleteHistory(user);
    expect(await within(screen.getByRole("region", { name: "导入交易回忆复盘工作区" })).findByText("本回合成交已全部显示")).toBeInTheDocument();
    openRecallTools();
    await user.click(screen.getByRole("button", { name: "统计" }));
    const stats = within(screen.getByRole("complementary", { name: "当前统计" }));
    expect(stats.getByText("已揭示成交").nextElementSibling).toHaveTextContent(/^1 \/ 1$/);
  });

  it("automatically syncs all episodes after importing a later episode", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "existing-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
      }),
      availabilityExecution({
        id: "existing-close",
        row: 3,
        side: "sell",
        executedAt: "2025-01-02T15:00:00.000Z",
      }),
    ]);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes("/api/instruments/resolve")
        ? Response.json({
            market: "US",
            symbol: "XPEV",
            name: "小鹏汽车",
            assetType: "stock",
            source: "nasdaq",
            confidence: "official",
            resolvedAt: "2026-07-30T00:00:00.000Z",
          })
        : Response.json(
            { error: { code: "source-unavailable" } },
            { status: 502 },
          ),
    );

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("combobox", { name: "交易回合" });
    vi.mocked(fetch).mockClear();
    await uploadStatement(
      user,
      futuImportFile([
        [
          "2025-01-06 22:30:00",
          "富途",
          "acct",
          "证券",
          "XPEV 小鹏汽车",
          "US",
          "买入开仓",
          "20250106",
          "USD",
          "10",
          "10",
          "-100",
          "0",
          "-100",
        ],
        [
          "2025-01-06 23:00:00",
          "富途",
          "acct",
          "证券",
          "XPEV 小鹏汽车",
          "US",
          "卖出平仓",
          "20250106",
          "USD",
          "-10",
          "11",
          "110",
          "0",
          "110",
        ],
      ]),
    );
    await user.click(
      await findImportConfirmation(),
    );
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([input]) =>
          String(input).includes("/api/market-data/intraday"),
        ),
      ).toBe(true),
    );

    await waitFor(() => expect(intradayRequests()).toHaveLength(1));
    expect(
      intradayRequests().map((request) => [
        request.searchParams.get("start"),
        request.searchParams.get("end"),
      ]),
    ).toEqual([
      ["2024-12-26T14:30:00.000Z", "2025-01-06T15:59:59.999Z"],
    ]);
  });

  it("automatically syncs all episodes when an import closes and opens positions", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "existing-open",
        row: 2,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
      }),
    ]);
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes("/api/instruments/resolve")
        ? Response.json({
            market: "US",
            symbol: "XPEV",
            name: "小鹏汽车",
            assetType: "stock",
            source: "nasdaq",
            confidence: "official",
            resolvedAt: "2026-07-30T00:00:00.000Z",
          })
        : Response.json(
            { error: { code: "source-unavailable" } },
            { status: 502 },
          ),
    );

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("combobox", { name: "交易回合" });
    vi.mocked(fetch).mockClear();
    await uploadStatement(
      user,
      futuImportFile([
        [
          "2025-01-02 23:00:00",
          "富途",
          "acct",
          "证券",
          "XPEV 小鹏汽车",
          "US",
          "卖出平仓",
          "20250102",
          "USD",
          "-10",
          "11",
          "110",
          "0",
          "110",
        ],
        [
          "2025-01-06 22:30:00",
          "富途",
          "acct",
          "证券",
          "XPEV 小鹏汽车",
          "US",
          "买入开仓",
          "20250106",
          "USD",
          "10",
          "10",
          "-100",
          "0",
          "-100",
        ],
        [
          "2025-01-06 23:00:00",
          "富途",
          "acct",
          "证券",
          "XPEV 小鹏汽车",
          "US",
          "卖出平仓",
          "20250106",
          "USD",
          "-10",
          "11",
          "110",
          "0",
          "110",
        ],
      ]),
    );
    await user.click(
      await findImportConfirmation(),
    );
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([input]) =>
          String(input).includes("/api/market-data/intraday"),
        ),
      ).toBe(true),
    );

    await waitFor(() => expect(intradayRequests()).toHaveLength(1));
    expect(
      intradayRequests().map((request) => [
        request.searchParams.get("start"),
        request.searchParams.get("end"),
      ]),
    ).toEqual([
      ["2024-12-26T14:30:00.000Z", "2025-01-06T15:59:59.999Z"],
    ]);
  });

  it("uses the unified replay workspace for a cached imported episode", async () => {
    const user = userEvent.setup();
    const instrument = {
      id: "HK:1810",
      symbol: "1810",
      name: "小米集团-W",
      market: "HK",
      currency: "HKD",
    };
    const executions: TradeExecution[] = [
      {
        id: "xiaomi-open",
        source: {
          platform: "futu",
          row: 2,
          sourceTimestampText: "开仓成交",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T02:00:00.000Z",
        quantity: "100",
        price: "34.5",
        fee: "0",
      },
      {
        id: "xiaomi-close",
        source: {
          platform: "futu",
          row: 3,
          sourceTimestampText: "平仓成交",
        },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-02T02:45:00.000Z",
        quantity: "100",
        price: "36.5",
        fee: "0",
      },
    ];
    saveImportedExecutions(executions);
    const [episode] = buildTradeEpisodes(executions);
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: instrument.id,
      candles: [
        {
          instrumentId: instrument.id,
          tradingDate: "2025-01-02",
          open: "34.5",
          high: "36.8",
          low: "34",
          close: "36.5",
          volume: "10000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2024-01-01",
          endDate: "2025-02-01",
          status: "complete",
          provider: "tencent",
          fetchedAt: "2025-01-03T00:00:00.000Z",
          missingTradingDates: [],
        },
      ],
      providerSymbol: {
        provider: "tencent",
        symbol: "hk01810",
      },
    });
    await repository.commitIntervalSyncResult({
      instrumentId: instrument.id,
      interval: "15m",
      candles: [
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:00:00.000Z",
          open: "34.5",
          high: "35",
          low: "34",
          close: "34.8",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:15:00.000Z",
          open: "34.8",
          high: "36",
          low: "34.7",
          close: "35.8",
          volume: "1200",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:30:00.000Z",
          open: "35.8",
          high: "36.2",
          low: "35.5",
          close: "36",
          volume: "900",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:45:00.000Z",
          open: "36",
          high: "36.8",
          low: "35.9",
          close: "36.5",
          volume: "1500",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-02T00:00:00.000Z",
          requestedEnd: "2025-01-02T23:59:59.999Z",
          actualStart: "2025-01-02T02:00:00.000Z",
          actualEnd: "2025-01-02T02:45:00.000Z",
          status: "complete",
          provider: "tencent",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      providerSymbol: {
        provider: "tencent",
        symbol: "hk01810",
      },
    });
    await new IndexedDbEpisodeReviewRepository().put({
      version: 1,
      episodeId: episode.id,
      instrumentId: instrument.id,
      updatedAt: "2025-01-03T00:00:00.000Z",
      plan: {
        thesis: "未来修订计划",
        expectedPath: "",
        invalidationCondition: "未来失效条件",
        targetRange: "未来目标",
        plannedRiskAmount: "50",
        confidence: 4,
      },
      planRevisions: [
        {
          knowledgeAt: "2025-01-02T02:00:00.000Z",
          plan: {
            thesis: "入场计划",
            expectedPath: "",
            invalidationCondition: "入场失效条件",
            targetRange: "入场目标",
            plannedRiskAmount: "100",
            confidence: 4,
          },
        },
        {
          knowledgeAt: "2025-01-02T02:30:00.000Z",
          plan: {
            thesis: "未来修订计划",
            expectedPath: "",
            invalidationCondition: "未来失效条件",
            targetRange: "未来目标",
            plannedRiskAmount: "50",
            confidence: 4,
          },
        },
      ],
      review: {
        decisionQuality: null,
        executionQuality: null,
        riskManagement: "",
        psychology: "",
        reusableRule: "",
        completed: false,
      },
      confirmedTagIds: [],
    });
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    expect(
      await screen.findByRole("heading", { name: /小米集团-W/ }),
    ).toBeInTheDocument();
    await screen.findByLabelText("图表工具栏", {}, { timeout: 10_000 });
    expect(
      await screen.findByRole("button", { name: "切换到 15m" }, { timeout: 10_000 }),
    ).toBeEnabled();
    for (const tool of screen.getAllByRole("button", { name: "趋势线" })) expect(tool).toBeEnabled();
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
    expect(screen.queryByText("当前决策首笔成交")).not.toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "复盘阶段" }),
      "holding",
    );
    expect(await screen.findByText("当前决策首笔成交")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "切换到 15m" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "切换到 15m" })).toHaveClass("active"));
    expect(
      screen.getByRole("button", { name: "下一根 K 线" }),
    ).toBeEnabled();
    expect(
      screen.queryByLabelText("导入股票成交详情"),
    ).not.toBeInTheDocument();
    const cursorBefore = screen.getByLabelText(/行情时间/).getAttribute("aria-label");

    await user.click(
      screen.getByRole("button", { name: "下一根 K 线" }),
    );

    // A cached imported candle becomes visible at its completed-bar boundary;
    // the first step moves from the daily session cutoff to that boundary.
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("2025-01-02 10:15:00"),
    );
    expect(screen.getByLabelText(/行情时间/).getAttribute("aria-label")).not.toBe(cursorBefore);

    await user.click(
      screen.getByRole("button", { name: "下一根 K 线" }),
    );
    expect(screen.getByRole("button", { name: "下一笔决策" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "下一笔决策" }));
    expect(screen.getAllByText(/卖 100 @ 36\.5/).length).toBeGreaterThan(0);

    const cursorBeforePeriodChangeLabel = screen.getByLabelText(/行情时间/).getAttribute("aria-label") ?? "";
    // The sale is known at 02:45 UTC; its 02:45–03:00 candle remains
    // incomplete, so only the preceding 10:45 HK boundary is visible.
    expect(cursorBeforePeriodChangeLabel).toContain("行情时间 2025-01-02 10:45:00 · Asia/Hong_Kong");
    const nextCandle = screen.getByRole("button", { name: "下一根 K 线" });
    expect(nextCandle).toBeEnabled();
    expect(screen.queryByLabelText("导入股票成交详情")).not.toBeInTheDocument();

    await user.click(nextCandle);
    await waitFor(() => expect(screen.getByLabelText(/行情时间/).getAttribute("aria-label"))
      .toContain("行情时间 2025-01-02 11:00:00 · Asia/Hong_Kong"));
    expect(nextCandle).toBeDisabled();
    const cursorAfterFinalCandleLabel = screen.getByLabelText(/行情时间/).getAttribute("aria-label");

    await user.click(screen.getByRole("button", { name: "切换到 1h" }));
    expect(screen.getByRole("button", { name: "切换到 1h" })).toHaveClass("active");
    // The sale's 02:45–03:00 bar and its containing 02:00–03:00 hour
    // share a knowledge boundary; switching periods must preserve the actual
    // cursor reached after explicitly revealing that final completed bar.
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute("aria-label", cursorAfterFinalCandleLabel);
    await user.click(screen.getByRole("button", { name: "搜索标的" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索标的" }), "1810");
    await user.click(
      screen.getByRole("option", {
        name: "小米集团-W 1810 HK",
      }),
    );
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    expect(
      screen.getByRole("region", { name: "15m 行情详情" }),
    ).toHaveTextContent("腾讯行情");
    expect(
      screen.getByRole("region", { name: "15m 行情详情" }),
    ).toHaveTextContent("15m、1h、4h");
    await user.click(screen.getByRole("button", { name: "图表设置" }));
    const volumeToggle = screen.getByRole("checkbox", { name: "显示成交量" });
    expect(volumeToggle).not.toBeChecked();
    await user.click(volumeToggle);
    await waitFor(() => expect(document.querySelector(".chart-stage")).toHaveAttribute(
      "data-show-volume",
      "true",
    ));
    expect(volumeToggle).toBeChecked();
    const layersButton = screen.getByRole("button", { name: "打开图层管理" });
    expect(layersButton).toBeEnabled();
    await user.click(layersButton);
    const layersPanel = screen.getByRole("region", { name: "绘图图层面板" });
    expect(layersPanel).toHaveTextContent("暂无绘图图层");
    await user.click(within(layersPanel).getByRole("button", { name: "关闭绘图图层" }));
    expect(screen.queryByRole("region", { name: "绘图图层面板" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "进入全屏" }),
    ).toHaveAttribute("title", "浏览器不支持全屏");
    expectOnlyLocalFxFetches();
  });

  it("exposes Recall snapshot controls for daily-only data", async () => {
    const instrument = {
      id: "HK:1357",
      symbol: "1357",
      name: "美图公司",
      market: "HK",
      currency: "HKD",
    };
    const execution: TradeExecution = {
      id: "meitu-open",
      source: { platform: "futu", row: 2 },
      accountId: "acct",
      accountLabel: "富途",
      instrument,
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "3",
      fee: "0",
    };
    saveImportedExecutions([execution]);
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: instrument.id,
      candles: [
        {
          instrumentId: instrument.id,
          tradingDate: "2025-01-02",
          open: "3",
          high: "3.2",
          low: "2.9",
          close: "3.1",
          volume: "10000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01357",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2024-01-01",
          endDate: "2025-02-01",
          status: "complete",
          provider: "tencent",
          fetchedAt: "2025-01-03T00:00:00.000Z",
          missingTradingDates: [],
        },
      ],
      providerSymbol: { provider: "tencent", symbol: "hk01357" },
    });
    await repository.commitIntervalSyncResult({
      instrumentId: instrument.id,
      interval: "15m",
      candles: [],
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-01T00:00:00.000Z",
          requestedEnd: "2025-01-03T23:59:59.999Z",
          status: "partial",
          reason: "provider-history-limit",
        },
      ],
    });
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /美图公司/ });
    await screen.findByLabelText("图表工具栏");

    for (const period of ["15m", "1h", "4h"]) {
      const button = screen.getByRole("button", {
        name: `切换到 ${period}`,
      });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute(
        "title",
        "公开行情源未覆盖该交易日期的 15 分钟行情",
      );
    }
    // Recall replaces the legacy notes tab with the working graph and staged
    // snapshot controls; detailed autosave/finalization is covered by the
    // dedicated RecallWorkspace tests.
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存快照" })).toBeEnabled();
    openMoreRecords();
    expect(screen.getByRole("button", { name: "完成本次复盘…" })).toBeEnabled();
    expectOnlyLocalFxFetches();
  });

  it("derives intraday availability from the selected episode window", async () => {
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
        id: "old-open",
        source: { platform: "futu", row: 2 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
        quantity: "10",
        price: "10",
        fee: "0",
      },
      {
        id: "old-close",
        source: { platform: "futu", row: 3 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-02T15:00:00.000Z",
        quantity: "10",
        price: "11",
        fee: "0",
      },
      {
        id: "new-open",
        source: { platform: "futu", row: 4 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-06T14:30:00.000Z",
        quantity: "10",
        price: "12",
        fee: "0",
      },
      {
        id: "new-close",
        source: { platform: "futu", row: 5 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-06T15:00:00.000Z",
        quantity: "10",
        price: "13",
        fee: "0",
      },
    ];
    saveImportedExecutions(executions);
    const [oldEpisode] = buildTradeEpisodes(executions);
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: instrument.id,
      candles: [
        {
          instrumentId: instrument.id,
          tradingDate: "2025-01-02",
          open: "10",
          high: "11",
          low: "9",
          close: "11",
          volume: "1000",
          currency: "USD",
          provider: "yahoo",
          providerSymbol: "XPEV",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        },
        {
          instrumentId: instrument.id,
          tradingDate: "2025-01-06",
          open: "12",
          high: "13",
          low: "11",
          close: "13",
          volume: "1000",
          currency: "USD",
          provider: "yahoo",
          providerSymbol: "XPEV",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2025-01-02",
          endDate: "2025-01-06",
          status: "complete",
          provider: "yahoo",
          fetchedAt: "2025-01-07T00:00:00.000Z",
          missingTradingDates: [],
        },
      ],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });
    await repository.commitIntervalSyncResult({
      instrumentId: instrument.id,
      interval: "15m",
      candles: [
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-06T14:30:00.000Z",
          open: "12",
          high: "12.5",
          low: "11.8",
          close: "12.4",
          volume: "1000",
          currency: "USD",
          provider: "yahoo",
          providerSymbol: "XPEV",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-06T14:30:00.000Z",
          requestedEnd: "2025-01-06T15:00:00.000Z",
          actualStart: "2025-01-06T14:30:00.000Z",
          actualEnd: "2025-01-06T14:30:00.000Z",
          status: "complete",
          provider: "yahoo",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        },
      ],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("option", { name: /第 2 回合/ });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeEnabled(),
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "交易回合" }),
      oldEpisode.id,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "切换到 15m" }),
      ).toBeDisabled(),
    );
    expect(
      screen.getByRole("button", { name: "切换到 15m" }),
    ).toHaveAttribute(
      "title",
      "该交易回合没有可用的 15 分钟行情",
    );
    expect(
      screen.getByRole("button", { name: "切换到 1D" }),
    ).toBeEnabled();
  });

  it.each([
    { label: "after the final cached candle", withCandle: true },
    { label: "without cached candles", withCandle: false },
  ])(
    "reveals the next execution $label without enabling next-candle navigation",
    async ({ withCandle }) => {
      const user = userEvent.setup();
      const instrument = {
        id: "HK:1810",
        symbol: "1810",
        name: "小米集团-W",
        market: "HK",
        currency: "HKD",
      };
      const executions: TradeExecution[] = [
        {
          id: "boundary-open",
          source: {
            platform: "futu",
            row: 2,
            sourceTimestampText: "开仓成交",
            sourceTimezone: "Asia/Shanghai",
          },
          accountId: "acct",
          accountLabel: "富途",
          instrument,
          side: "buy",
          executedAt: "2025-01-02T02:00:00.000Z",
          quantity: "100",
          price: "34.5",
          fee: "0",
        },
        {
          id: "boundary-close",
          source: {
            platform: "futu",
            row: 3,
            sourceTimestampText: "平仓成交",
            sourceTimezone: "Asia/Shanghai",
          },
          accountId: "acct",
          accountLabel: "富途",
          instrument,
          side: "sell",
          executedAt: "2025-01-02T02:45:00.000Z",
          quantity: "100",
          price: "36.5",
          fee: "0",
        },
      ];
      saveImportedExecutions(executions);
      if (withCandle) {
        await new IndexedDbMarketDataRepository()
          .commitIntervalSyncResult({
            instrumentId: instrument.id,
            interval: "15m",
            candles: [
              {
                instrumentId: instrument.id,
                interval: "15m",
                timestamp: "2025-01-02T02:00:00.000Z",
                open: "34.5",
                high: "35",
                low: "34",
                close: "34.8",
                volume: "1000",
                currency: "HKD",
                provider: "tencent",
                providerSymbol: "hk01810",
                adjustmentMode: "raw",
                fetchedAt: "2025-01-03T00:00:00.000Z",
              },
            ],
            coverage: [
              {
                interval: "15m",
                requestedStart: "2025-01-02T02:00:00.000Z",
                requestedEnd: "2025-01-02T02:00:00.000Z",
                actualStart: "2025-01-02T02:00:00.000Z",
                actualEnd: "2025-01-02T02:00:00.000Z",
                status: "complete",
                provider: "tencent",
                fetchedAt: "2025-01-03T00:00:00.000Z",
              },
            ],
            providerSymbol: {
              provider: "tencent",
              symbol: "hk01810",
            },
          });
      }

      render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
      await screen.findByRole("heading", {
        name: /小米集团-W/,
      });
      await screen.findByLabelText("图表工具栏");
      if (withCandle) {
        await user.click(screen.getByRole("button", { name: "切换到 15m" }));
      }

      const nextCandle = screen.getByRole("button", {
        name: "下一根 K 线",
      });
      // Recall keeps the next-bar action bounded by cached candles. The next
      // decision remains available even when the final cached bar is reached.
      if (withCandle) {
        expect(nextCandle).toBeEnabled();
        await user.click(nextCandle);
      }
      expect(nextCandle).toBeDisabled();
      const nextExecution = screen.getByRole("button", { name: "下一笔决策" });
      expect(nextExecution).toBeEnabled();

      if (!withCandle) {
        await user.click(nextExecution);
        expect(screen.getByRole("button", { name: "下一笔决策" })).toBeEnabled();
        expect(screen.queryByText("平仓成交")).not.toBeInTheDocument();
      }
      await user.click(nextExecution);

      if (withCandle) {
        expect(screen.getByLabelText(/行情时间 2025-01-02/)).toBeInTheDocument();
      } else {
        expect(screen.getByLabelText(/行情时间 尚未揭示；2025-01-02 10:45:00 · Asia\/Hong_Kong/)).toBeInTheDocument();
      }
      expect(screen.getAllByText(/卖 100 @ 36\.5/).length).toBeGreaterThan(0);
    },
  );

  it("preserves cached intervals and reports each failed refresh independently", async () => {
    const user = userEvent.setup();
    const instrument = {
      id: "HK:1810",
      symbol: "1810",
      name: "小米集团-W",
      market: "HK",
      currency: "HKD",
    };
    const execution: TradeExecution = {
      id: "refresh-open",
      source: { platform: "futu", row: 2 },
      accountId: "acct",
      accountLabel: "富途",
      instrument,
      side: "buy",
      executedAt: "2025-01-02T02:00:00.000Z",
      quantity: "100",
      price: "34.5",
      fee: "0",
    };
    saveImportedExecutions([execution]);
    const repository = new IndexedDbMarketDataRepository();
    await repository.commitSyncResult({
      instrumentId: instrument.id,
      candles: [
        {
          instrumentId: instrument.id,
          tradingDate: "2025-01-02",
          open: "34.5",
          high: "35",
          low: "34",
          close: "34.8",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          startDate: "2024-01-01",
          endDate: "2025-02-01",
          status: "partial",
          provider: "tencent",
          fetchedAt: "2025-01-03T00:00:00.000Z",
          missingTradingDates: ["2025-01-06"],
        },
      ],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    await repository.commitIntervalSyncResult({
      instrumentId: instrument.id,
      interval: "15m",
      candles: [
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:00:00.000Z",
          open: "34.5",
          high: "35",
          low: "34",
          close: "34.8",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
        {
          instrumentId: instrument.id,
          interval: "15m",
          timestamp: "2025-01-02T02:15:00.000Z",
          open: "34.8",
          high: "35.2",
          low: "34.7",
          close: "35",
          volume: "1000",
          currency: "HKD",
          provider: "tencent",
          providerSymbol: "hk01810",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-02T00:00:00.000Z",
          requestedEnd: "2025-01-02T03:00:00.000Z",
          actualStart: "2025-01-02T02:00:00.000Z",
          actualEnd: "2025-01-02T02:15:00.000Z",
          status: "partial",
          provider: "tencent",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", {
      name: /小米集团-W/,
    });
    await screen.findByLabelText("图表工具栏");
    const cursor = screen.getByLabelText(/行情时间/).getAttribute("aria-label");
    await user.click(screen.getByRole("button", { name: "行情数据详情" }));
    await user.click(
      screen.getByRole("button", { name: "刷新行情数据" }),
    );

    await waitFor(() => {
      const requests = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
      expect(requests.some((url) => url.includes("/api/market-data/daily?"))).toBe(true);
      expect(requests.some((url) => url.includes("/api/market-data/intraday?"))).toBe(true);
    });
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "15m 行情详情" }),
      ).toHaveTextContent(/1 小时：.*offline/),
    );
    expect(
      screen.getByRole("region", { name: "1D 行情详情" }),
    ).toHaveTextContent(/日线：.*offline/);
    expect(
      screen.getByRole("button", { name: "切换到 15m" }),
    ).toBeEnabled();
    expect(screen.getByLabelText(/行情时间/)).toHaveAttribute("aria-label", cursor);
  });

  it("reveals an imported provider candle only at its completed-bar knowledge boundary", async () => {
    const user = userEvent.setup();
    const execution = availabilityExecution({
      id: "completed-bar-entry",
      row: 1,
      side: "buy",
      executedAt: "2025-01-02T10:07:00.000Z",
    });
    saveImportedExecutions([execution]);
    const [episode] = buildTradeEpisodes([execution]);
    await new IndexedDbMarketDataRepository().commitIntervalSyncResult({
      instrumentId: availabilityInstrument.id,
      interval: "15m",
      candles: [
        {
          instrumentId: availabilityInstrument.id,
          interval: "15m",
          timestamp: "2025-01-02T10:00:00.000Z",
          knowledgeAt: "2025-01-02T10:15:00.000Z",
          open: "10",
          high: "12",
          low: "9",
          close: "11",
          volume: "1000",
          currency: "USD",
          provider: "yahoo",
          providerSymbol: "XPEV",
          adjustmentMode: "raw",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-02T10:00:00.000Z",
          requestedEnd: "2025-01-02T10:15:00.000Z",
          actualStart: "2025-01-02T10:00:00.000Z",
          actualEnd: "2025-01-02T10:00:00.000Z",
          status: "complete",
          provider: "yahoo",
          fetchedAt: "2025-01-03T00:00:00.000Z",
        },
      ],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });
    saveReviewState(episode.id, {
      version: 2,
      episodeId: episode.id,
      replayCursor: execution.executedAt,
      timeframe: "15m",
      activePanelTab: "stats",
      drawings: [],
    });

    const originalReplay = importedReplayHelpers.createImportedReplay;
    const replaySpy = vi.spyOn(importedReplayHelpers, "createImportedReplay");
    chartProbe.enabled = true;
    chartProbe.candles = [];
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });

    await user.click(screen.getByRole("button", { name: "切换到 15m" }));
    expect(screen.getByLabelText("行情时间 尚未揭示；目前未显示成交")).toBeInTheDocument();
    expect(chartProbe.candles).toHaveLength(0);
    expect(screen.queryByText(/收 11\.00/)).not.toBeInTheDocument();
    const inputBefore = replaySpy.mock.calls.at(-1)![0];
    expect(inputBefore.candles).toHaveLength(1);
    expect(inputBefore.storedCursor).toBe("2025-01-02T10:06:59.999Z");
    const resultBefore = replaySpy.mock.results.at(-1)!.value;
    expect(resultBefore.next()).toBe("2025-01-02T10:15:00.000Z");
    expect(resultBefore.next()).toBe(originalReplay(inputBefore).next());
    replaySpy.mockClear();
    await user.click(screen.getByRole("button", { name: "下一根 K 线" }));
    const revealed = chartProbe.candles.find(candle => candle.time === "2025-01-02T10:00:00.000Z");
    expect(revealed?.close).toBe(11);
    expect(screen.getByLabelText(/行情时间 2025-01-02 05:15:00 · America\/New_York；2025-01-02 05:07:00 · America\/New_York/)).toBeInTheDocument();
    replaySpy.mockRestore();
  });

  it("restores the selected episode replay context independently", async () => {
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
        id: "old-open",
        source: { platform: "futu", row: 2 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-02T14:30:00.000Z",
        quantity: "10",
        price: "10",
        fee: "0",
      },
      {
        id: "old-close",
        source: { platform: "futu", row: 3 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-02T15:00:00.000Z",
        quantity: "10",
        price: "11",
        fee: "0",
      },
      {
        id: "new-open",
        source: { platform: "futu", row: 4 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "buy",
        executedAt: "2025-01-06T14:30:00.000Z",
        quantity: "10",
        price: "12",
        fee: "0",
      },
      {
        id: "new-close",
        source: { platform: "futu", row: 5 },
        accountId: "acct",
        accountLabel: "富途",
        instrument,
        side: "sell",
        executedAt: "2025-01-06T15:00:00.000Z",
        quantity: "10",
        price: "13",
        fee: "0",
      },
    ];
    saveImportedExecutions(executions);
    const [oldEpisode, newEpisode] = buildTradeEpisodes(executions);
    const repository = new IndexedDbMarketDataRepository();
    const candleTimes = [
      "2025-01-02T14:30:00.000Z",
      "2025-01-02T14:45:00.000Z",
      "2025-01-02T15:00:00.000Z",
      "2025-01-06T14:30:00.000Z",
      "2025-01-06T14:45:00.000Z",
      "2025-01-06T15:00:00.000Z",
    ];
    await repository.commitIntervalSyncResult({
      instrumentId: instrument.id,
      interval: "15m",
      candles: candleTimes.map((timestamp, index) => ({
        instrumentId: instrument.id,
        interval: "15m" as const,
        timestamp,
        open: String(10 + index * 0.5),
        high: String(11 + index * 0.5),
        low: String(9 + index * 0.5),
        close: String(10.5 + index * 0.5),
        volume: "1000",
        currency: "USD",
        provider: "yahoo" as const,
        providerSymbol: "XPEV",
        adjustmentMode: "raw" as const,
        fetchedAt: "2025-01-07T00:00:00.000Z",
      })),
      coverage: [
        {
          interval: "15m",
          requestedStart: "2025-01-02T00:00:00.000Z",
          requestedEnd: "2025-01-06T23:59:59.999Z",
          actualStart: candleTimes[0],
          actualEnd: candleTimes.at(-1),
          status: "complete",
          provider: "yahoo",
          fetchedAt: "2025-01-07T00:00:00.000Z",
        },
      ],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });
    saveReviewState(oldEpisode.id, {
      version: 2,
      episodeId: oldEpisode.id,
      replayCursor: "2025-01-02T14:45:00.000Z",
      timeframe: "15m",
      activePanelTab: "notes",
      drawings: [
        {
          version: 2,
          id: "old-drawing",
          episodeId: oldEpisode.id,
          name: "旧回合趋势",
          tool: "trend-line",
          anchors: [
            { time: "2025-01-02T14:30:00.000Z", price: 10 },
            { time: "2025-01-02T14:45:00.000Z", price: 11 },
          ],
          style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
          zIndex: 0,
          hidden: false,
          locked: false,
          visibleOn: "all",
          stage: "during-replay",
          createdAtCursor: "2025-01-02T14:45:00.000Z",
        },
      ],
    });
    saveReviewState(newEpisode.id, {
      version: 2,
      episodeId: newEpisode.id,
      replayCursor: "2025-01-06T14:45:00.000Z",
      timeframe: "15m",
      activePanelTab: "stats",
      drawings: [
        {
          version: 2,
          id: "new-drawing",
          episodeId: newEpisode.id,
          name: "新回合趋势",
          tool: "trend-line",
          anchors: [
            { time: "2025-01-06T14:30:00.000Z", price: 12 },
            { time: "2025-01-06T14:45:00.000Z", price: 13 },
          ],
          style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
          zIndex: 0,
          hidden: false,
          locked: false,
          visibleOn: "all",
          stage: "during-replay",
          createdAtCursor: "2025-01-06T14:45:00.000Z",
        },
      ],
    });
    const reviewRepository = new IndexedDbEpisodeReviewRepository();
    await reviewRepository.put({
      ...defaultEpisodeRecord(newEpisode.id, instrument.id),
      plan: {
        ...defaultEpisodeRecord(newEpisode.id, instrument.id).plan,
        thesis: "新回合笔记",
      },
    });
    await reviewRepository.put({
      ...defaultEpisodeRecord(oldEpisode.id, instrument.id),
      plan: {
        ...defaultEpisodeRecord(oldEpisode.id, instrument.id).plan,
        thesis: "旧回合笔记",
      },
    });
    const oldRecallDocument = createRecallDocument(oldEpisode, "2025-01-07T00:00:00.000Z");
    const newRecallDocument = createRecallDocument(newEpisode, "2025-01-07T00:00:00.000Z");
    mockRecallRepository.documents.set(oldEpisode.id, {
      ...oldRecallDocument,
      working: {
        ...oldRecallDocument.working,
        cursor: "2025-01-02T14:45:00.000Z",
        executionCursor: "old-open",
        timeframe: "15m",
        selectedDecisionId: "old-open",
        drawings: [
          {
            version: 2,
            id: "old-drawing",
            episodeId: oldEpisode.id,
            name: "旧回合趋势",
            tool: "trend-line",
            anchors: [
              { time: "2025-01-02T14:30:00.000Z", price: 10 },
              { time: "2025-01-02T14:45:00.000Z", price: 11 },
            ],
            style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
            zIndex: 0,
            hidden: false,
            locked: false,
            visibleOn: "all",
            stage: "during-replay",
            createdAtCursor: "2025-01-02T14:45:00.000Z",
          },
        ],
      },
    });
    mockRecallRepository.documents.set(newEpisode.id, {
      ...newRecallDocument,
      working: {
        ...newRecallDocument.working,
        cursor: "2025-01-06T14:45:00.000Z",
        executionCursor: "new-open",
        timeframe: "15m",
        selectedDecisionId: "new-open",
        drawings: [
          {
            version: 2,
            id: "new-drawing",
            episodeId: newEpisode.id,
            name: "新回合趋势",
            tool: "trend-line",
            anchors: [
              { time: "2025-01-06T14:30:00.000Z", price: 12 },
              { time: "2025-01-06T14:45:00.000Z", price: 13 },
            ],
            style: { color: "#2f80ed", lineWidth: 2, opacity: 1 },
            zIndex: 0,
            hidden: false,
            locked: false,
            visibleOn: "all",
            stage: "during-replay",
            createdAtCursor: "2025-01-06T14:45:00.000Z",
          },
        ],
      },
    });
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    await screen.findByLabelText(/行情时间 2025-01-06/);
    await user.click(within(screen.getByLabelText("绘图工具")).getByRole("button", { name: "打开图层管理" }));
    expect(screen.getByDisplayValue("新回合趋势")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("旧回合趋势")).not.toBeInTheDocument();
    // Recall review text is attached to drawings/snapshots; the legacy notes
    // tab is covered by the dedicated Recall workspace tests.

    const originalReplay = importedReplayHelpers.createImportedReplay;
    const replaySpy = vi.spyOn(importedReplayHelpers, "createImportedReplay");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "交易回合" }),
      oldEpisode.id,
    );

    await screen.findByLabelText(/行情时间 2025-01-02/);
    const changedCall = replaySpy.mock.calls.find(([input]) => input.executions.some(e => e.id === "old-open"));
    expect(changedCall).toBeDefined();
    expect(changedCall![0].storedCursor).toBe("2025-01-02T14:45:00.000Z");
    const result = replaySpy.mock.results[replaySpy.mock.calls.indexOf(changedCall!)].value;
    expect(result.currentCursor).toBe(originalReplay(changedCall![0]).currentCursor);
    expect(result.nextExecution()).toBe(originalReplay(changedCall![0]).nextExecution());
    expect(result.nextExecution()).toBe("2025-01-02T15:00:00.000Z");
    replaySpy.mockRestore();

    expect(within(screen.getByLabelText("绘图工具")).getByRole("button", { name: "打开图层管理" })).toBeInTheDocument();
    // Per-episode Recall drawings and snapshot persistence are covered by the
    // dedicated RecallWorkspace tests; this parent test verifies navigation.
    expectOnlyLocalFxFetches();
  });

  it("opens the stock drawer and restores focus after Escape without resetting replay", async () => {
    const user = userEvent.setup();
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    const trigger = await screen.findByRole("button", { name: "打开股票列表" });
    const cursor = screen.getByTestId("replay-cursor").getAttribute("data-cursor");
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "选择复盘股票" });
    expect(within(dialog).getByRole("button", { name: "关闭股票列表" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "选择复盘股票" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByTestId("replay-cursor")).toHaveAttribute("data-cursor", cursor);
  });

  it("offers the import flow in data management from the empty workspace", async () => {
    const user = userEvent.setup();
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await expectEmptyProductionLibrary();
    await user.click(screen.getByRole("button", { name: "数据" }));
    const management = await screen.findByRole("region", { name: "数据管理" });
    await user.click(within(management).getByRole("button", { name: "导入交易记录" }));
    const importMenu = within(management).getByLabelText("导入方式");
    expect(within(importMenu).getByRole("button", { name: "导入记录 · PDF / Excel" })).toBeEnabled();
    expect(within(importMenu).getByRole("button", { name: "截图恢复" })).toBeEnabled();
    expect(within(importMenu).getByRole("button", { name: "导入 TradingView 模拟交易" })).toBeEnabled();
    expect(screen.getByLabelText("导入交易记录", { selector: "input" })).toHaveAttribute("multiple");
    expect(screen.getByLabelText("导入 TradingView 模拟交易", { selector: "input" })).toHaveAttribute("accept", ".csv,text/csv");
    expect(screen.getAllByLabelText("导入交易记录", { selector: "input" })).toHaveLength(1);
  });

  it("keeps alternate runs for one account and clears incompatible simulation scope", async () => {
    const user = userEvent.setup();
    function simulated(run: string, accountId: string, side: "buy" | "sell", row: number): TradeExecution {
      const executedAt = side === "buy" ? "2026-01-05T14:30:00.000Z" : "2026-01-06T14:30:00.000Z";
      return {
        ...availabilityExecution({ id: run + "-" + side, row, side, executedAt }),
        source: { platform: "tradingview", tradeNature: "simulation", simulationRunId: run, row },
        accountId,
        accountLabel: accountId,
      };
    }
    const executions = [
      simulated("run-a", "one", "buy", 1),
      simulated("run-b", "one", "buy", 2),
      simulated("run-b", "one", "sell", 3),
      simulated("run-c", "two", "buy", 4),
      availabilityExecution({ id: "room-live-ready", row: 5, side: "buy", executedAt: "2026-01-02T14:30:00.000Z" }),
    ];
    // Selecting simulation directly in the live library opens the separate
    // practice list. Enter through Data to exercise the shared run selector.
    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry({ view: "data" })}
        initialView="data"
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={productionStorageClient(executions)}
      />,
    );
    const select = (name: string) => screen.getByRole("combobox", { name });
    const account = () => select("共享账户");
    const run = () => select("共享模拟运行");
    const options = (element: HTMLElement) =>
      within(element).getAllByRole("option").map(option => option.getAttribute("value")).sort();
    const stock = () => screen.getByRole("button", { name: /展开.*交易回合/ });

    await screen.findByRole("region", { name: "数据管理" });
    await user.selectOptions(select("交易性质"), "simulation");
    await user.click(screen.getByRole("button", { name: "交易库" }));
    await screen.findByRole("region", { name: "交易库" });
    expect(select("交易性质")).toHaveValue("simulation");
    expect(options(account())).toEqual(["all", "one", "two"]);
    await user.selectOptions(account(), "one");
    await waitFor(() => expect(options(run())).toEqual(["", "run-a", "run-b"]));
    await user.selectOptions(run(), "run-a");
    await waitFor(() => expect(stock()).toHaveTextContent(/(未平仓|持仓中) 1 个回合/));
    expect(run()).toHaveValue("run-a");

    await user.selectOptions(run(), "run-b");
    await waitFor(() => expect(stock()).toHaveTextContent("2 笔成交 · 1 个回合"));
    expect(within(stock()).getByText("已平仓")).toBeVisible();
    expect(stock()).not.toHaveTextContent(/未平仓|持仓中/);
    expect(run()).toHaveValue("run-b");
    expect(options(run())).toEqual(["", "run-a", "run-b"]);
    expect(options(account())).toEqual(["all", "one", "two"]);
    await user.selectOptions(run(), "run-a");
    await waitFor(() => expect(stock()).toHaveTextContent(/(未平仓|持仓中) 1 个回合/));
    await user.selectOptions(account(), "two");
    await waitFor(() => expect(run()).toHaveValue(""));
    expect(options(run())).toEqual(["", "run-c"]);
    await user.selectOptions(run(), "run-c");
    await user.selectOptions(select("交易性质"), "live");
    await waitFor(() => expect(select("交易性质")).toHaveValue("live"));
    expect(screen.queryByLabelText("共享模拟运行")).toBeNull();
    expect(account()).toHaveValue("all");
    expect(options(account())).toEqual(["acct", "all"]);
  });

  it("retains the health scope after changing analysis filters and keeps global data views unfiltered", async () => {
    const user = userEvent.setup();
    const execution: TradeExecution = {
      ...availabilityExecution({
        id: "analysis-scope-live",
        row: 1,
        side: "buy",
        executedAt: "2026-09-10T14:30:00.000Z",
      }),
      source: { platform: "futu", row: 1, tradeNature: "live" },
    };
    const storageClient = createLegacySqliteClient();
    storageClient.getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1, migration: null, executions: [execution], importHistory: [], instruments: [],
      reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );
    await screen.findByRole("region", { name: "交易库" });
    await user.click(screen.getByRole("button", { name: "分析" }));

    const insights = await screen.findByRole("region", { name: "模式洞察" });
    const nature = within(insights).getByRole("combobox", { name: "交易性质" });
    await user.selectOptions(nature, "unknown");
    expect(nature).toHaveValue("unknown");
    await user.selectOptions(nature, "live");
    expect(nature).toHaveValue("live");

    await user.click(screen.getByRole("button", { name: "数据" }));
    const management = await screen.findByRole("region", { name: "数据管理" });
    expect(within(management).queryByRole("combobox", { name: "交易性质" })).toBeNull();
    await user.click(within(management).getByRole("tab", { name: "数据健康" }));
    expect(within(management).getByRole("combobox", { name: "交易性质" })).toHaveValue("live");
    expect(within(management).getByRole("combobox", { name: "共享账户" })).toHaveValue("all");
  });

  it("does not expose canonical TradingView source runs as business run filters", async () => {
    const execution: TradeExecution = {
      ...availabilityExecution({ id: "canonical-source-run", row: 1, side: "buy", executedAt: "2026-09-10T14:30:00.000Z" }),
      accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      accountLabel: "TradingView · 模拟盘",
      source: { platform: "tradingview", row: 1, tradeNature: "simulation", simulationRunId: "source-run-only" },
    };
    const storageClient = createLegacySqliteClient();
    storageClient.getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1, migration: null, executions: [execution], importHistory: [], instruments: [],
      reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    const user = userEvent.setup();
    // Exercise the in-page scope selector. The formal entry redirects to the simulation library.
    render(
      <TradeReviewWorkspace
        homeLibraryEntry={openLiveWorkspaceEntry()}
        initialFrame={initialFrame}
        showDemo={false}
        storageClient={storageClient}
      />,
    );

    await screen.findByRole("button", { name: "交易库" });
    await user.click(screen.getByRole("button", { name: "交易库" }));
    const library = await screen.findByRole("region", { name: "交易库" });
    const nature = within(library).getByRole("combobox", { name: "交易性质" });
    await user.selectOptions(nature, "simulation");
    // Changing nature replaces the live controls with simulation controls.
    const currentLibrary = () => within(screen.getByRole("region", { name: "交易库" }));
    const account = () => currentLibrary().getByRole("combobox", { name: "共享账户" });
    await waitFor(() => expect(within(account()).getByRole("option", { name: /TradingView/ })).toHaveValue(TRADINGVIEW_CANONICAL_ACCOUNT_ID));
    await user.selectOptions(account(), TRADINGVIEW_CANONICAL_ACCOUNT_ID);
    await waitFor(() => expect(account()).toHaveValue(TRADINGVIEW_CANONICAL_ACCOUNT_ID));
    expect(currentLibrary().getByRole("combobox", { name: "交易性质" })).toHaveValue("simulation");
    expect(currentLibrary().queryByRole("combobox", { name: "共享模拟运行" })).not.toBeInTheDocument();
  });

  it("returns to the trading room with its filters, period, and calendar view after opening a holding review", async () => {
    const { DashboardTestWorkspace, loadDashboard } = await import("../../tests/legacy-dashboard/dashboard-workspace");
    await loadDashboard();
    const user = userEvent.setup();
    const executions = [
      availabilityExecution({
        id: "room-holding-return",
        row: 2,
        side: "buy",
        executedAt: "2026-09-10T14:30:00.000Z",
      }),
    ];
    const storageClient = createLegacySqliteClient();
    storageClient.getBootstrap = vi.fn().mockResolvedValue({
      schemaVersion: 1, migration: null, executions, importHistory: [], instruments: [],
      reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [],
      settings: { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" },
    } satisfies StorageBootstrap);
    render(<DashboardTestWorkspace initialFrame={initialFrame} showDemo={false} storageClient={storageClient} />);

    await screen.findByText("1 个未平仓回合");
    const dashboard = await screen.findByRole("region", { name: "我的交易室" });
    const scope = within(dashboard).getByRole("region", { name: "交易室范围" });
    await user.click(within(scope).getByRole("tab", { name: "近3个自然月" }));
    await user.click(within(dashboard).getByRole("button", { name: /^筛选/ }));
    await user.click(within(scope).getByText("更多筛选", { exact: true }));
    const currencyFilter = within(scope).getByRole("combobox", { name: "交易室币种筛选" });
    await user.selectOptions(currencyFilter, "USD");
    const performance = within(dashboard).getByRole("region", { name: "业绩趋势与日历" });
    const calendar = within(performance).getByRole("region", { name: "盈亏日历" });
    expect(within(calendar).getByRole("heading", { name: /盈亏日历/ })).toBeInTheDocument();
    const calendarLevels = within(performance).getByRole("group", { name: "日历层级" });
    await user.click(within(calendarLevels).getByRole("button", { name: "年" }));
    expect(within(calendarLevels).getByRole("button", { name: "年" })).toHaveAttribute("aria-pressed", "true");

    const holdings = await screen.findByRole("region", { name: "当前持仓" });
    await within(holdings).findByText("1 个未平仓回合");
    await user.click(within(holdings).getByRole("button", { name: "打开持仓回合复盘" }));
    await screen.findByLabelText("图表工具栏");
    expect(document.querySelector('section[aria-label="我的交易室"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: "返回我的交易室" }));

    const returnedDashboard = await screen.findByRole("region", { name: "我的交易室" });
    expect(within(returnedDashboard).getByRole("button", { name: "打开持仓回合复盘" })).toHaveFocus();
    const returnedScope = within(returnedDashboard).getByRole("region", { name: "交易室范围" });
    expect(within(returnedScope).getByRole("tab", { name: "近3个自然月" })).toHaveAttribute("aria-selected", "true");
    const returnedCalendar = within(
      within(returnedDashboard).getByRole("region", { name: "业绩趋势与日历" }),
    ).getByRole("region", { name: "盈亏日历" });
    expect(within(returnedCalendar).getByRole("heading", { name: /盈亏日历/ })).toBeInTheDocument();
    expect(within(returnedCalendar).getByRole("button", { name: "年" })).toHaveAttribute("aria-pressed", "true");
    const returnedCalendarLevels = within(within(returnedDashboard).getByRole("region", { name: "业绩趋势与日历" })).getByRole("group", { name: "日历层级" });
    expect(within(returnedCalendarLevels).getByRole("button", { name: "年" })).toHaveAttribute("aria-pressed", "true");
    const returnedFilterToggle = within(returnedDashboard).getByRole("button", { name: /^筛选/ });
    if (returnedFilterToggle.getAttribute("aria-expanded") !== "true") {
      await user.click(returnedFilterToggle);
    }
    expect(within(returnedScope).getByRole("combobox", { name: "交易室币种筛选" })).toHaveValue("USD");
    expect(within(returnedScope).getByText("更多筛选 · 1 项已启用")).toBeInTheDocument();
  });

  it.each(["full", "indexed", "scoped"])("keeps the library round number for each same-time episode ID in Recall (%s)", async mode => {
    const user = userEvent.setup();
    const round = (start: number, day: string, accountId = "acct") => (["buy", "sell"] as const).map((side, i) => ({
      ...availabilityExecution({ id: `round-${start + i}`, row: start + i, side, executedAt: `${day}T14:30:00Z` }),
      source: { platform: "futu", tradeNature: "live", row: start + i, sourceOrder: start + i, fileFingerprint: "rounds" } as const,
      accountId,
    }));
    const day = "2026-03-04";
    const fills = [...round(1, day), ...round(3, day)];
    if (mode === "indexed") fills.push(...round(5, day, "second"), ...round(7, "2026-03-05"));
    if (mode === "scoped") fills.push(...round(5, "2026-03-03"), ...round(7, "2026-03-05"));
    saveImportedExecutions(fills);
    const client = mockSqliteClient.current as SqliteHttpClient;
    const bind = vi.spyOn(livePairBinding, "bindPairs");
    if (mode === "indexed") {
      const bootstrap = await client.getBootstrap();
      client.getBootstrap = async () => ({ ...bootstrap, livePairIndex: prepareLivePairIndex(bootstrap).index });
    }
    const scoped = mode === "scoped";
    const readScope = vi.spyOn(client, "getLibraryScope");
    render(<TradeReviewWorkspace initialFrame={initialFrame} showDemo={false}
      homeLibraryEntry={scoped
        ? { accounts: ["acct"], market: "all", from: day, to: null, instrumentId: availabilityInstrument.id, returnTo: "/home" }
        : { accounts: [], market: "all", from: null, to: null }}
      legacyStateExporter={async () => null} activeAliasLoader={testRevisionAliases} />);
    const library = await screen.findByRole("region", { name: "交易库" });
    const stockToggle = await within(library).findByRole("button", { name: /^(展开|收起)小鹏汽车交易回合/ });
    if (stockToggle.getAttribute("aria-expanded") !== "true") await user.click(stockToggle);
    if (mode === "indexed") expect(bind).toHaveReturnedWith(true);
    if (scoped) expect(readScope).toHaveBeenCalledOnce();
    const count = mode === "full" ? 2 : scoped ? 3 : 4;
    const rounds = Array.from({ length: count }, (_, i) => within(library).getByRole("button", { name: new RegExp(`^打开小鹏汽车第${i + 1}次交易`) }));
    const ids = rounds.map(row => row.getAttribute("data-library-focus")!.slice("stock-round:".length));
    await user.click(rounds[0]);
    const selector = await screen.findByRole("combobox", { name: "交易回合" });
    expect(selector).toHaveValue(ids[0]);
    const options = within(selector).getAllByRole("option");
    expect(options).toHaveLength(ids.length);
    expect(new Set(options.map(option => option.getAttribute("value")))).toEqual(new Set(ids));
    expect(options.map(option => option.getAttribute("value"))).toEqual([...ids].reverse());
    expect(new Set(options.map(option => option.textContent)).size).toBe(options.length);
    ids.forEach((id, index) => {
      expect(within(selector).getByRole("option", { name: `第 ${index + 1} 回合` })).toHaveValue(id);
    });
    await user.selectOptions(selector, ids[1]);
    const current = () => screen.getByRole("combobox", { name: "交易回合" });
    await waitFor(() => expect(current()).toHaveValue(ids[1]));
    const switchedOptions = within(current()).getAllByRole("option");
    expect(new Set(switchedOptions.map(option => option.getAttribute("value")))).toEqual(new Set(ids));
    expect(current()).toHaveDisplayValue("第 2 回合");
    if (mode === "full") {
      const more = () => screen.getByRole("button", { name: "更多" });
      await user.click(more());
      await user.click(screen.getByRole("button", { name: "查看完整历史" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "查看完整历史" }));
      expect(current()).toHaveDisplayValue("第 2 回合 · 已平仓");
      if (more().getAttribute("aria-expanded") !== "true") await user.click(more());
      const actions = screen.getByRole("group", { name: "更多回放与记录动作" });
      await user.click(within(actions).getByRole("button", { name: "返回回放" }));
      expect(current()).toHaveDisplayValue("第 2 回合");
    }
  });

  it.each(["full", "indexed"])("distinguishes matching live library numbers across legacy and explicit entries (%s)", async mode => {
    const user = userEvent.setup();
    const first = availabilityExecution({ id: "legacy", row: 1, side: "buy", executedAt: "2026-03-04T14:30:00Z" });
    // The historic row has no explicit nature. Its supported contract and
    // fingerprint establish live provenance without rewriting its episode ID.
    first.source = { platform: "futu", row: 1, inputKind: "statement", formatRuleId: "futu/xlsx/trades-v1", fileFingerprint: "a".repeat(64) };
    // Same-account live fills now share one inventory, so an intervening
    // close is needed to produce two rounds at the same opening timestamp.
    const explicit: TradeExecution = {
      ...first, id: "explicit", source: { ...first.source, row: 3, tradeNature: "live" },
      accountId: mode === "full" ? "other" : first.accountId,
    };
    const close: TradeExecution = {
      ...first, id: "legacy-close", side: "sell", source: { ...first.source, row: 2 },
    };
    const fills = mode === "full" ? [first, explicit] : [first, close, explicit];
    expect(buildTradeEpisodes(fills).map(episode => episode.executions[0].id)).toEqual(["legacy", "explicit"]);
    saveImportedExecutions(fills);
    if (mode === "indexed") {
      const client = mockSqliteClient.current as SqliteHttpClient;
      const bootstrap = await client.getBootstrap();
      client.getBootstrap = async () => ({ ...bootstrap, livePairIndex: prepareLivePairIndex(bootstrap).index });
    }
    render(<TradeReviewWorkspace initialFrame={initialFrame} showDemo={false}
      homeLibraryEntry={{ accounts: [], market: "all", from: null, to: null }}
      legacyStateExporter={async () => null} activeAliasLoader={testRevisionAliases} />);
    const library = await screen.findByRole("region", { name: "交易库" });
    await user.click(await within(library).findByRole("button", { name: /^展开小鹏汽车交易回合/ }));
    const rows = within(library).getAllByRole("button", { name: /^打开小鹏汽车第\d+次交易/ });
    expect(rows).toHaveLength(2);
    const ids = rows.map(row => row.getAttribute("data-library-focus")!.slice("stock-round:".length))
      .sort((a, b) => a.localeCompare(b));
    const [firstRow, secondRow] = [1, 2].map(n => within(library).getByRole("button", { name: new RegExp(`^打开小鹏汽车第${n}次交易`) }));
    expect(firstRow).toHaveAttribute("data-library-focus", `stock-round:${ids[0]}`);
    expect(secondRow).toHaveAttribute("data-library-focus", `stock-round:${ids[1]}`);
    await user.click(secondRow);
    const selector = await screen.findByRole("combobox", { name: "交易回合" });
    expect(selector).toHaveValue(ids[1]);
    expect(selector).toHaveDisplayValue("第 2 回合");
    expect(within(selector).getByRole("option", { name: "第 1 回合" })).toHaveValue(ids[0]);
    await user.selectOptions(selector, ids[0]);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "交易回合" })).toHaveValue(ids[0]));
  });

  it("returns to the library with its expanded stock context after opening a library round", async () => {
    const user = userEvent.setup();
    saveImportedExecutions([
      availabilityExecution({
        id: "library-return-buy",
        row: 2,
        side: "buy",
        executedAt: "2026-09-10T14:30:00.000Z",
      }),
      availabilityExecution({
        id: "library-return-sell",
        row: 3,
        side: "sell",
        executedAt: "2026-09-11T14:30:00.000Z",
      }),
    ]);

    render(
      <TradeReviewWorkspace
        formalSimulationEntry
        homeLibraryEntry={openLiveWorkspaceEntry({ mode: "stocks" })}
        initialFrame={initialFrame}
        showDemo={false}
      />,
    );
    await user.click(
      within(await screen.findByRole("navigation", { name: "主导航" })).getByRole(
        "button",
        { name: "交易库" },
      ),
    );
    const library = await screen.findByRole("region", { name: "交易库" });
    expect(within(library).getByRole("tab", { name: "按标的浏览" })).toHaveAttribute("aria-selected", "true");
    const stock = within(library).getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (stock.getAttribute("aria-expanded") !== "true") await user.click(stock);
    await user.click(await within(library).findByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));
    await screen.findByLabelText("图表工具栏");
    const backToLibrary = screen.getByRole("button", { name: "返回交易库" });
    expect(backToLibrary).toHaveAccessibleName("返回交易库");
    await user.click(backToLibrary);

    const returnedLibrary = await screen.findByRole("region", { name: "交易库" });
    expect(within(returnedLibrary).getByRole("button", { name: /^收起小鹏汽车交易回合（[^，]+，[^）]+）$/ })).toBeInTheDocument();
  });

  it("opens stock entries in the shared workbench and preserves library browsing state", async () => {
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
        accountId: "acct-second",
        accountLabel: "第二账户",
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
    const cacheReads = vi.spyOn(mockSqliteClient.current as SqliteHttpClient, "getMarketData");
    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);

    await screen.findByRole("heading", {
      name: /小鹏汽车/,
      level: 1,
    });
    await screen.findByRole("combobox", { name: "交易回合" });
    cacheReads.mockClear();
    await user.click(screen.getByRole("button", { name: "交易库" }));

    expect(
      await screen.findByRole("heading", { name: "交易库" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索股票" }), "XPEV");
    await user.selectOptions(screen.getByRole("combobox", { name: "按市场筛选" }), "US");
    await user.click(
      screen.getByRole("button", { name: /^高级筛选/ }),
    );
    const filterDrawer = await screen.findByRole("dialog", {
      name: "高级筛选",
    });
    await user.selectOptions(
      within(filterDrawer).getByRole("combobox", { name: "年份" }),
      "2025",
    );
    await user.click(
      within(filterDrawer).getByRole("button", { name: "应用筛选" }),
    );
    expect(
      screen.getByRole("button", { name: "移除年份：2025" }),
    ).toBeInTheDocument();
    const scrollOwner = () => screen.getByRole("region", { name: "交易库" }).closest<HTMLElement>(".workspace.library-mode")!;
    expect(screen.getByRole("tab", { name: "按标的浏览" })).toHaveAttribute("aria-selected", "true");
    fireEvent.scroll(scrollOwner(), { target: { scrollTop: 240 } });
    const xpevStock = screen.getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(
      screen.getByRole("button", { name: /^打开小鹏汽车第2次交易/ }),
    );
    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    const newEpisode = buildTradeEpisodes(imported).find((episode) => episode.accountId === "acct-second");
    expect(newEpisode).toBeDefined();
    expect(screen.getByRole("combobox", { name: "交易回合" })).toHaveValue(newEpisode!.id);
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();

    const olderEpisode = buildTradeEpisodes(imported).find((episode) => episode.startedAt === "2025-01-02T14:30:00.000Z")!;
    await user.click(screen.getByRole("button", { name: /第 1 次交易/ }));
    expect(screen.getByRole("combobox", { name: "交易回合" })).toHaveValue(olderEpisode.id);
    await user.click(screen.getByRole("button", { name: "交易库" }));
    expect(screen.getByRole("heading", { name: "交易库" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("XPEV");
    expect(screen.getByRole("combobox", { name: "按市场筛选" })).toHaveValue("US");
    expect(
      screen.getByRole("button", { name: "移除年份：2025" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /^高级筛选/ }),
    );
    const reopenedFilterDrawer = await screen.findByRole("dialog", {
      name: "高级筛选",
    });
    expect(
      within(reopenedFilterDrawer).getByRole("combobox", { name: "年份" }),
    ).toHaveValue("2025");
    await user.click(
      within(reopenedFilterDrawer).getByRole("button", { name: "取消" }),
    );
    expect(scrollOwner().scrollTop).toBe(240);
    expect(cacheReads).not.toHaveBeenCalled();
    expectOnlyLocalFxFetches();
  });

  it("hydrates cached candles for library stocks that are not selected in replay", async () => {
    const user = userEvent.setup();
    const executions: TradeExecution[] = [
      {
        id: "xiaomi-buy",
        source: { platform: "futu", row: 2, tradeNature: "live" },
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
        source: { platform: "futu", row: 3, tradeNature: "live" },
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
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = screen.getByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(screen.getByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }));

    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "行情数据详情" })).toBeInTheDocument();
    expectOnlyLocalFxFetches();
  });

  it("hydrates the review record for the exact position episode and exposes Recall capture controls", async () => {
    const user = userEvent.setup();
    const executions: TradeExecution[] = [
      {
        id: "xpev-review-buy",
        source: { platform: "futu", row: 2, tradeNature: "live" },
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
        source: { platform: "futu", row: 3, tradeNature: "live" },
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
    const [episode] = buildTradeEpisodes(executions);
    await new IndexedDbMarketDataRepository().commitSyncResult({
      instrumentId: "US:XPEV",
      candles: ["2025-01-02", "2025-01-03"].map((tradingDate) => ({
        instrumentId: "US:XPEV",
        tradingDate,
        open: "11",
        high: "13",
        low: "10",
        close: "12",
        volume: "1000",
        currency: "USD",
        provider: "yahoo" as const,
        providerSymbol: "XPEV",
        adjustmentMode: "raw" as const,
        fetchedAt: "2025-01-04T00:00:00Z",
      })),
      coverage: [{
        startDate: "2025-01-01",
        endDate: "2025-02-01",
        status: "complete",
        provider: "yahoo",
        fetchedAt: "2025-01-04T00:00:00Z",
        missingTradingDates: [],
      }],
      providerSymbol: { provider: "yahoo", symbol: "XPEV" },
    });
    const record: EpisodeReviewRecord = {
      version: 1,
      episodeId: episode.id,
      instrumentId: "US:XPEV",
      updatedAt: "2025-01-04T00:00:00.000Z",
      plan: {
        thesis: "等待突破",
        expectedPath: "",
        invalidationCondition: "",
        targetRange: "",
        plannedRiskAmount: "100",
        confidence: 4,
      },
      review: {
        decisionQuality: 4,
        executionQuality: 4,
        riskManagement: "",
        psychology: "",
        reusableRule: "",
        completed: true,
      },
      confirmedTagIds: ["breakout"],
    };
    const reviews = new IndexedDbEpisodeReviewRepository();
    await reviews.put(record);
    vi.mocked(fetch).mockClear();

    render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={initialFrame} />);
    await screen.findByRole("heading", { name: /小鹏汽车/, level: 1 });
    await user.click(screen.getByRole("button", { name: "交易库" }));
    await settleWorkspaceImports();
    await user.click(screen.getByRole("tab", { name: "按标的浏览" }));
    const xpevStock = await screen.findByRole("button", { name: /^(展开|收起)小鹏汽车交易回合（[^，]+，[^）]+）$/ });
    if (xpevStock.getAttribute("aria-expanded") !== "true") await user.click(xpevStock);
    await user.click(
      await screen.findByRole("button", { name: /^打开小鹏汽车第\d+次交易/ }),
    );
    await settleWorkspaceImports();

    expect(await screen.findByLabelText("图表工具栏")).toBeInTheDocument();
    expect(screen.getByLabelText("阶段快照")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "交易回合" })).toHaveValue(episode.id);
    expect(screen.queryByText(/有成交找不到对应 K 线/)).not.toBeInTheDocument();
    const retainButton = screen.getByRole("button", { name: "保存快照" });
    expect(retainButton).toBeEnabled();
    expectOnlyLocalFxFetches();
  });
});
