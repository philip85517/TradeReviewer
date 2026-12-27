import { initialHoldingBatch } from "./workspace/market-read";
import { useWorkspaceMarketSession } from "./workspace/use-workspace-market-session";
import { expectedTradingDates } from "../lib/market/calendar";
import type { MarketRequest } from "../lib/market/library-market-client";
import { buildLiveDirectory } from "../lib/trades/live-directory";
import { prepareLivePairIndex } from "../lib/trades/live-pair-index";
import { buildTradeEpisodes } from "../lib/trades/episodes";
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { LibraryScopeBootstrap, StorageBootstrap } from "../lib/storage/sqlite-contracts";
import type { TradeExecution } from "../lib/trades/types";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { UnexpectedDashboard } from "./test-support/unexpected-dashboard";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { sharedScopeV2StorageKey } from "../lib/reviews/shared-scope";
import { readLiveBrowse } from "./library/live-browse-url";
import { fullLibraryEntry } from "./home/full-library";
import * as libraryCache from "../lib/reviews/trade-library-entry-cache";
import { clearLibraryHistoryTransient } from "./library/library-history-transient";

// Keep the real selection, bootstrap and market hydration chain; inspect the
// exact candles delivered to the downstream chart consumer.
vi.mock("./recall/recall-workspace", () => ({
  RecallWorkspace: (props: RecallWorkspaceProps) => <>
    <output data-testid="recall-daily">{props.candlesByTimeframe?.["1D"]?.length ?? 0}</output>
    <output data-testid="recall-hour-status">{props.dataDetails?.[0]?.status}</output>
    <output data-testid="recall-market">{JSON.stringify(props.dataDetails)}</output>
  </>,
}));
const execution: TradeExecution = { id:"a-buy",source:{platform:"futu",row:2,tradeNature:"live"},accountId:"acct",accountLabel:"账户 A",instrument:{id:"US:A",symbol:"A",name:"Alpha",market:"US",currency:"USD"},side:"buy",executedAt:"2016-01-04T14:30:00.000Z",quantity:"1",price:"10",fee:"0" };
const bootstrap: StorageBootstrap={schemaVersion:1,migration:null,executions:[execution],importHistory:[],instruments:[],reviews:[],reviewStates:[],tagSuggestions:[],marketDataJobs:[],settings:{}};
const scoped: LibraryScopeBootstrap={scope:{accountId:"acct",instrumentId:"US:A"},revision:"scope",effectiveExecutions:[execution],evidenceEpisodes:buildTradeEpisodes([execution]),bootstrap,accountDirectory:[{id:"acct",label:"账户 A",natures:["live"]}],accountAliases:[],recallSummaries:[]};
afterEach(() => {
  cleanup();
  clearLibraryHistoryTransient();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it.each([false, true])("publishes a delayed recall summary without restarting market reads (round trip: %s)", async roundTrip => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  let resolveSummary!: (response: Response) => void;
  const deferredSummary = new Promise<Response>(resolve => { resolveSummary = resolve; });
  const fetcher = vi.fn((url: string) => url.includes("/recall/summaries") ? deferredSummary : Promise.resolve(Response.json({})));
  vi.stubGlobal("fetch", fetcher);
  const client = { ...createLegacySqliteClient(), getBootstrap: vi.fn(async () => bootstrap) };
  let aborts = 0;
  const read = vi.spyOn(client, "getMarketData").mockImplementation(async (input, signal) => {
    signal?.addEventListener("abort", () => aborts++);
    return { candles: [], intervalCoverage: [], ...(input.dailyOnly ? { dailyCandles: [], coverage: [] } : {}) };
  });
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} homeLibraryEntry={fullLibraryEntry({})} />);
  await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  const round = await screen.findByRole("button", { name: /打开.*第.*次交易/ });
  expect(round).toHaveTextContent("待复盘");
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes("/recall/summaries"))).toBe(true));
  if (roundTrip) {
    fireEvent.click(screen.getByRole("button", { name: "数据" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "数据" })).toHaveAttribute("aria-current", "page"));
    fireEvent.click(screen.getByRole("button", { name: "交易库" }));
    await screen.findByRole("button", { name: /打开.*第.*次交易/ });
  }
  const readsBefore = read.mock.calls.length;
  const abortsBefore = aborts;
  const episodeId = buildTradeEpisodes([execution])[0].id;
  await act(async () => resolveSummary(Response.json({ summaries: [{ episodeId, status: "completed", updatedAt: "2026-12-01T00:00:00Z", completedAt: "2026-12-01T00:00:00Z", text: "", snapshotCount: 0 }] })));
  await waitFor(() => expect(screen.getByRole("button", { name: /打开.*第.*次交易/ })).toHaveTextContent("已复盘"));
  expect(fetcher.mock.calls.filter(([url]) => url.includes("/recall/summaries"))).toHaveLength(1);
  expect(read.mock.calls.length).toBe(readsBefore);
  expect(aborts).toBe(abortsBefore);
});
it("keeps the historical-read fallback in settings when no verified index owner exists", async () => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  const client = { ...createLegacySqliteClient(), getBootstrap: vi.fn(async () => bootstrap) };
  const read = vi.spyOn(client, "getMarketData").mockImplementation(async input => ({
    candles: [], intervalCoverage: [],
    ...(input.dailyOnly ? { dailyCandles: [], coverage: [] } : {}),
  }));
  render(<TradeReviewWorkspace
    initialView="settings"
    initialFrame={{ cursorIndex: 0, cursor: "2026-11-20T14:30:00Z", candles15m: [], executions: [], canGoBack: false, canGoForward: false }}
    showDemo={false}
    storageClient={client}
    legacyStateExporter={async () => null}
    activeAliasLoader={async () => []}
    homeLibraryEntry={fullLibraryEntry({})}
  />);
  await waitFor(() => expect(screen.getByRole("button", { name: "设置" })).toHaveAttribute("aria-current", "page"));
  await waitFor(() => expect(client.getBootstrap).toHaveBeenCalled());
  await waitFor(() => expect(read.mock.calls.some(([input]) => input.dailyOnly)).toBe(true));

  fireEvent.click(screen.getByRole("button", { name: "交易库" }));
  await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button", { name: /打开.*第.*次交易/ }));
  await waitFor(() => expect(read.mock.calls.some(([input]) => input.dailyOnly)).toBe(true));
});
it("keeps a verified settings quote owner batch for status labels without daily hydration", async () => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  const previousUrl = location.href;
  window.history.replaceState(null, "", "/trades?view=settings");
  const indexedBootstrap = {
    ...bootstrap,
    livePairIndex: prepareLivePairIndex(bootstrap).index,
    liveIndexRevision: "live-index",
  } satisfies StorageBootstrap;
  const batchCalls: MarketRequest[][] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/storage/bootstrap") return Response.json(indexedBootstrap);
    if (url === "/api/storage/library-market") {
      const body = JSON.parse(String(init?.body)) as { items: MarketRequest[] };
      batchCalls.push(body.items);
      return Response.json({ items: body.items.map(item => ({
        ...item, dailyStatus: "stale", hasDaily: true, hasCoverage: true,
        latest: { instrumentId: item.id, tradingDate: "2026-11-30", open: "10", high: "11", low: "9", close: "10", volume: "1", currency: item.currency, provider: "yahoo", providerSymbol: item.id.slice(3), adjustmentMode: "raw", fetchedAt: "2026-11-30T22:00:00Z" },
        holding: { instrumentId: item.id, tradingDate: "2026-11-30", open: "10", high: "11", low: "9", close: "10", volume: "1", currency: item.currency, provider: "yahoo", providerSymbol: item.id.slice(3), adjustmentMode: "raw", fetchedAt: "2026-11-30T22:00:00Z" },
      })) });
    }
    if (url.startsWith("/api/storage/market-data?")) return Response.json({ candles: [], intervalCoverage: [], dailyCandles: [], coverage: [] });
    if (url.startsWith("/api/storage/instruments/metadata?")) return Response.json({ instruments: [] });
    if (url.includes("/api/storage/recall/summaries")) return Response.json({ summaries: [] });
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    render(<TradeReviewWorkspace
      initialView="settings"
      formalSimulationEntry
      initialFrame={{ cursorIndex: 0, cursor: "2026-11-20T14:30:00Z", candles15m: [], executions: [], canGoBack: false, canGoForward: false }}
      showDemo={false}
      legacyStateExporter={async () => null}
      activeAliasLoader={async () => []}
      homeLibraryEntry={fullLibraryEntry({})}
    />);
    await waitFor(() => expect(screen.getByRole("button", { name: "设置" })).toHaveAttribute("aria-current", "page"));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === "/api/storage/bootstrap")).toBe(true));
    await waitFor(() => expect(batchCalls.length).toBeGreaterThan(0));
    expect(fetcher.mock.calls.filter(([url]) => url.startsWith("/api/storage/market-data?")).length).toBe(0);

  } finally {
    cleanup();
    window.history.replaceState(null, "", previousUrl);
  }
});
it("publishes daily and intraday market values under one scoped publication", async () => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear(); vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  const client = { ...createLegacySqliteClient(), getLibraryScope: vi.fn(async () => scoped) };
  type MarketResponse = Awaited<ReturnType<typeof client.getMarketData>>;
  let releaseDaily!: (value: MarketResponse) => void;
  let releaseHourly!: (value: MarketResponse) => void;
  const daily = new Promise<MarketResponse>(resolve => { releaseDaily = resolve; });
  const hourly = new Promise<MarketResponse>(resolve => { releaseHourly = resolve; });
  let aborts = 0;
  const read = vi.spyOn(client, "getMarketData").mockImplementation(async (input, signal) => {
    signal?.addEventListener("abort", () => aborts++);
    return input.dailyOnly ? daily : hourly;
  });
  const cache = vi.spyOn(libraryCache, "buildCachedTradeLibraryEntries");
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(() => expect(read.mock.calls.filter(([input]) => input.dailyOnly)).toHaveLength(1));
  await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
  const row = () => document.querySelector(".library-stock-row")!;
  expect(row().querySelector(".library-stock-pnl")).toHaveTextContent("USD浮盈亏 不可用");
  expect(row().querySelector(".library-stock-status")).toHaveTextContent("日线：行情源待连接；1H：行情源待连接");
  const relevantCalls = () => cache.mock.calls.filter(args => args[1][0]?.instrument.id === "US:A");
  await waitFor(() => expect(relevantCalls().at(-1)?.[6]).toBeDefined());
  const initial = relevantCalls().at(-1)!;
  const publication = initial[6]!;
  const raw = publication.summaries[0];
  expect(initial[1][0].executions).toBe(raw.executions);
  expect(Object.isFrozen(raw)).toBe(true);
  expect(Object.isFrozen(raw.executions)).toBe(true);
  const beforeDailyReads = read.mock.calls.length, beforeDailyAborts = aborts;
  const beforeDailyCalls = cache.mock.calls.length;
  await act(async () => releaseDaily({ candles: [], intervalCoverage: [], dailyCandles: [{instrumentId:"US:A",tradingDate:"2016-01-05",open:"12",high:"12",low:"12",close:"12",volume:"1",currency:"USD",provider:"yahoo",providerSymbol:"A",adjustmentMode:"raw",fetchedAt:"2026-11-20T00:00:00Z"}], coverage: [{startDate:"2014-11-30",endDate:"2026-11-30",status:"source-unavailable",missingTradingDates:[]}] }));
  await waitFor(() => expect(row().querySelector(".library-stock-pnl")).toHaveTextContent("USD浮盈亏 +US$2.00"));
  expect(row().querySelector(".library-stock-pnl")).toHaveTextContent("2016-01-05 收盘参考");
  expect(row()).toHaveTextContent("现价待更新");
  expect(row()).toHaveTextContent("未扣费");
  expect(row().querySelector(".library-stock-status")).toHaveTextContent("日线：行情源暂不可用；1H：行情源待连接");
  expect(read.mock.calls.length).toBe(beforeDailyReads);
  expect(aborts).toBe(beforeDailyAborts);
  const dailyCalls = cache.mock.calls.slice(beforeDailyCalls).filter(args => args[1][0]?.instrument.id === "US:A");
  expect(dailyCalls.length).toBeGreaterThan(0);
  const dailyCall = dailyCalls.at(-1)!;
  expect(dailyCall[2]["US:A"]?.[0]?.close).toBe("12");
  expect(dailyCall[6]).toBe(publication);
  expect(dailyCall[6]!.summaries[0]).toBe(raw);
  expect(dailyCall[1][0].executions).toBe(raw.executions);
  fireEvent.click(row());
  const held = await screen.findByRole("button", { name: /打开.*第.*次交易/ });
  expect(held).toHaveTextContent("Yahoo Finance");
  expect(held).toHaveTextContent("2016-01-05");
  fireEvent.click(held);
  await waitFor(() => expect(read.mock.calls.filter(([input]) => input.interval === "1h")).toHaveLength(1));
  const beforeHourlyReads = read.mock.calls.length, beforeHourlyAborts = aborts;
  await act(async () => releaseHourly({ candles: [], intervalCoverage: [{interval:"1h",requestedStart:"2010-01-01T00:00:00.000Z",requestedEnd:"2030-01-01T00:00:00.000Z",status:"complete"}] }));
  await waitFor(() => expect(screen.getByTestId("recall-hour-status")).toHaveTextContent("complete"));
  expect(read.mock.calls.length).toBe(beforeHourlyReads);
  expect(aborts).toBe(beforeHourlyAborts);
  const latestCall = relevantCalls().at(-1)!;
  expect(latestCall[2]["US:A"]?.[0]?.close).toBe("12");
  expect(latestCall[6]).toBe(publication);
  expect(latestCall[6]!.summaries[0]).toBe(raw);
  expect(latestCall[1][0].executions).toBe(raw.executions);
  fireEvent.click(screen.getByRole("button", { name: "交易库" }));
  await waitFor(() => expect(row().querySelector(".library-stock-status")).toHaveTextContent("日线：行情源暂不可用；1H：本地行情完整"));
  expect(row().querySelector(".library-stock-pnl")).toHaveTextContent("USD浮盈亏 +US$2.00");
  expect(read.mock.calls.length).toBe(beforeHourlyReads);
  expect(aborts).toBe(beforeHourlyAborts);
});

