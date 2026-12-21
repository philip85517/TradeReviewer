import { useLayoutEffect } from "react";
import "fake-indexeddb/auto";
import type { TradeRevisionRequest } from "../lib/storage/trade-revisions";
import type { ReviewDashboardProps } from "./workspace/workspace-dashboard-contract";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { DataManagementProps } from "./data-management/data-management";
import type { StockDataDialog } from "./review/stock-data-dialog";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSqliteHttpClient } from "../lib/storage/sqlite-http-client";
import { instrumentPresentation } from "../lib/instruments/instrument-presentation";
import type { ResolvedInstrument } from "../lib/instruments/metadata-contracts";
import type { StorageBootstrap, StoredInstrument } from "../lib/storage/sqlite-contracts";
import type { TradeExecution } from "../lib/trades/types";
import { TradeReviewWorkspace } from "./trade-review-workspace";

// Reuse the existing refresh/retention component seams. The workspace, queue,
// resolver, metadata repository, HTTP clients and POST error parsing stay real.
// These child probes are not visual/browser acceptance or persistence evidence.
type DialogProps = Parameters<typeof StockDataDialog>[0];
const probe = vi.hoisted(() => ({
  dashboard: null as ReviewDashboardProps | null,
  recall: null as RecallWorkspaceProps | null,
  revise: null as DialogProps["onRevise"] | null,
  inventory: [] as StoredInstrument[],
  storedInstruments: [] as StoredInstrument[],
}));
const DashboardProbe = (p: ReviewDashboardProps) => {
  useLayoutEffect(() => { probe.dashboard = p; }, [p]);
  return <output data-testid="episodes">{p.entries.flatMap(e => e.episodes).length}</output>;
};
vi.mock("./recall/recall-workspace", () => ({ RecallWorkspace: (p: RecallWorkspaceProps) => { probe.recall = p; return <div>recall probe{p.headerActions}</div>; } }));
vi.mock("./review/stock-data-dialog", () => ({ StockDataDialog: (p: DialogProps) => { probe.revise = p.onRevise; return <div>revision probe</div>; } }));
vi.mock("./data-management/data-management", () => ({ DataManagement: (p: DataManagementProps) => { probe.inventory = p.retainedInstruments ?? []; return <div>inventory probe</div>; } }));
vi.mock("../lib/reviews/instrument-derived-cache", async () => {
  const actual = await vi.importActual<typeof import("../lib/reviews/instrument-derived-cache")>("../lib/reviews/instrument-derived-cache");
  return {
    ...actual,
    buildCachedInstrumentOverlay: (...args: Parameters<typeof actual.buildCachedInstrumentOverlay>) => {
      probe.storedInstruments = args[2];
      return actual.buildCachedInstrumentOverlay(...args);
    },
  };
});
vi.mock("../lib/recall/summary-client", () => ({ fetchRecallReviewSummaries: async () => [] }));

const frame = { cursorIndex: 0, cursor: "2026-09-18T14:30:00Z", candles15m: [{ time: "2026-09-18T14:30:00Z", open: 10, high: 11, low: 9, close: 10, volume: 100 }], executions: [], canGoBack: false, canGoForward: false };
const aliases = async () => [];
const noLegacy = async () => null;
const date = "2026-12-03T00:00:00.000Z";
function row(symbol: string, chinese = false): StoredInstrument {
  return { id: `US:${symbol}`, market: "US", symbol, name: chinese ? "已有中文乙" : `Original ${symbol} Inc`, currency: "USD" };
}
function trades(symbol: string): TradeExecution[] {
  return ["buy", "sell"].map((side, i) => ({ id: `${symbol}-${side}`, source: { platform: "futu", row: i + 1, tradeNature: "live" }, accountId: "account", accountLabel: "account", instrument: row(symbol, symbol === "B"), side: side as "buy" | "sell", executedAt: `2026-09-18T${i ? "15" : "14"}:30:00Z`, quantity: "1", price: i ? "11" : "10", fee: "0" }));
}
function localized(symbol: string): ResolvedInstrument {
  return { market: "US", symbol, name: `Provider ${symbol} Inc`, assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: date,
    localizedName: { name: symbol === "A" ? "新中文甲" : "新增中文丙", locale: "zh-CN", source: "tencent", resolvedAt: date } };
}
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
type Lookup = { symbol: string; signal: AbortSignal; release: (r: Response) => void; settled: boolean };
const owned: Array<() => Promise<void>> = [];

