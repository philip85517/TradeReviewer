import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, onTestFinished, vi } from "vitest";

import { initializeSqlite } from "../../../db/sqlite";
import { buildOnce } from "../../../scripts/home-build-entry";
import type { FullRequestV1 } from "../../lib/home/full-contracts";
import { replaceFxSnapshot } from "../../lib/fx/storage";
import { fullHttp } from "../../lib/home/full-http";
import { FullHomeStore } from "../../lib/home/full-store";
import { getDemoReplayFrame } from "../../lib/demo/server-replay-provider";
import { getRecallDocument } from "../../lib/recall/server-repository";
import { getSqliteStore } from "../../lib/storage/sqlite-store";
import { AppShell } from "../shell/app-shell";
import { createLegacySqliteClient } from "../test-support/legacy-sqlite-client";
import { TradeReviewWorkspace } from "../trade-review-workspace";
import { fullLibraryEntry } from "./full-library";
import { FullHomepage } from "./full-homepage";
import { FULL_CONTEXT_KEY } from "./full-state";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => router,
}));

// The lazy recall workspace captures fetch once. Route it to the current test's SQLite fixture.
const fixtureFetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>();

function setupHome({ paged = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "home-asset-filter-"));
  const path = join(dir, "private.sqlite");
  const db = new DatabaseSync(path);
  const previousUrl = location.href;
  const previousState = history.state;
  onTestFinished(() => {
    router.push.mockReset();
    cleanup();
    vi.useRealTimers();
    fixtureFetch.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    sessionStorage.removeItem(FULL_CONTEXT_KEY);
    history.replaceState(previousState, "", previousUrl);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  history.replaceState(null, "", "/home");
  vi.stubEnv("TRADEREVIEW_DB_PATH", path);
  initializeSqlite(db);
  const instrument = db.prepare(
    "INSERT INTO instruments(id,symbol,name,market,currency,metadata_json) VALUES(?,?,?,'US','USD',?)",
  );
  const buy = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,trade_nature,evidence_json) VALUES(?,?,'A','buy','2026-09-10T14:30:00Z','1','10','0','live',?)",
  );
  // Neither symbol nor execution identifies the asset class.
  const instruments = [["ROOMA", "etf"], ["ROOMB", "stock"]];
  if (paged) {
    for (let i = 1; i <= 8; i++) instruments.push([`ROOMX${i}`, "etf"]);
  }
  for (const [symbol, assetType] of instruments) {
    const metadata = {
      market: "US", symbol, name: symbol, assetType, source: "statement",
      confidence: "statement", resolvedAt: "2026-09-10T00:00:00Z",
    };
    instrument.run("US:" + symbol, symbol, symbol, JSON.stringify(metadata));
    buy.run(symbol, "US:" + symbol, JSON.stringify({ source: { platform: "fixture" } }));
  }
  if (paged) {
    // Eight larger ETFs put ROOMA alone on the second page by market value.
    const candle = db.prepare(
      "INSERT INTO daily_candles(instrument_id,date,open,high,low,close,volume,provider,provider_symbol,currency,fetched_at) VALUES(?,'2026-12-18',?,?,?,?,'5000','local',?,'USD','2026-12-19T00:00:00Z')",
    );
    instruments.forEach(([symbol, assetType], i) => {
      if (assetType !== "etf") return;
      const price = String(10 + i);
      candle.run("US:" + symbol, price, price, price, price, symbol);
    });
    replaceFxSnapshot(db, {
      version: 1, baseCurrency: "CNY", rates: { CNY: 1, HKD: 0.9, USD: 7 },
      source: { id: "frankfurter-ecb", label: "fixture", url: "https://example.com", attributionUrl: "https://example.com" },
      rateDate: "2026-12-18", fetchedAt: "2026-12-19T00:00:00Z", lastAttemptedAt: "2026-12-19T00:00:00Z", cacheStatus: "fresh",
    });
  }
  const asOf = "2026-12-20T04:00:00Z";
  const { release } = buildOnce(path, asOf);
  const store = new FullHomeStore(db);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(asOf) });
  vi.stubGlobal("fetch", fixtureFetch);
  fixtureFetch.mockImplementation(async (input) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === "/api/storage/recall") {
      const episode = url.searchParams.get("episodeId");
      if (!episode) throw new Error("Missing episode");
      const draft = getRecallDocument(db, episode);
      return draft ? Response.json(draft) : Response.json({error: {code: "not-found"}}, {status: 404});
    }
    if (url.pathname === "/api/home/detail") {
      expect(JSON.parse(url.searchParams.get("version")!)).toBe(release);
      return Response.json(store.detail(release, JSON.parse(url.searchParams.get("target")!)));
    }
    if (url.pathname === "/api/home/calendar") return fullHttp(db, "calendar", url.searchParams);
    if (url.pathname === "/api/home/holding-review") return fullHttp(db, "holding-review", url.searchParams);
    if (url.pathname !== "/api/home/full") throw new Error("Unexpected read " + url.pathname);
    const request: FullRequestV1 = JSON.parse(url.searchParams.get("request")!);
    return Response.json(store.read(request, release));
  });
  return getSqliteStore(db);
}