it("keeps a successfully hydrated target daily cache through scoped-to-full review navigation",async()=>{
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  let resolve!: (value:StorageBootstrap)=>void;
  const full=new Promise<StorageBootstrap>(yes=>{resolve=yes;});
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scoped),getBootstrap:vi.fn(()=>full)};
  const getMarketData=vi.spyOn(client,"getMarketData").mockImplementation(async input=>({candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[{instrumentId:input.instrumentId,tradingDate:"2016-01-04",open:"10",high:"11",low:"9",close:"10",volume:"100",currency:"USD",provider:"yahoo" as const,providerSymbol:"A",adjustmentMode:"raw" as const,fetchedAt:"2026-11-20T00:00:00Z"}],coverage:[]}:{} )}));
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(()=>expect(getMarketData.mock.calls.some(([input])=>input.dailyOnly)).toBe(true));
  // Flush the already-resolved daily read into the scoped library before navigation.
  await act(async()=>{await new Promise(yes=>setTimeout(yes,20));});
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button",{name:/打开.*第.*次交易/}));
  await waitFor(()=>expect(screen.getByTestId("recall-daily")).toHaveTextContent("1"));
  expect(client.getBootstrap).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"数据"}));
  await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
  await act(async()=>resolve(bootstrap));
  await waitFor(()=>expect(screen.getByRole("button",{name:"数据"})).toHaveAttribute("aria-current","page"));
  fireEvent.click(screen.getByRole("button",{name:"交易库"}));
  fireEvent.click(await screen.findByRole("button",{name:/打开.*第.*次交易/}));
  await waitFor(()=>expect(screen.getByTestId("recall-daily")).toHaveTextContent("1"));
  // The 1D request keeps its long historical window; intraday requests start seven calendar days before entry.
  expect(getMarketData.mock.calls.map(([input])=>input)).toEqual([
    {instrumentId:"US:A",interval:"1D",dailyOnly:true,start:"2014-11-30T00:00:00.000Z",end:"2026-11-30T23:59:59.999Z"},
    {instrumentId:"US:A",interval:"1h",start:"2015-12-28T14:30:00.000Z",end:"2026-11-30T23:59:59.999Z"},
    {instrumentId:"US:A",interval:"15m",start:"2015-12-28T14:30:00.000Z",end:"2026-11-30T23:59:59.999Z"},
  ]);
  expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(1);
});

