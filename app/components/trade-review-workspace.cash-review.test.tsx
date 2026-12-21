import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLayoutEffect, type ComponentProps } from "react";
import type { CashSummary } from "../lib/cash/cash-model";
import type { ReviewDashboardProps } from "./workspace/workspace-dashboard-contract";
import type { CashBaselinePanel } from "./data-management/cash-baseline-panel";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";

const probe = vi.hoisted(() => ({ dashboard: null as ReviewDashboardProps | null, panel: null as ComponentProps<typeof CashBaselinePanel> | null }));
const DashboardProbe = (props: ReviewDashboardProps) => {
  useLayoutEffect(() => { probe.dashboard = props; }, [props]);
  return <output data-testid="cash-probe">{JSON.stringify({ loading: props.cashLoading, error: props.cashError, summary: props.cashSummary })}</output>;
};
vi.mock("./data-management/cash-baseline-panel", () => ({
  useCashBaselinePanel: (props: ComponentProps<typeof CashBaselinePanel> | null, active: boolean) => {
    probe.panel = active ? props : null;
    return null;
  },
}));
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const empty = { version: 1, records: [] };
const summary = (value: string): CashSummary => {
  const amount = ({ A: "1", B: "2", C: "3", A2: "4" } as Record<string, string>)[value] ?? value;
  const money = {
    baseCurrency: "CNY" as const,
    originalByCurrency: { CNY: amount },
    convertedCny: amount,
    converted: amount,
    convertedHkd: null,
    targetCurrency: "CNY" as const,
    conversion: "same-currency" as const,
    fxSnapshotId: null,
    note: "test",
  };
  return {
    todayProceeds: money,
    cashTotal: money,
    todayProceedsStatus: "zero",
    cashTotalStatus: "available",
    coverage: { included: 0, excluded: 0, missing: 0 },
    asOf: null,
    missingReasons: [],
    byScope: {},
    updatedAt: null,
  };
};
const frame = { cursorIndex: 0, cursor: "2025-01-02T14:30:00.000Z", candles15m: [], executions: [], canGoBack: false, canGoForward: false };
let getCash: (url: string) => Promise<Response>;
let putCash: () => Promise<Response>;
beforeEach(() => {
  window.localStorage.clear(); probe.dashboard = null; probe.panel = null;
  getCash = async () => Response.json(summary("A"));
  putCash = async () => Response.json(empty);
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/cash/baselines")) return init?.method === "PUT" ? putCash() : Promise.resolve(Response.json(empty));
    if (url.includes("/trading-room/cash?")) return getCash(url);
    return Promise.resolve(Response.json({}));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
async function mount() {
  render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} legacyStateExporter={async () => null} />);
  await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(false));
  await waitFor(() => expect(probe.dashboard?.cashSummary).toEqual(summary("A")));
}
function switchAccount(id: string) { act(() => probe.dashboard?.onSharedScopeChange?.({ accountIds: [id] })); }