it("passes stored instrument metadata into the trading room scope", async () => {
  setupHome();
  const user = userEvent.setup();
  render(<FullHomepage />);
  const table = within(await screen.findByRole("region", { name: "持仓明细，可横向滚动" }));
  expect(table.getByRole("button", { name: /查看.*ROOMA/ })).toBeVisible();
  expect(table.getByRole("button", { name: /查看.*ROOMB/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "附加筛选" }));
  await user.click(screen.getByRole("checkbox", { name: "ETF" }));
  await user.click(screen.getByRole("button", { name: "应用筛选" }));
  await waitFor(() => expect(table.queryByRole("button", { name: /查看.*ROOMB/ })).toBeNull());
  expect(table.getByRole("button", { name: /查看.*ROOMA/ })).toBeVisible();
  expect(table.getAllByRole("button", { name: /查看.*详情/ })).toHaveLength(1);
});

it("keeps a single selected rail through a real homepage and live library round trip", async () => {
  setupHome();
  const user = userEvent.setup();
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("scrollY", 180);
  const { rerender } = render(<AppShell><FullHomepage /></AppShell>);
  await screen.findByRole("region", { name: "持仓明细，可横向滚动" });
  const rail = screen.getByRole("navigation", { name: "主导航" });
  const item = (name: string) => within(rail).getByRole("link", { name });
  function expectCurrent(name: string) {
    expect(screen.getByRole("navigation", { name: "主导航" })).toBe(rail);
    expect(rail.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(item(name)).toHaveAttribute("aria-current", "page");
  }

  expectCurrent("首页");
  await user.click(item("交易库"));
  expect(router.push).toHaveBeenCalledTimes(1);
  const target = new URL(router.push.mock.calls[0][0], location.href);
  expect(target.pathname).toBe("/trades");
  expect(target.searchParams.get("returnTo")).toBe("/home");
  expect(JSON.parse(sessionStorage.getItem(FULL_CONTEXT_KEY)!).focus.label).toBe("交易库");

  // Apply each router destination without replacing the layout.
  history.replaceState(null, "", target);
  rerender(
    <AppShell>
      <TradeReviewWorkspace
        initialFrame={getDemoReplayFrame()}
        showDemo={false}
        formalSimulationEntry
        homeLibraryEntry={fullLibraryEntry(Object.fromEntries(target.searchParams))}
        storageClient={createLegacySqliteClient()}
        legacyStateExporter={async () => null}
        activeAliasLoader={async () => []}
      />
    </AppShell>,
  );
  await screen.findByRole("region", { name: "交易库" }, { timeout: 5000 });
  expectCurrent("交易库");
  // Only this history entry may restore the source, even after another bare /trades visit.
  expect(sessionStorage.getItem(FULL_CONTEXT_KEY)).toBeNull();
  expect(JSON.parse(history.state.tradeLibrarySource).focus.label).toBe("交易库");
  await user.click(item("首页"));
  await waitFor(() => expect(router.push).toHaveBeenNthCalledWith(2, "/home"));
  vi.stubGlobal("scrollY", 0);
  scrollTo.mockClear();
  history.replaceState(null, "", router.push.mock.calls[1][0]);
  rerender(<AppShell><FullHomepage /></AppShell>);
  await screen.findByRole("region", { name: "持仓明细，可横向滚动" });
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 180));
  expect(item("交易库")).toHaveFocus();
  expect(sessionStorage.getItem(FULL_CONTEXT_KEY)).toBeNull();
  expectCurrent("首页");
});