it("reloads expanded target history and initializes added securities through normal market reads",async()=>{
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  let resolve!: (value:StorageBootstrap)=>void;
  const full=new Promise<StorageBootstrap>(yes=>{resolve=yes;});
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scoped),getBootstrap:vi.fn(()=>full)};
  let releaseExpanded!: ()=>void; let dailyA=0;
  const expandedRead=new Promise<void>(yes=>{releaseExpanded=yes;});
  const getMarketData=vi.spyOn(client,"getMarketData").mockImplementation(async input=>{ if(input.dailyOnly && input.instrumentId==="US:A" && ++dailyA===2) await expandedRead; return ({candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[{instrumentId:input.instrumentId,tradingDate:"2016-01-04",open:"10",high:"11",low:"9",close:"10",volume:"100",currency:"USD",provider:"yahoo" as const,providerSymbol:"A",adjustmentMode:"raw" as const,fetchedAt:"2026-11-20T00:00:00Z"}],coverage:[]}:{} )});});
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(()=>expect(getMarketData.mock.calls.some(([input])=>input.dailyOnly)).toBe(true));
  // Flush the already-resolved daily read into the scoped library before navigation.
  await act(async()=>{await new Promise(yes=>setTimeout(yes,20));});
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button",{name:/打开.*第.*次交易/}));
  await waitFor(()=>expect(screen.getByTestId("recall-daily")).toHaveTextContent("1"));
  expect(client.getBootstrap).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"数据"}));
  await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
  const expanded = { ...bootstrap, executions: [execution,
    { ...execution, id:"a-older", accountId:"other-account", executedAt:"2015-01-05T14:30:00Z" },
    { ...execution, id:"b-buy", instrument:{...execution.instrument,id:"US:B",symbol:"B",name:"Beta"} },
  ] };
  await act(async()=>resolve(expanded));
  await waitFor(()=>expect(dailyA).toBe(2));
  await act(async()=>releaseExpanded());
  await waitFor(()=>expect(screen.getByRole("button",{name:"数据"})).toHaveAttribute("aria-current","page"));
  fireEvent.click(screen.getByRole("button",{name:"交易库"}));
  fireEvent.click(await screen.findByRole("button",{name:/打开.*第.*次交易/}));
  await waitFor(()=>expect(screen.getByTestId("recall-daily")).toHaveTextContent("1"));
  expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly && input.instrumentId==="US:A")).toHaveLength(2);
  expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly && input.instrumentId==="US:B")).toHaveLength(1);
});