async function fixture({ failPost = false, honorAbort = true } = {}) {
  let armed = false, bootstrapEntered = false, posted = false;
  const records = new Map<string, StoredInstrument>([["US:A", row("A")], ["US:B", row("B", true)]]);
  let currentTrades = [...trades("A"), ...trades("B")];
  const bootstrapGate = deferred<void>();
  const lookups: Lookup[] = [], events: string[] = [], puts: ResolvedInstrument[] = [], posts: TradeRevisionRequest[] = [];
  const pending: Promise<unknown>[] = [];
  const snapshot = (): StorageBootstrap => ({ schemaVersion: 1, migration: null, executions: structuredClone(currentTrades), instruments: structuredClone([...records.values()]), importHistory: [], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [], settings: {}, recallEvidenceTokens: [{ account: "account", instrument: "US:A", instance: "lifecycle", rule: "test", version: posted ? 2 : 1 }] });
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "http://fixture.local"), method = init?.method ?? "GET";
    if (url.pathname === "/api/instruments/resolve") {
      const signal = init?.signal as AbortSignal, symbol = url.searchParams.get("symbol")!;
      const d = deferred<Response>();
      const call: Lookup = { symbol, signal, settled: false, release: response => { events.push(`reply:${symbol}`); call.settled = true; signal.removeEventListener("abort", abort); d.resolve(response); } };
      // The signal is passed by the actual resolver. The transport is the only
      // controlled boundary; optional late transport models an abort race.
      let rejectAbort!: (e: unknown) => void;
      const aborted = new Promise<Response>((_, reject) => { rejectAbort = reject; });
      const abort = () => { events.push(`abort:${symbol}`); if (honorAbort) { call.settled = true; rejectAbort(new DOMException("fixture cancelled", "AbortError")); } };
      signal.addEventListener("abort", abort, { once: true });
      lookups.push(call); events.push(`start:${symbol}`);
      const result = Promise.race([d.promise, aborted]); pending.push(result.catch(() => undefined));
      return result;
    }
    if (url.pathname === "/api/storage/bootstrap") {
      // Capture before waiting: deliberately preserve a genuinely stale read.
      const value = snapshot();
      if (armed) { bootstrapEntered = true; events.push("bootstrap:captured"); await bootstrapGate.promise; }
      events.push("bootstrap:returned"); return Response.json(value);
    }
    if (url.pathname === "/api/storage/instruments/metadata") {
      if (method === "PUT") {
        const record = JSON.parse(String(init?.body)) as ResolvedInstrument; puts.push(record);
        const id = `US:${record.symbol}`, original = records.get(id)!;
        records.set(id, { ...original, localizedName: record.localizedName, metadata: record }); events.push(`put:${record.symbol}`);
        return Response.json({ ok: true });
      }
      events.push("metadata:reload");
      return Response.json({ instruments: url.searchParams.getAll("id").flatMap(id => records.has(id) ? [records.get(id)] : []) });
    }
    if (url.pathname === "/api/storage/trade-revisions" && method === "POST") {
      const request: TradeRevisionRequest = JSON.parse(String(init?.body)); posts.push(request); events.push("post");
      if (failPost) return Response.json({ error: { message: "fixture original POST failure" } }, { status: 500 });
      posted = true; currentTrades = [...trades("A").map(e => e.id === "A-buy" ? { ...e, fee: "1" } : e), ...trades("C")];
      records.delete("US:B"); records.set("US:C", row("C"));
      return Response.json({ revision: { ...request, recordedAt: date }, upserts: [currentTrades[0]], removedIds: [] });
    }
    if (url.pathname === "/api/storage/market-data") return Response.json({ candles: [], dailyCandles: [], intervalCoverage: [], coverage: [] });
    if (url.pathname === "/api/storage/status") return Response.json({ schemaVersion: 1, migration: null, counts: {} });
    if (url.pathname === "/api/storage/settings") return Response.json({});
    if (url.pathname === "/api/storage/provider-symbol") return Response.json({});
    throw new Error(`Unexpected fixture HTTP ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);
  const client = createSqliteHttpClient(fetcher);
  const view = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={noLegacy} activeAliasLoader={aliases} />);
  owned.push(async () => {
    view.unmount(); bootstrapGate.resolve();
    for (const call of lookups) if (!call.settled) call.release(Response.json({ error: { code: "no-data", message: "cleanup" } }, { status: 404 }));
    await Promise.allSettled(pending); await act(async () => {});
  });
  await waitFor(() => expect(probe.dashboard?.entries.flatMap(e => e.episodes)).toHaveLength(2));
  await waitFor(() => expect(lookups.map(c => c.symbol)).toEqual(["A"]));
  fireEvent.click(screen.getByRole("button", { name: "数据" })); await screen.findByText("inventory probe");
  const dashboard = probe.dashboard;
  const target = dashboard?.entries.flatMap(e => e.episodes).find(e => e.episode.instrument.id === "US:A");
  if (!dashboard || !target) throw new Error("Missing US:A dashboard episode");
  act(() => dashboard.onOpenInReview("US:A", target.episode.id)); await screen.findByText("recall probe");
  fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision probe");
  return { lookups, puts, posts, events, records, view, bootstrapGate, get entered() { return bootstrapEntered; }, arm() { armed = true; },
    revise() {
      const before = trades("A")[0], request = { id: "lifecycle-revision", instrumentId: "US:A", accountId: "account", reason: "fee", changes: [{ before, after: { ...before, fee: "1" } }] };
      let settled = false, outcome: unknown, error: unknown;
      act(() => { void probe.revise!(request).then((v: unknown) => { outcome = v; settled = true; }, (e: unknown) => { error = e; settled = true; }); });
      return { get settled() { return settled; }, get outcome() { return outcome; }, get error() { return error; } };
    } };
}

beforeEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); probe.dashboard = probe.recall = probe.revise = null; probe.inventory = []; probe.storedInstruments = []; });
afterEach(async () => { try { for (const finish of owned.splice(0)) await finish(); } finally { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); } });

async function flushUntil(assertion: () => void) {
  let error: unknown;
  for (let i = 0; i < 200; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    try { assertion(); return; } catch (e) { error = e; }
  }
  throw error;
}

async function reopenDataPage() {
  vi.useRealTimers();
  fireEvent.click(screen.getByRole("button", { name: "数据" }));
  await screen.findByText("inventory probe");
}

describe("metadata lifecycle in actual workspace with real queue and resolver", () => {
  it.each(["metadata-before-bootstrap", "metadata-after-bootstrap"])("preserves final localized name, fee and new inventory: %s", async order => {
    const f = await fixture(), old = probe.recall!.episode, publication = probe.recall!.evidencePublication!;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(date));
    f.arm(); const revision = f.revise();
    await flushUntil(() => expect(f.entered).toBe(true));
    expect(publication.tokenFor(old)).toBeUndefined(); expect(probe.recall!.episode).toBe(old);
    expect(f.lookups[0].signal.aborted, "same-owner metadata request cancelled by revision bootstrap").toBe(false);
    if (order === "metadata-before-bootstrap") {
      await act(async () => f.lookups[0].release(Response.json(localized("A"))));
      await flushUntil(() => expect(probe.storedInstruments.find(r => r.id === "US:A")?.localizedName?.name).toBe("新中文甲"));
    }
    await act(async () => f.bootstrapGate.resolve());
    await flushUntil(() => expect(revision.settled).toBe(true)); expect(revision.error).toBeUndefined(); expect(revision.outcome).toBeUndefined();
    if (order === "metadata-after-bootstrap") await act(async () => f.lookups[0].release(Response.json(localized("A"))));
    expect(f.lookups.map(c => c.symbol)).toEqual(["A"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(f.lookups.map(c => c.symbol)).toEqual(["A", "C"]);
    await act(async () => f.lookups[1].release(Response.json(localized("C"))));
    await flushUntil(() => expect(probe.storedInstruments.find(r => r.id === "US:C")?.localizedName?.name).toBe("新增中文丙"));
    const a = probe.storedInstruments.find(r => r.id === "US:A");
    expect(a?.localizedName?.name, "stale bootstrap must not overwrite completed localized overlay").toBe("新中文甲");
    if (!a) throw new Error("Missing retained US:A instrument");
    expect(instrumentPresentation(a).hasChineseName).toBe(true);
    expect({ id: a.id, market: a.market, symbol: a.symbol, name: a.name, currency: a.currency }).toEqual(row("A"));
    expect(probe.storedInstruments.map(r => r.id)).toEqual(["US:A", "US:C"]);
    await reopenDataPage();
    expect(probe.inventory.map(r => r.id)).toEqual(["US:A", "US:C"]);
    expect(probe.inventory.find(r => r.id === "US:A")?.localizedName?.name).toBe("新中文甲");
    expect(probe.inventory.find(r => r.id === "US:C")?.localizedName?.name).toBe("新增中文丙");
    expect(probe.recall!.episode.executions.find((e: TradeExecution) => e.id === "A-buy")).toMatchObject({ fee: "1", accountId: "account", source: { platform: "futu", row: 1, tradeNature: "live" }, instrument: { id: "US:A", market: "US", symbol: "A", name: "Original A Inc" } });
    expect(f.posts).toHaveLength(1); expect(f.puts.map(r => r.symbol)).toEqual(["A", "C"]);
    expect(probe.recall!.evidencePublication!.tokenFor(probe.recall!.episode)?.version).toBe(2);
  });

  it("preserves original POST failure and fee while same-owner metadata degrades once", async () => {
    const f = await fixture({ failPost: true }); f.arm(); const revision = f.revise();
    await waitFor(() => expect(f.entered).toBe(true));
    expect(f.lookups[0].signal.aborted, "POST recovery reload is not a new metadata owner").toBe(false);
    await act(async () => f.bootstrapGate.resolve()); await waitFor(() => expect(revision.settled).toBe(true));
    expect(revision.error).toBeInstanceOf(Error); expect((revision.error as Error).message).toBe("fixture original POST failure");
    await act(async () => f.lookups[0].release(Response.json({ error: { code: "invalid-response", message: "fixture metadata failed" } }, { status: 502 })));
    await waitFor(() => expect(f.events).toContain("metadata:reload"));
    expect(f.lookups.map(c => c.symbol)).toEqual(["A"]); expect(f.puts).toEqual([]);
    expect(probe.recall!.episode.executions.find((e: TradeExecution) => e.id === "A-buy")?.fee).toBe("0");
    expect(probe.storedInstruments.map(r => r.id)).toEqual(["US:A", "US:B"]);
    await reopenDataPage();
    expect(probe.inventory.map(r => r.id)).toEqual(["US:A", "US:B"]);
    expect(instrumentPresentation(probe.inventory[0]).hasChineseName).toBe(false);
  });

  it("unmount aborts true owner and a late successful transport cannot PUT or publish", async () => {
    const f = await fixture({ honorAbort: false }), before = probe.inventory;
    f.view.unmount(); expect(f.lookups[0].signal.aborted).toBe(true);
    await act(async () => { f.lookups[0].release(Response.json(localized("A"))); for (let i = 0; i < 20; i++) await Promise.resolve(); });
    expect(f.puts).toEqual([]); expect(probe.inventory).toBe(before); expect(f.lookups).toHaveLength(1);
  });
});