function liveWorkspace(sqliteStore: ReturnType<typeof setupHome>, target: URL) {
  const storageClient = createLegacySqliteClient();
  vi.spyOn(storageClient, "getBootstrap").mockImplementation(async () => sqliteStore.getBootstrap());
  vi.spyOn(storageClient, "getLibraryScope").mockImplementation(async (scope) => sqliteStore.getLibraryScope(scope));

  return (
    <AppShell>
      <TradeReviewWorkspace
        initialFrame={getDemoReplayFrame()}
        showDemo={false}
        formalSimulationEntry
        homeLibraryEntry={fullLibraryEntry(Object.fromEntries(target.searchParams))}
        storageClient={storageClient}
        legacyStateExporter={async () => null}
        activeAliasLoader={async () => []}
      />
    </AppShell>
  );
}

it("enters a published holding through the live library, opens review, and restores the home contract", { timeout: 20000 }, async () => {
  const sqliteStore = setupHome({ paged: true });
  const user = userEvent.setup();
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("scrollY", 180);
  const { rerender } = render(<AppShell><FullHomepage /></AppShell>);
  const home = within(await screen.findByRole("region", { name: "持仓明细，可横向滚动" }));

  await user.click(screen.getByRole("button", { name: "美股" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "美股" })).toHaveAttribute("aria-pressed", "true"));
  await user.click(screen.getByRole("button", { name: /实盘账户/ }));
  await user.click(screen.getByRole("option", { name: "A" }));
  await user.click(screen.getByRole("button", { name: /附加筛选/ }));
  await user.click(screen.getByRole("checkbox", { name: "仅看未平仓持仓" }));
  await user.click(screen.getByRole("checkbox", { name: "ETF" }));
  await user.click(screen.getByRole("button", { name: "应用筛选" }));
  await waitFor(() => expect(home.getByRole("button", { name: /查看.*ROOMA/ })).toBeVisible());
  const search = screen.getByRole("searchbox", { name: "搜索持仓" });
  await user.clear(search);
  await user.type(search, "ROOM");
  await waitFor(() => {
    const state = JSON.parse(new URL(location.href).searchParams.get("state")!);
    expect(state.holdings.query).toBe("ROOM");
  });
  expect(home.queryByRole("button", { name: /查看.*ROOMB/ })).toBeNull();

  const custom = screen.getByRole("button", { name: /^自定义日期/ });
  await user.click(custom);
  const dateDialog = screen.getByRole("dialog", { name: "自定义日期" });
  await user.clear(within(dateDialog).getAllByRole("textbox")[0]);
  await user.type(within(dateDialog).getAllByRole("textbox")[0], "2026-09-01");
  await user.clear(within(dateDialog).getAllByRole("textbox")[1]);
  await user.type(within(dateDialog).getAllByRole("textbox")[1], "2026-11-30");
  await user.click(within(dateDialog).getByRole("button", { name: "应用" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /自定义日期.*2026-09-01.*2026-11-30/ })).toBeVisible());

  const historyYear = screen.getByRole("button", { name: /^历史年份范围/ });
  await user.click(historyYear);
  const historyDialog = screen.getByRole("dialog", { name: /历史年份范围/ });
  const yearType = within(historyDialog).getByRole("combobox", { name: "年份范围类型" });
  await user.selectOptions(yearType, "single");
  await user.click(within(historyDialog).getByRole("button", { name: "应用年份范围" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "历史年份范围：2026" })).toBeVisible());

  await user.click(home.getByRole("button", { name: "按市值排序" }));
  await waitFor(() => expect(home.getByRole("button", { name: "按市值排序" }).closest("th")).toHaveAttribute("aria-sort", "descending"));
  expect(home.getAllByRole("button", { name: /查看.*详情/ })).toHaveLength(8);
  expect(home.queryByRole("button", { name: /查看.*ROOMA/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() => expect(home.getAllByRole("button", { name: /查看.*详情/ })).toHaveLength(1));
  expect(screen.getByRole("button", { name: "上一页" })).toHaveFocus();
  screen.getByRole("region", { name: "持仓明细，可横向滚动" }).scrollLeft = 69;
  const trigger = home.getByRole("button", { name: /查看.*ROOMA/ });
  expect(screen.getByRole("region", { name: "持仓明细，可横向滚动" })).toHaveTextContent("10.00 USD");
  expect(screen.getByRole("region", { name: "当前表现指标" })).toHaveTextContent("CNY");
  const objectId = trigger.getAttribute("data-home-object");
  expect(objectId).toBeTruthy();
  await user.click(trigger);
  const detail = await screen.findByRole("dialog", { name: /ROOMA.*持仓详情/ });
  expect(within(detail).getByRole("button", { name: "查看交易" })).toBeVisible();
  history.replaceState({ routerMarker: "original" }, "", location.href);
  await user.click(within(detail).getByRole("button", { name: "查看交易" }));
  const originalHome = { url: location.href, entry: history.state };

  expect(router.push).toHaveBeenCalledTimes(1);
  const target = new URL(router.push.mock.calls[0][0], location.href);
  expect(target.pathname).toBe("/trades");
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    market: "US", accounts: '["A"]', instrument: "US:ROOMA", returnTo: "/home",
    from: "2026-09-01", to: "2026-11-30",
  });
  history.replaceState(null, "", target);
  rerender(liveWorkspace(sqliteStore, target));
  const library = await screen.findByRole("region", { name: "交易库" }, { timeout: 5000 });
  expect(within(library).getByRole("combobox", { name: "按市场筛选" })).toHaveValue("US");
  expect(within(library).getByRole("combobox", { name: "共享账户" })).toHaveValue("A");
  expect(within(library).getByText("首页成交期间：2026-09-01 至 2026-11-30")).toBeVisible();
  expect(within(library).getByText(/首页范围：1 个标的/)).toBeVisible();
  await within(library).findByRole("button", { name: /2026-09-10.*ROOMA.*买入.*USD/ });
  const beginReview = within(library).getByRole("button", { name: /开始复盘/ });
  expect(beginReview).toBeVisible();

  await user.click(beginReview);
  await screen.findByRole("region", { name: "导入交易回忆复盘工作区" }, { timeout: 5000 });
  expect(screen.getByRole("heading", { name: "ROOMA ROOMA" })).toBeVisible();
  expect(screen.getByText("· 尚未保存")).toBeVisible();
  expect(screen.getByText("入场前判断 · 已留存 0 份快照 · 尚未保存")).toHaveAttribute("role", "status");
  expect(screen.getByRole("button", { name: "返回交易库" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "返回交易库" }));
  await screen.findByRole("region", { name: "交易库" }, { timeout: 5000 });
  const returnHome = screen.getByRole("link", { name: "返回我的交易室" });
  await user.click(returnHome);
  await waitFor(() => expect(router.push).toHaveBeenNthCalledWith(2, "/home"));

  vi.stubGlobal("scrollY", 0);
  scrollTo.mockClear();
  history.replaceState(null, "", router.push.mock.calls[1][0]);
  rerender(<AppShell><FullHomepage /></AppShell>);
  await screen.findByRole("region", { name: "持仓明细，可横向滚动" });
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 180));
  expect(screen.getByRole("button", { name: "美股" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "历史年份范围：2026" })).toBeVisible();
  expect(screen.getByRole("button", { name: /自定义日期.*2026-09-01.*2026-11-30/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "移除ETF筛选" })).toBeVisible();
  expect(screen.getByRole("button", { name: "移除仅看未平仓持仓筛选" })).toBeVisible();
  expect(screen.getByRole("searchbox", { name: "搜索持仓" })).toHaveValue("ROOM");
  expect(screen.getByRole("region", { name: "当前表现指标" })).toHaveTextContent("CNY");
  expect(screen.getByRole("region", { name: "持仓明细，可横向滚动" })).toHaveTextContent("10.00 USD");
  const restored = within(screen.getByRole("region", { name: "持仓明细，可横向滚动" }))
    .getByRole("button", { name: /查看.*ROOMA/ });
  const state = JSON.parse(new URL(location.href).searchParams.get("state")!);
  expect(state.holdings).toEqual({ query: "ROOM", sort: "marketValue", direction: "desc", page: 2 });
  expect(screen.getByRole("button", { name: "按市值排序" }).closest("th")).toHaveAttribute("aria-sort", "descending");
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  expect(state.historyRange).toEqual({fromYear: 2026, toYear: 2026});
  expect(state.selection).toMatchObject({market: "US", accountId: "A", assetTypes: ["etf"], globalOpenOnly: true});
  expect(restored).toHaveAttribute("data-home-object", objectId);
  expect(restored).toHaveFocus();
  expect(screen.getByRole("region", { name: "持仓明细，可横向滚动" }).scrollLeft).toBe(69);
  expect(sessionStorage.getItem(FULL_CONTEXT_KEY)).toBeNull();

  // A fresh mount must recover from the URL after the one-time return context is consumed.
  rerender(<></>);
  rerender(<AppShell><FullHomepage /></AppShell>);
  const reloaded = await screen.findByRole("button", { name: "查看ROOMA详情" });
  expect(reloaded).toHaveAttribute("data-home-object", objectId);
  expect(screen.getByRole("button", { name: "实盘账户 · A" })).toBeVisible();
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  expect(JSON.parse(new URL(location.href).searchParams.get("state")!)).toEqual(state);

  // Revisit the original history entry after the one-time return context is gone.
  rerender(<></>);
  scrollTo.mockClear();
  history.replaceState(originalHome.entry, "", originalHome.url);
  rerender(<AppShell><FullHomepage /></AppShell>);
  const revisited = await screen.findByRole("button", { name: "查看ROOMA详情" });
  await waitFor(() => expect(revisited).toHaveFocus());
  expect(scrollTo).toHaveBeenCalledWith(0, 180);
  expect(screen.getByRole("region", { name: "持仓明细，可横向滚动" }).scrollLeft).toBe(69);
  expect(history.state).toMatchObject({ routerMarker: "original" });
  expect(sessionStorage.getItem(FULL_CONTEXT_KEY)).toBeNull();
  await user.click(screen.getByRole("button", { name: "附加筛选" }));
  expect(screen.getByRole("checkbox", { name: "ETF" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "仅看未平仓持仓" })).toBeChecked();
  await user.click(screen.getByRole("button", { name: "附加筛选" }));

  const returnedHoldings = screen.getByRole("region", { name: "持仓明细，可横向滚动" });
  await user.click(screen.getByRole("button", { name: "按浮盈排序" }));
  await waitFor(() => expect(JSON.parse(new URL(location.href).searchParams.get("state")!).holdings)
    .toEqual({ query: "ROOM", sort: "unrealized", direction: "desc", page: 1 }));
  const unrealizedState = JSON.parse(new URL(location.href).searchParams.get("state")!);
  expect(unrealizedState).toEqual({ ...state, holdings: { ...state.holdings, sort: "unrealized", direction: "desc", page: 1 } });
  expect(screen.getByRole("button", { name: "按浮盈排序" }).closest("th")).toHaveAttribute("aria-sort", "descending");
  expect(within(returnedHoldings).getAllByRole("button", { name: /查看.*详情/ })).toHaveLength(8);
  expect(screen.getByRole("button", { name: "下一页" })).toBeEnabled();
  expect(returnedHoldings.scrollLeft).toBe(69);

  await user.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() => expect(JSON.parse(new URL(location.href).searchParams.get("state")!).holdings.page).toBe(2));
  await user.click(screen.getByRole("button", { name: "按浮盈排序" }));
  await waitFor(() => expect(JSON.parse(new URL(location.href).searchParams.get("state")!).holdings)
    .toEqual({ query: "ROOM", sort: "unrealized", direction: "asc", page: 1 }));
  const reversedUnrealizedState = JSON.parse(new URL(location.href).searchParams.get("state")!);
  expect(reversedUnrealizedState).toEqual({ ...state, holdings: { ...state.holdings, sort: "unrealized", direction: "asc", page: 1 } });
  expect(screen.getByRole("button", { name: "按浮盈排序" }).closest("th")).toHaveAttribute("aria-sort", "ascending");
  expect(screen.getByRole("button", { name: "下一页" })).toBeEnabled();
  expect(returnedHoldings.scrollLeft).toBe(69);
});