it("reads replacement closed facts under the same instrument after a scoped open read",async()=>{
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  let resolve!: (value:StorageBootstrap)=>void;
  const full=new Promise<StorageBootstrap>(yes=>{resolve=yes;});
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scoped),getBootstrap:vi.fn(()=>full)};
  let aborts=0;
  const getMarketData=vi.spyOn(client,"getMarketData").mockImplementation(async (input,signal)=>{signal?.addEventListener("abort",()=>aborts++);return {candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[],coverage:[]}:{})};});
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(()=>expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(1));
  fireEvent.click(screen.getByRole("button",{name:"数据"}));
  await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
  const sell: TradeExecution={...execution,id:"a-sell",side:"sell",executedAt:"2016-02-01T15:00:00.000Z"};
  await act(async()=>resolve({...bootstrap,executions:[execution,sell]}));
  await waitFor(()=>expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(2));
  expect(getMarketData.mock.calls.filter(([input])=>input.dailyOnly).map(([input])=>input.end)).toEqual(["2026-11-30T23:59:59.999Z","2016-10-17T23:59:59.999Z"]);
  expect(aborts).toBe(0);
});


it("uses raw grouping for hourly status even when scoped authority differs",async()=>{
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear(); vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  const scopedDifferent={...scoped,evidenceEpisodes:scoped.evidenceEpisodes.map(e=>({...e,startedAt:"2024-01-04T14:30:00.000Z"}))};
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scopedDifferent)};
  const getMarketData=vi.spyOn(client,"getMarketData").mockImplementation(async input=>({candles:[],intervalCoverage:input.dailyOnly?[]:[{interval:"1h" as const,requestedStart:"2023-12-25T00:00:00.000Z",requestedEnd:"2026-11-30T23:59:59.999Z",status:"complete" as const}],...(input.dailyOnly?{dailyCandles:[],coverage:[]}:{})}));
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(()=>expect(getMarketData.mock.calls.some(([input])=>input.dailyOnly)).toBe(true));
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button",{name:/打开.*第.*次交易/}));
  await waitFor(()=>expect(screen.getByTestId("recall-hour-status")).toHaveTextContent("stale"));
  expect(getMarketData.mock.calls.map(([input])=>input.interval)).toEqual(["1D","1h"]);
});

