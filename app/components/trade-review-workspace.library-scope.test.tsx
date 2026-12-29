import { buildTradeEpisodes } from "../lib/trades/episodes";
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import type { LibraryScopeBootstrap, StorageBootstrap } from "../lib/storage/sqlite-contracts";
import type { TradeExecution } from "../lib/trades/types";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { fullLibraryEntry } from "./home/full-library";
const frame = { cursorIndex: 0, cursor: "2026-11-20T14:30:00.000Z", candles15m: [], executions: [], canGoBack: false, canGoForward: false };
const execution: TradeExecution = { id: "a-buy", source: { platform: "futu", tradeNature: "live", row: 2 }, accountId: "acct", accountLabel: "账户 A", instrument: { id: "US:A", symbol: "A", name: "Alpha", market: "US", currency: "USD" }, side: "buy", executedAt: "2016-01-02T14:30:00.000Z", quantity: "1", price: "10", fee: "0" };
const bootstrap: StorageBootstrap = { schemaVersion: 1, migration: null, executions: [execution], importHistory: [], instruments: [], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [], settings: {} };
const scoped: LibraryScopeBootstrap = { scope: { accountId: "acct", instrumentId: "US:A" }, revision: "scope", effectiveExecutions: [execution], evidenceEpisodes: buildTradeEpisodes([execution]), bootstrap, accountDirectory: [{id:"acct",label:"账户 A",natures:["live"]}], accountAliases: [], recallSummaries: [] };
function deferred<T>() { let resolve!: (value:T)=>void; let reject!: (error:Error)=>void; const promise = new Promise<T>((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; }
function setup(scopeRead = vi.fn(async()=>scoped), from: string | null = null) {
  const full = deferred<StorageBootstrap>();
  const client = {...createLegacySqliteClient(), getLibraryScope: scopeRead, getBootstrap: vi.fn(()=>full.promise)};
  const alias = vi.fn(async()=>[]);
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={alias} homeLibraryEntry={{market:"all",accounts:["acct"],from,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}} />);
  return {client,full,alias};
}
beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/strategy/attribution" && (init?.method ?? "GET") === "GET" && init?.cache === "no-store") {
      return Response.json({ version: 1, generatedAt: "2026-12-22T00:00:00Z", episodes: [], groups: [], exclusions: [] });
    }
    return Response.json({});
  }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("real workspace scoped library lifecycle",()=>{
  it("keeps each typed stock-search character while scoped full read is pending", async () => {
    const { client, full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    const input = screen.getByRole("searchbox", { name: "搜索股票" });
    await user.type(input, "Alpha");
    expect(client.getBootstrap).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("Alpha");
    expect(screen.getByText("搜索中 · 列表待更新")).toBeVisible();
    expect(screen.getByRole("button", { name: "清除交易库搜索" })).toBeVisible();
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("Alpha"));
    expect(screen.queryByText("搜索中 · 列表待更新")).not.toBeInTheDocument();
  });

  it("renders real security rows without full/bootstrap/alias reads and retains search draft during upgrade",async()=>{
    const {client,full,alias}=setup();
    await waitFor(()=>expect(document.querySelector(".library-stock-row")?.textContent).toContain("Alpha"));
    expect(client.getBootstrap).not.toHaveBeenCalled();expect(alias).not.toHaveBeenCalled();
    const row=document.querySelector<HTMLButtonElement>(".library-stock-row")!;
    fireEvent.click(row);
    expect(client.getBootstrap).not.toHaveBeenCalled();
    const input=screen.getByRole("searchbox",{name:"搜索已导入标的"});
    fireEvent.change(input,{target:{value:"Alpha"}});
    fireEvent.focus(input);
    await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue("Alpha");
    expect(document.querySelector(".library-stock-row")?.textContent).toContain("Alpha");
    await act(async()=>{full.resolve(bootstrap);});
    await waitFor(()=>expect(screen.queryByText("正在读取完整交易库，当前证券和筛选保持不变…")).toBeNull());
    expect(screen.getByRole("searchbox",{name:"搜索已导入标的"})).toHaveValue("Alpha");
  });
  it("restores the real workspace search and account after switching nature and remounting", async () => {
    const { full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索股票" }), { target: { value: "Alpha" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("Alpha"));
    const search = screen.getByRole("searchbox", { name: "搜索股票" });
    fireEvent.focus(search);
    const host = document.querySelector<HTMLElement>(".workspace.library-mode")!;
    host.scrollTop = 180;
    fireEvent.scroll(host);
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    host.scrollTop = 30;
    fireEvent.scroll(host);
    fireEvent.click(screen.getByRole("button", { name: "分析" }));
    host.scrollTop = 0;
    expect(document.querySelector(".trade-library")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "交易库" }));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("Alpha");
    expect(screen.getByLabelText("共享账户")).toHaveValue("acct");
    expect(document.querySelector<HTMLElement>(".workspace.library-mode")!.scrollTop).toBe(180);
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveFocus();
    await user.keyboard("x");
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("Alphax");
  });
  it("restores list focus after an ordinary navigation click back to the library", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    await user.click(screen.getByRole("searchbox", { name: "搜索股票" }));
    await user.click(screen.getByRole("button", { name: "分析" }));
    expect(document.querySelector(".trade-library")).toBeNull();
    await user.click(screen.getByRole("button", { name: "交易库" }));
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveFocus();
  });
  it.each(["reset", "sort"])("restores stable %s button focus after actual navigation", async (kind) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    const target = kind === "reset" ? screen.getByRole("button", { name: "重置筛选" }) : screen.getByRole("button", { name: /最近成交，当前/ });
    const oldLabel = target.getAttribute("aria-label");
    await user.click(target);
    if (kind === "sort") expect(target.getAttribute("aria-label")).not.toBe(oldLabel);
    await user.click(screen.getByRole("button", { name: "分析" }));
    await user.click(screen.getByRole("button", { name: "交易库" }));
    const restored = kind === "reset" ? screen.getByRole("button", { name: "重置筛选" }) : screen.getByRole("button", { name: /最近成交，当前/ });
    expect(restored).toHaveFocus();
  });
  it("restores a stock row by its instrument identity after navigation", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    await user.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
    await user.click(screen.getByRole("button", { name: "分析" }));
    await user.click(screen.getByRole("button", { name: "交易库" }));
    expect(document.querySelector(".library-stock-row")).toHaveFocus();
  });
  it("restores a selected queue checkbox after navigating away and back", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { full } = setup();
    const user = userEvent.setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    await user.click(screen.getByRole("tab", { name: "按回合浏览" }));
    const checkbox = screen.getAllByRole("checkbox", { name: /选择复盘回合/ })[0]!;
    const identity = checkbox.getAttribute("data-library-focus");
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "分析" }));
    await user.click(screen.getByRole("button", { name: "交易库" }));
    const restored = document.querySelector<HTMLInputElement>(`[data-library-focus="${identity}"]`)!;
    expect(restored).toHaveFocus();
    expect(restored).toBeChecked();
    await user.keyboard(" ");
    expect(restored).not.toBeChecked();
    await user.keyboard(" ");
    expect(restored).toBeChecked();
    expect(document.querySelector(".review-queue-row")).not.toBeNull();
    await user.keyboard("{Enter}");
    expect(document.querySelector(".review-queue-row")).not.toBeNull();
  });
  it("discards a queued search when a nature change is requested during full upgrade", async () => {
    const { full } = setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索股票" }), { target: { value: "old" } });
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    expect(screen.getByRole("searchbox", { name: "搜索股票" })).toHaveValue("");
  });
  it("keeps separate live and simulation account choices", async () => {
    const { full } = setup(vi.fn(async () => ({ ...scoped, accountDirectory: [...scoped.accountDirectory, { id: "sim-acct", label: "模拟账户", natures: ["simulation"] }] })));
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await act(async () => full.resolve({ ...bootstrap, executions: [execution, { ...execution, id: "sim-buy", accountId: "sim-acct", accountLabel: "模拟账户", source: { platform: "tradingview", row: 3, tradeNature: "simulation", simulationRunId: "run-a" } }] }));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    const account = screen.getByLabelText("共享账户");
    const option = await screen.findByRole("option", { name: "模拟账户" });
    const accountId = option.getAttribute("value")!;
    fireEvent.change(account, { target: { value: accountId } });
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    expect(screen.getByLabelText("共享账户")).toHaveValue("acct");
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    expect(screen.getByLabelText("共享账户")).toHaveValue(accountId);
  });
  it("keeps a compatible legacy run after full reading and clears it for another account", async () => {
    const directory: LibraryScopeBootstrap["accountDirectory"] = [...scoped.accountDirectory, { id: "sim-a", label: "模拟 A", natures: ["simulation"] }, { id: "sim-b", label: "模拟 B", natures: ["simulation"] }];
    const { full } = setup(vi.fn(async () => ({ ...scoped, accountDirectory: directory })));
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    const sim = (accountId: string, run: string) => ({ ...execution, id: `${run}-buy`, accountId, accountLabel: accountId, source: { platform: "futu" as const, row: 3, tradeNature: "simulation" as const, simulationRunId: run } });
    await act(async () => full.resolve({ ...bootstrap, executions: [execution, sim("sim-a", "run-a"), sim("sim-b", "run-b")] }));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    fireEvent.change(screen.getByLabelText("共享账户"), { target: { value: "sim-a" } });
    const run = await screen.findByLabelText("共享模拟运行");
    fireEvent.change(run, { target: { value: "run-a" } });
    await waitFor(() => expect(screen.getByLabelText("共享模拟运行")).toHaveValue("run-a"));
    fireEvent.change(screen.getByLabelText("共享账户"), { target: { value: "sim-b" } });
    await waitFor(() => expect(screen.getByLabelText("共享模拟运行")).toHaveValue(""));
  });
  it("keeps the user's newer focus when nature switching finishes after full reading", async () => {
    const { full } = setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    const search = screen.getByRole("searchbox", { name: "搜索已导入标的" });
    await userEvent.setup().click(search);
    expect(search).toHaveFocus();
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("simulation"));
    expect(screen.getByRole("searchbox", { name: "搜索已导入标的" })).toHaveFocus();
  });
  it("honors the last nature selection while full data is pending", async () => {
    const { full } = setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("live"));
    expect(screen.getByLabelText("共享账户")).toHaveValue("acct");
  });
  it("clears the homepage period using complete local security history without upgrading", async () => {
    window.history.replaceState({ source: "home" }, "", "/trades?accounts=%5B%22acct%22%5D&market=US&rangeMode=custom&from=2026-08-01&to=2026-08-31&instrument=US%3AA&returnTo=%2Fhome");
    const {client}=setup(undefined,"2026-01-01");
    await screen.findByRole("button",{name:"清除成交期间"});
    fireEvent.click(screen.getByRole("button",{name:"清除成交期间"}));
    await waitFor(()=>expect(document.querySelector(".library-stock-row")?.textContent).toContain("Alpha"));
    expect(client.getBootstrap).not.toHaveBeenCalled();
    expect(screen.getByRole("link",{name:"返回我的交易室"})).toHaveAttribute("href","/home");
    const params = Object.fromEntries(new URLSearchParams(window.location.search));
    expect(fullLibraryEntry(params)).toMatchObject({from:null,to:null,accounts:["acct"],market:"US",instrumentId:"US:A",returnTo:"/home",notice:""});
    expect(params).not.toHaveProperty("from");
    expect(params).not.toHaveProperty("to");
    expect(window.history.state).toEqual({source:"home"});
  });
  it("hides live homepage period controls in simulation without clearing their context", async () => {
    window.history.replaceState({ source: "home" }, "", "/trades?accounts=%5B%22acct%22%5D&market=US&rangeMode=custom&from=2026-08-01&to=2026-08-31&instrument=US%3AA&returnTo=%2Fhome");
    const { client, full } = setup(undefined, "2026-01-01");
    await screen.findByRole("button", { name: "清除成交期间" });
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await waitFor(() => expect(client.getBootstrap).toHaveBeenCalledTimes(1));
    await act(async () => { full.resolve(bootstrap); });
    await waitFor(() => expect(screen.queryByRole("button", { name: "清除成交期间" })).toBeNull());
    expect(screen.queryByText("首页成交期间：2026-08-01 至 2026-08-31")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("from")).toBe("2026-08-01");
    expect(new URLSearchParams(window.location.search).get("to")).toBe("2026-08-31");
  });
  it("opens the real global menu once and fills it after full reading, never displaying scoped counts",async()=>{
    const {client,full}=setup();
    await waitFor(()=>expect(document.querySelector(".library-stock-row")).not.toBeNull());
    expect(screen.queryByLabelText(/条待处理事项/)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"打开待处理事项"}));
    await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("dialog",{name:"待处理事项"})).toHaveTextContent("读取中");
    await act(async()=>full.resolve(bootstrap));
    await waitFor(()=>expect(screen.getByRole("dialog",{name:"待处理事项"})).not.toHaveTextContent("读取中"));
  });

  it("keeps actual rows and search draft on full failure, then retries from the same page",async()=>{
    const {client,full}=setup();
    await waitFor(()=>expect(document.querySelector(".library-stock-row")).not.toBeNull());
    const input=screen.getByRole("searchbox",{name:"搜索已导入标的"});
    fireEvent.change(input,{target:{value:"Alpha"}});fireEvent.focus(input);
    await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
    await act(async()=>full.reject(new Error("offline")));
    expect(document.querySelector(".library-stock-row")?.textContent).toContain("Alpha");
    expect(input).toHaveValue("Alpha");
    client.getBootstrap.mockResolvedValueOnce(bootstrap);
    fireEvent.click(screen.getByRole("button",{name:"重试完整读取"}));
    await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(2));
    await waitFor(()=>expect(screen.queryByRole("button",{name:"重试完整读取"})).toBeNull());
    expect(screen.getByRole("searchbox",{name:"搜索已导入标的"})).toHaveValue("Alpha");
  });

  it("can retry an initial scoped failure or choose the complete library at that same entry",async()=>{
    const scopeRead=vi.fn(async():Promise<LibraryScopeBootstrap>=>{throw new Error("scope unavailable");});
    const {client,full}=setup(scopeRead);
    await screen.findByRole("button",{name:"读取完整交易库"});
    fireEvent.click(screen.getByRole("button",{name:"重试"}));
    await waitFor(()=>expect(scopeRead).toHaveBeenCalledTimes(2));
    expect(client.getBootstrap).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button",{name:"读取完整交易库"}));
    await waitFor(()=>expect(client.getBootstrap).toHaveBeenCalledTimes(1));
    await act(async()=>full.resolve(bootstrap));
    await waitFor(()=>expect(document.querySelector(".library-stock-row")?.textContent).toContain("Alpha"));
  });

  it("restores the last scroll position when leaving the library waits for full data", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { full } = setup();
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    const host = document.querySelector<HTMLElement>(".workspace.library-mode")!;
    host.scrollTop = 100;
    fireEvent.scroll(host);
    fireEvent.click(screen.getByRole("button", { name: "分析" }));
    host.scrollTop = 240;
    fireEvent.scroll(host);

    await act(async () => full.resolve(bootstrap));
    await waitFor(() => expect(document.querySelector(".trade-library")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "交易库" }));
    expect(document.querySelector<HTMLElement>(".workspace.library-mode")?.scrollTop).toBe(240);
  });

});