it("directly opens a holding review from the three-month USD calendar and restores home", async () => {
  const sqliteStore = setupHome();
  const user = userEvent.setup();
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("scrollY", 180);
  const { rerender } = render(<AppShell><FullHomepage /></AppShell>);
  const home = within(await screen.findByRole("region", { name: "持仓明细，可横向滚动" }));

  await user.click(screen.getByRole("button", { name: "近3个自然月" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "近3个自然月" })).toHaveAttribute("aria-pressed", "true"));
  await user.click(screen.getByRole("button", { name: "附加筛选" }));
  const filters = screen.getByRole("dialog", { name: "附加筛选" });
  await user.selectOptions(within(filters).getByRole("combobox", { name: "交易室币种筛选" }), "USD");
  await user.click(within(filters).getByRole("button", { name: "应用筛选" }));
  await screen.findByRole("button", { name: "移除原币 USD筛选" });

  await user.click(screen.getByRole("button", { name: "日历" }));
  const expectCalendar = async () => {
    const state: FullRequestV1 = JSON.parse(new URL(location.href).searchParams.get("state")!);
    expect(state.currentPeriod).toEqual({ preset: "last-3-months", from: "2026-10-01", to: "2026-12-20" });
    expect(state.selection).toMatchObject({ market: "all", accountId: "all", nativeCurrency: "USD" });
    expect(screen.getByRole("button", { name: "近3个自然月" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "日历" })).toHaveAttribute("aria-pressed", "true");
    const calendar = within(screen.getByRole("region", { name: "业绩趋势与盈亏日历" }));
    const months = await calendar.findAllByRole("button", { name: /^2026-\d{2}，/ });
    expect(months.map(month => month.getAttribute("aria-label")?.slice(0, 7))).toEqual(["2026-10", "2026-11", "2026-12"]);
  };
  await expectCalendar();

  // ROOMA opened in September, before the performance window.
  const review = home.getByRole("button", { name: /打开持仓回合复盘 ROOMA/ });
  const holdingId = review.getAttribute("data-home-review");
  expect(holdingId).toBeTruthy();
  const version = document.querySelector("[data-home-version]")?.getAttribute("data-home-version");
  expect(version).toBeTruthy();
  await user.click(review);

  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
  const target = new URL(router.push.mock.calls[0][0], location.href);
  expect(target.pathname).toBe("/trades");
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    market: "US", accounts: '["A"]', instrument: "US:ROOMA", rangeMode: "all", returnTo: "/home",
    holdingId, holdingVersion: version,
  });
  expect(target.searchParams.has("from")).toBe(false);
  expect(target.searchParams.has("to")).toBe(false);
  expect(target.searchParams.get("localCurrencies")).toBe('["USD"]');

  history.replaceState(null, "", target);
  rerender(liveWorkspace(sqliteStore, target));
  await screen.findByRole("region", { name: "导入交易回忆复盘工作区" }, { timeout: 5000 });
  const rounds = screen.getByRole("combobox", { name: "交易回合" });
  const episode = within(rounds).getByRole("option");
  expect(rounds).toHaveValue(episode.getAttribute("value"));
  expect(decodeURIComponent(episode.getAttribute("value")!)).toMatch(/A:US:ROOMA:live.*2026-09-10T14:30:00Z/);

  await user.click(screen.getByRole("button", { name: "返回我的交易室" }));
  await waitFor(() => expect(router.push).toHaveBeenNthCalledWith(2, "/home"));
  vi.stubGlobal("scrollY", 0);
  scrollTo.mockClear();
  history.replaceState(null, "", router.push.mock.calls[1][0]);
  rerender(<AppShell><FullHomepage /></AppShell>);
  const restored = await screen.findByRole("button", { name: /打开持仓回合复盘 ROOMA/ });
  await waitFor(() => expect(restored).toHaveFocus());
  expect(scrollTo).toHaveBeenCalledWith(0, 180);
  expect(restored).toHaveAttribute("data-home-review", holdingId);
  expect(screen.getByRole("button", { name: "移除原币 USD筛选" })).toBeVisible();
  await expectCalendar();
  expect(sessionStorage.getItem(FULL_CONTEXT_KEY)).toBeNull();
});