it("recomputes open daily range at the market close on independent reads",async()=>{
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scoped)};
  const read=vi.spyOn(client,"getMarketData").mockImplementation(async input=>({candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[],coverage:[]}:{})}));
  const mount=()=>render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  vi.setSystemTime(new Date("2026-12-01T20:59:00Z"));
  const first=mount();
  await waitFor(()=>expect(read.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(1));
  first.unmount();
  vi.setSystemTime(new Date("2026-12-01T21:01:00Z"));
  mount();
  await waitFor(()=>expect(read.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(2));
  expect(read.mock.calls.filter(([input])=>input.dailyOnly).map(([input])=>input.end)).toEqual(["2026-11-30T23:59:59.999Z","2026-12-01T23:59:59.999Z"]);
});

it("requests the earlier opening-month evidence through the mounted daily path",async()=>{
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  const opening={accountId:"acct",market:"US",symbol:"A",date:"2015-01",phase:"opening" as const,quantity:"0",source:[{page:1,row:1}]};
  const withEvidence={...execution,source:{...execution.source,openingPosition:opening}};
  const data={...bootstrap,executions:[withEvidence]};
  const scope={...scoped,effectiveExecutions:[withEvidence],evidenceEpisodes:buildTradeEpisodes([withEvidence]),bootstrap:data};
  const client={...createLegacySqliteClient(),getLibraryScope:vi.fn(async()=>scope)};
  const read=vi.spyOn(client,"getMarketData").mockImplementation(async input=>({candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[],coverage:[]}:{})}));
  render(<TradeReviewWorkspace initialFrame={{cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false}} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} homeLibraryEntry={{market:"all",accounts:["acct"],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}}/>);
  await waitFor(()=>expect(read.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(1));
  expect(read.mock.calls[0][0]).toMatchObject({start:"2013-11-27T00:00:00.000Z",end:"2026-11-30T23:59:59.999Z"});
});