describe("independent workspace cash race acceptance", () => {
  it("defers cash initialization through the homepage library and data views until settings opens", async () => {
    const entry = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} legacyStateExporter={async () => null} homeLibraryEntry={{market:"all",accounts:[],from:null,to:null,instrumentId:"US:A",returnTo:"/home",notice:""}} />);
    await screen.findByRole("button", {name:/^交易库$/});
    expect(probe.dashboard).toBeNull();
    expect(probe.panel).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).includes("/trading-room/cash"))).toBe(false);
    fireEvent.click(screen.getByRole("button", {name:/^数据$/}));
    await screen.findByRole("region", { name: "数据管理" });
    expect(probe.panel).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/trading-room/cash"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    await screen.findByRole("region", { name: "设置" });
    await waitFor(() => expect(probe.panel).not.toBeNull());
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).includes("/trading-room/cash"))).toBe(true));
    await waitFor(() => expect(probe.panel?.loading).toBe(false));
    expect(probe.panel?.error).toBeNull();

    // /home loads a separate document. Verify the navigation intent in jsdom,
    // then check the full cash summary on a fresh dashboard entry.
    const assign = vi.fn();
    const home = screen.getByRole("button", { name: /^我的交易室$/ });
    const originalWindow = window;
    vi.stubGlobal("window", Object.create(window, { location: { value: { assign } } }));
    try {
      fireEvent.click(home);
      expect(assign).toHaveBeenCalledExactlyOnceWith("/home");
      expect(probe.dashboard).toBeNull();
    } finally {
      vi.stubGlobal("window", originalWindow);
    }
    entry.unmount();
    await mount();
  });

  it("clears the previous amount while the next identity GET waits, and ignores an older successful GET", async () => {
    await mount();
    const b = deferred<Response>(); const c = deferred<Response>();
    getCash = url => url.includes("accountId=b") ? b.promise : c.promise;
    switchAccount("b");
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(true));
    expect(probe.dashboard?.cashSummary).toBeNull();
    switchAccount("c");
    await act(async () => { c.resolve(Response.json(summary("C"))); });
    await waitFor(() => expect(probe.dashboard?.cashSummary).toEqual(summary("C")));
    await act(async () => { b.resolve(Response.json(summary("B"))); });
    expect(probe.dashboard?.cashSummary).toEqual(summary("C"));
    expect(screen.getByTestId("cash-probe")).not.toHaveTextContent('"2"');
  });
  it("keeps a previously loaded identity pending while its new GET waits after an A-to-B-to-A switch", async () => {
    await mount();
    const b = deferred<Response>(); const returnedA = deferred<Response>();
    getCash = url => url.includes("accountId=b") ? b.promise : returnedA.promise;

    switchAccount("b");
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(true));
    expect(probe.dashboard?.cashSummary).toBeNull();

    act(() => probe.dashboard?.onSharedScopeChange?.({ accountIds: [] }));
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(true));
    expect(probe.dashboard?.cashSummary).toBeNull();

    await act(async () => { returnedA.resolve(Response.json(summary("A2"))); });
    await waitFor(() => expect(probe.dashboard?.cashSummary).toEqual(summary("A2")));
    expect(probe.dashboard?.cashLoading).toBe(false);

    await act(async () => { b.resolve(Response.json(summary("B"))); });
    expect(probe.dashboard?.cashSummary).toEqual(summary("A2"));
  });
  it("attributes a failed reload after an A-to-B-to-A switch to the returned identity", async () => {
    await mount();
    const b = deferred<Response>(); const returnedA = deferred<Response>();
    getCash = url => url.includes("accountId=b") ? b.promise : returnedA.promise;

    switchAccount("b");
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(true));
    act(() => probe.dashboard?.onSharedScopeChange?.({ accountIds: [] }));
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(true));
    expect(probe.dashboard?.cashSummary).toBeNull();

    await act(async () => { returnedA.resolve(Response.json({ error: { message: "A unavailable" } }, { status: 503 })); });
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(false));
    expect(probe.dashboard?.cashSummary).toBeNull();
    expect(probe.dashboard?.cashError).toBe("A unavailable");

    await act(async () => { b.resolve(Response.json(summary("B"))); });
    expect(probe.dashboard?.cashSummary).toBeNull();
    expect(probe.dashboard?.cashError).toBe("A unavailable");
  });
  it("attributes a failed current GET to the new identity without retaining the old amount", async () => {
    await mount();
    const b = deferred<Response>(); getCash = () => b.promise;
    switchAccount("b");
    await act(async () => { b.resolve(Response.json({ error: { message: "B unavailable" } }, { status: 503 })); });
    await waitFor(() => expect(probe.dashboard?.cashLoading).toBe(false));
    expect(probe.dashboard?.cashSummary).toBeNull();
    expect(probe.dashboard?.cashError).toBe("B unavailable");
  });
  it("does not publish a late PUT rejection from the previous identity into the new identity", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    await waitFor(() => expect(probe.panel).not.toBeNull());
    const put = deferred<Response>(); putCash = () => put.promise;
    let saved!: Promise<unknown>;
    act(() => { saved = probe.panel!.onSave({ scope: { nature: "live", simulationRunId: null }, accountId: "a", currency: "CNY", balance: "1", asOf: "2026-09-01T00:00:00.000Z", source: "caller-test", expectedRevision: null }); });
    getCash = async () => Response.json(summary("B")); switchAccount("b");
    await waitFor(() => expect(probe.dashboard?.cashSummary).toEqual(summary("B")));
    await act(async () => { put.reject(new Error("old account write failed")); await expect(saved).rejects.toThrow("old account write failed"); });
    expect(probe.dashboard?.cashError).toBeNull();
    expect(probe.panel?.error).toBeNull();
    expect(probe.dashboard?.cashSummary).toEqual(summary("B"));
  });
});