it("keeps repair reachable on failure and respects focus moved during a retry", async () => {
  setupHome();
  const user = userEvent.setup();
  render(<FullHomepage />);
  const repair = await screen.findByRole("button", { name: "一键修复" });
  const attempt = Promise.withResolvers<Response>();
  fixtureFetch.mockClear().mockReturnValueOnce(attempt.promise);
  repair.focus();
  await user.keyboard("{Enter}");
  expect(repair).toHaveAttribute("aria-disabled", "true");
  expect(repair).toHaveFocus();
  await user.keyboard("{Enter} ");
  expect(fixtureFetch).toHaveBeenCalledTimes(1);
  attempt.resolve(Response.json({ error: "行情稍后再试" }, { status: 503 }));
  const failure = /修复状态暂不可用，请稍后重试/;
  await screen.findByText(failure);
  expect(screen.queryByText(/行情稍后再试/)).not.toBeInTheDocument();
  expect(repair).toHaveFocus();
  expect(repair).not.toHaveAttribute("aria-disabled", "true");

  const retry = Promise.withResolvers<Response>();
  fixtureFetch.mockReturnValueOnce(retry.promise);
  await user.keyboard("{Enter}");
  await user.tab();
  const moved = document.activeElement;
  expect(moved).not.toBe(repair);
  expect(moved).not.toBe(document.body);
  expect(screen.queryByText(failure)).not.toBeInTheDocument();
  retry.resolve(Response.json({ error: "请检查数据源" }, { status: 503 }));
  await screen.findByText(failure);
  expect(screen.queryByText(/请检查数据源/)).not.toBeInTheDocument();
  expect(moved).toHaveFocus();
  expect(fixtureFetch).toHaveBeenCalledTimes(2);

  const months = screen.getByRole("button", { name: "近3个自然月" });
  await user.click(months);
  await waitFor(() => expect(months).toHaveAttribute("aria-pressed", "true"));
  expect(screen.queryByText(failure)).not.toBeInTheDocument();
});