it("uses mutable compatibility facts after a refreshed inventory read",async()=>{
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({})));
  const buy={...execution,quantity:"2"};
  const sell:TradeExecution={...execution,id:"sell",side:"sell",executedAt:"2016-02-01T15:00:00.000Z"};
  const getData=vi.fn(async (input:{dailyOnly?:boolean;end?:string})=>({candles:[],intervalCoverage:[],...(input.dailyOnly?{dailyCandles:[],coverage:[]}:{})}));
  const records:TradeExecution[]=[buy,sell];
  const client={...createLegacySqliteClient(),getBootstrap:vi.fn(async()=>({...bootstrap,executions:records})),getMarketData:getData};
  const exporter=async()=>null;
  const frame={cursorIndex:0,cursor:"2026-11-20T14:30:00Z",candles15m:[],executions:[],canGoBack:false,canGoForward:false};
  const view=render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={frame} showDemo storageClient={client} legacyStateExporter={exporter}/>);
  await waitFor(()=>expect(getData.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(1));
  view.unmount();
  buy.quantity="1";
  render(<TradeReviewWorkspace Dashboard={UnexpectedDashboard} initialFrame={frame} showDemo storageClient={client} legacyStateExporter={exporter}/>);
  await waitFor(()=>expect(getData.mock.calls.filter(([input])=>input.dailyOnly)).toHaveLength(2));
  expect(getData.mock.calls.filter(([input])=>input.dailyOnly).map(([input])=>input.end)).toEqual(["2026-11-30T23:59:59.999Z","2016-10-17T23:59:59.999Z"]);
});

const savedComplete = (symbol: string): StorageBootstrap["marketDataJobs"][number] => ({
  instrumentId: "US:" + symbol, symbol, market: "US", requestedAt: "2026-11-20T22:00:00Z",
  status: "complete", intervals: [
    { interval: "1D", status: symbol === "C" ? "ready" : "complete", coverageEnd: "2026-11-20" },
    { interval: "1h", status: "complete" },
  ],
});
const savedFailure = (symbol: string): StorageBootstrap["marketDataJobs"][number] => ({
  ...savedComplete(symbol), status: "source-unavailable", intervals: [
    { interval: "1D", status: "source-unavailable" },
    { interval: "1h", status: "source-forbidden" },
  ],
});
const marketFrame = { cursorIndex: 0, cursor: "2026-11-20T14:30:00Z", candles15m: [], executions: [], canGoBack: false, canGoForward: false };
const mark = (instrumentId: string, tradingDate: string) => ({
  instrumentId, tradingDate, open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD",
  provider: "yahoo" as const, providerSymbol: instrumentId.slice(3), adjustmentMode: "raw" as const, fetchedAt: "2026-11-30T22:00:00Z",
});

it.each(["?mode=stocks&market=US", "?mode=stocks&currency=HKD", "?mode=queue", "?mode=stocks#detail", "?mode=stocks&mode=stocks", ""])(
  "keeps explicit filters, fragments and bare-route saved accounts off the default directory: %s", async suffix => {
    const previousUrl = location.href, previousState = window.history.state;
    window.history.replaceState(null, "", "/trades" + suffix);
    localStorage.clear();
    if (!suffix) localStorage.setItem(sharedScopeV2StorageKey(), JSON.stringify({ accountIds: ["acct"], reportCurrency: "HKD" }));
    const params = Object.fromEntries(new URLSearchParams(location.search));
    const reads: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.startsWith("/api/storage/")) reads.push(url);
      return Response.json(url === "/api/storage/bootstrap" ? bootstrap : {});
    });
    try {
      render(<TradeReviewWorkspace initialFrame={marketFrame} showDemo={false} formalSimulationEntry
        homeLibraryEntry={{ ...fullLibraryEntry(params), ...readLiveBrowse(params), notice: "" }}
        legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
      await waitFor(() => expect(reads[0]).toBe("/api/storage/bootstrap"));
    } finally {
      cleanup();
      window.history.replaceState(previousState, "", previousUrl);
      localStorage.clear();
    }
  },
);

it("rechecks a deferred holding quote on commit across the US close", () => {
  const at = new Date("2026-12-01T20:59:59Z");
  const liveDirectory = buildLiveDirectory(prepareLivePairIndex(bootstrap).prepared);
  const candle = mark("US:A", "2026-11-30");
  const page = {
    ...bootstrap, liveDirectory, liveDirectoryRevision: "directory", liveIndexRevision: "index", recallSummaries: [],
    initialHoldingQuotes: [{
      id: "US:A", market: "US", currency: "USD", startDate: "2014-11-30", endDate: "2026-11-30",
      dailyStatus: "complete" as const, hasCoverage: true, hasDaily: true, latest: candle, holding: candle,
    }],
  };
  const values = initialHoldingBatch(page, at);
  expect(values?.get("US:A")?.holding).toEqual(candle);
  if (!values) throw new Error("Missing pre-close quote");
  const client = createLegacySqliteClient();
  const { result } = renderHook(() => useWorkspaceMarketSession(client));
  const publish = (now: Date, signal: AbortSignal) => {
    vi.setSystemTime(now);
    act(() => {
      result.current.setDirectoryPage(page);
      result.current.bootstrapMarket.setQuoteBatch({
        owner: page, day: "2026-12-01", values, retryIds: [], initial: { at, signal },
      });
    });
  };
  const controller = new AbortController();
  publish(at, controller.signal);
  expect(result.current.bootstrapQuotes.acceptedInitial.current?.values).toBe(values);
  controller.abort();
  publish(at, controller.signal);
  expect(result.current.quoteBatch).toBeUndefined();
  publish(new Date("2026-12-01T21:00:01Z"), new AbortController().signal);
  expect(result.current.quoteBatch).toBeUndefined();
  expect(result.current.bootstrapQuotes.acceptedInitial.current).toBeUndefined();
});

it.each(["/trades", "/trades?mode=stocks"])("checks each directory quote and recovers a failed full read on reload at %s", async href => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  const symbols = ["A", "B", "C", "D", "E", "F"];
  const executions = symbols.map(symbol => ({
    ...execution, source: { ...execution.source, tradeNature: "live" as const }, id: "buy-" + symbol, executedAt: "2026-11-20T14:30:00Z",
    instrument: { ...execution.instrument, id: "US:" + symbol, symbol, name: "Stock " + symbol },
  }));
  const liveDirectory = buildLiveDirectory(prepareLivePairIndex({ executions, importHistory: [] }).prepared);
  const page = { ...bootstrap, liveDirectory, liveDirectoryRevision: "directory", liveIndexRevision: "index",
    marketDataJobs: symbols.map(symbol => ["E", "F"].includes(symbol) ? savedFailure(symbol) : savedComplete(symbol)), recallSummaries: [] };
  const historyReads: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/storage/live-directory") return Response.json(page);
    if (url === "/api/storage/library-market") {
      const { items } = JSON.parse(String(init?.body)) as { items: MarketRequest[] };
      await pending;
      return Response.json({ items: items.map(item => {
        if (item.id === "US:D") return null;
        if (item.id === "US:E") return { ...item, dailyStatus: "partial", hasCoverage: true, hasDaily: false, latest: null, holding: null };
        const candle = mark(item.id, item.id === "US:A" ? "2026-11-20" : "2026-11-30");
        if (item.id === "US:F") return { ...item, dailyStatus: "partial", hasCoverage: true, hasDaily: true, latest: candle, holding: candle };
        const dailyStatus = item.id === "US:A" ? "stale" : item.id === "US:B" ? "complete" : "not-requested";
        return { ...item, dailyStatus, hasCoverage: item.id !== "US:C", hasDaily: true, latest: candle, holding: candle };
      }) });
    }
    if (url.startsWith("/api/storage/market-data?")) {
      const params = new URL(url, location.href).searchParams;
      const id = params.get("instrumentId")!;
      historyReads.push(id);
      if (historyReads.length === 1) return Response.json({}, { status: 500 });
      const startDate = params.get("start")!.slice(0, 10), endDate = params.get("end")!.slice(0, 10);
      return Response.json({ candles: [], intervalCoverage: [],
        dailyCandles: expectedTradingDates("US", startDate, endDate).map(day => mark(id, day)),
        coverage: [{ startDate, endDate, status: "complete", missingTradingDates: [] }] });
    }
    return Response.json({});
  });
  const stocks = href === "/trades?mode=stocks";
  const entry = fullLibraryEntry({});
  if (stocks) localStorage.setItem(sharedScopeV2StorageKey(), JSON.stringify({ accountIds: ["other"], reportCurrency: "HKD" }));
  const mount = () => render(<TradeReviewWorkspace initialFrame={marketFrame} showDemo={false} formalSimulationEntry={stocks}
    homeLibraryEntry={stocks ? { ...entry, ...readLiveBrowse({ mode: "stocks" }), notice: "" } : entry} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
  const row = (symbol: string) => document.querySelector('[data-library-focus="stock:US:' + symbol + '"]');
  const label = (symbol: string) => row(symbol)?.querySelector(".library-stock-status");
  const previousUrl = location.href, previousState = window.history.state;
  window.history.replaceState(null, "", href);
  try {
    const first = mount();
    await waitFor(() => expect(label("A")).toHaveTextContent("日线：正在核对行情；1H：上次同步完整"));
    expect(historyReads).toEqual([]);
    await act(async () => release());
    await waitFor(() => expect(label("D")).toHaveTextContent("日线：本地存储失败"));
    expect(label("A")).toHaveTextContent("日线：行情可更新；1H：上次同步完整");
    expect(label("B")).toHaveTextContent("日线：本地行情完整；1H：上次同步完整");
    expect(label("C")).toHaveTextContent("日线：覆盖未确认；1H：上次同步完整");
    expect(label("E")).toHaveTextContent("日线：行情源暂不可用；1H：行情源拒绝访问");
    expect(label("F")).toHaveTextContent("日线：行情部分可用；1H：行情源拒绝访问");
    expect(row("C")?.querySelector(".library-stock-pnl")).toHaveTextContent("2026-11-30");
    expect(historyReads).toEqual(["US:D"]);
    first.unmount();
    mount();
    await waitFor(() => expect(label("D")).toHaveTextContent("日线：本地行情完整；1H：上次同步完整"));
    expect(historyReads).toEqual(["US:D", "US:D"]);
  } finally {
    window.history.replaceState(previousState, "", previousUrl);
    localStorage.clear();
  }
});

it("keeps each saved failure after reading gap-only daily and hourly coverage and returning to the list", async () => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  const data = { ...bootstrap, marketDataJobs: [savedFailure("A")] };
  const client = { ...createLegacySqliteClient(), getLibraryScope: async () => ({ ...scoped, bootstrap: data }) };
  const fetchedAt = "2026-11-30T22:00:00Z";
  vi.spyOn(client, "getMarketData").mockImplementation(async input => ({
    candles: [],
    intervalCoverage: input.dailyOnly ? [] : [{
      interval: "1h" as const, requestedStart: input.start!, requestedEnd: input.end!, status: "partial" as const, fetchedAt,
    }],
    ...(input.dailyOnly ? { dailyCandles: [], coverage: [{
      startDate: "2026-11-30", endDate: "2026-11-30", status: "partial" as const, missingTradingDates: ["2026-11-30"],
    }] } : {}),
  }));
  render(<TradeReviewWorkspace initialFrame={marketFrame} showDemo={false} storageClient={client} legacyStateExporter={async () => null}
    homeLibraryEntry={{ market: "all", accounts: ["acct"], from: null, to: null, instrumentId: "US:A", returnTo: "/home", notice: "" }} />);
  await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button", { name: /打开.*第.*次交易/ }));
  const details = await screen.findByTestId("recall-market");
  // The hourly job is visible before its deferred coverage has arrived.
  await waitFor(() => expect(details).toHaveTextContent(fetchedAt));
  const [hourly, daily] = JSON.parse(details.textContent!);
  expect(hourly.status).toBe("source-forbidden");
  expect(daily.status).toBe("source-unavailable");
  expect(daily.coverageStart).toBeUndefined();
  expect(daily.coverageEnd).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "交易库" }));
  await waitFor(() => expect(document.querySelector(".library-stock-status")).toHaveTextContent("日线：行情源暂不可用；1H：行情源拒绝访问"));
});

it.each(["empty", "15m"])("keeps unverified daily prices and qualifies saved hourly success after a %s fallback", async fallback => {
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  const data = { ...bootstrap, marketDataJobs: [savedComplete("A")] };
  const client = { ...createLegacySqliteClient(), getLibraryScope: async () => ({ ...scoped, bootstrap: data }) };
  const read = vi.spyOn(client, "getMarketData").mockImplementation(async input => ({
    candles: [],
    intervalCoverage: input.interval === "15m" && fallback === "15m" ? [{
      interval: "15m" as const, requestedStart: "2010-01-01T00:00:00.000Z", requestedEnd: "2030-01-01T00:00:00.000Z", status: "complete" as const,
    }] : [],
    ...(input.dailyOnly ? { dailyCandles: [mark(input.instrumentId, "2026-11-30")], coverage: [] } : {}),
  }));
  render(<TradeReviewWorkspace initialFrame={marketFrame} showDemo={false} storageClient={client} legacyStateExporter={async () => null}
    homeLibraryEntry={{ market: "all", accounts: ["acct"], from: null, to: null, instrumentId: "US:A", returnTo: "/home", notice: "" }} />);
  const status = () => document.querySelector(".library-stock-status");
  await waitFor(() => expect(status()).toHaveTextContent("日线：覆盖未确认；1H：上次同步完整"));
  expect(document.querySelector(".library-stock-pnl")).toHaveTextContent("USD浮盈亏 +US$2.00");
  fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
  fireEvent.click(await screen.findByRole("button", { name: /打开.*第.*次交易/ }));
  // The saved job can already say complete before the fallback finishes.
  await waitFor(() => expect(read.mock.calls.map(([input]) => input.interval)).toEqual(["1D", "1h", "15m"]));
  expect(await screen.findByTestId("recall-hour-status")).toHaveTextContent("complete");
  fireEvent.click(screen.getByRole("button", { name: "交易库" }));
  await waitFor(() => expect(status()).toHaveTextContent("日线：覆盖未确认；1H：覆盖未确认"));
  expect(document.querySelector(".library-stock-pnl")).toHaveTextContent("USD浮盈亏 +US$2.00");
});
