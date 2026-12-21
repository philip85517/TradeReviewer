import { useLayoutEffect } from "react";
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { saveImportedExecutions } from "../lib/storage/import-library";
// Preload the actual lazy module so its async mock resolves before the first
// React.lazy transition; the product still renders it through the lazy boundary.
import "./recall/recall-workspace";
import type { TradeExecution } from "../lib/trades/types";
import type { ReviewDashboardProps } from "./workspace/workspace-dashboard-contract";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import { reviewState } from "../lib/reviews/review-queue";
import { TradeReviewWorkspace } from "./trade-review-workspace";

const harness = vi.hoisted(() => ({ fetch: vi.fn(), props: null as RecallWorkspaceProps | null, dashboard: null as ReviewDashboardProps | null, verify: null as null | (() => Promise<boolean>) }));

vi.mock("../lib/recall/summary-client", () => ({ fetchRecallReviewSummaries: () => harness.fetch() }));
const DashboardProbe = (props: ReviewDashboardProps) => {
  useLayoutEffect(() => { harness.dashboard = props; }, [props]);
  const rows = props.entries.flatMap(entry => entry.episodes);
  return <div><output data-testid="pending-count">{rows.filter(row => reviewState(row) === "pending").length}</output><button onClick={() => { const item = rows[0]; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open pending</button><button onClick={() => { const item = rows.find(row => row.episode.instrument.id === "US:B")!; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open B</button></div>;
};

const memory = vi.hoisted(() => ({ saved: null as import("../lib/recall/types").RecallDocument | null, loaded: null as import("../lib/recall/types").RecallDocument | null, loads: 0 }));
const readSaved = (): import("../lib/recall/types").RecallDocument | null => memory.saved;
vi.mock("./chart/replay-chart", () => ({ ReplayChart: () => <div data-testid="chart-stub" /> }));
vi.mock("./recall/recall-workspace", async original => {
 const actual = await original<typeof import("./recall/recall-workspace")>();
 const repository = {load: async () => { memory.loads++; memory.loaded = memory.saved ? structuredClone(memory.saved) : null; return memory.loaded ? structuredClone(memory.loaded) : null; }, fetch: async () => memory.saved ? structuredClone(memory.saved) : null, save: async (doc: import("../lib/recall/types").RecallDocument) => { memory.saved = structuredClone({...doc, revision: doc.revision + 1}); return structuredClone(memory.saved); }};
 return {...actual, RecallWorkspace: (props: RecallWorkspaceProps) => { harness.props = props; return <actual.RecallWorkspace {...props} repository={repository} />; }};
});
vi.mock("../lib/instruments/resolve-service", async original => ({ ...await original<typeof import("../lib/instruments/resolve-service")>(), refreshInstrumentMetadata: vi.fn().mockResolvedValue(undefined) }));
const frame: DemoReplayFrame = { cursorIndex: 0, cursor: "2026-09-18T14:30:00Z", candles15m: [{ time: "2026-09-18T14:30:00Z", open: 10, high: 11, low: 9, close: 10, volume: 100 }], executions: [], canGoBack: false, canGoForward: false };
const executions: TradeExecution[] = ["A", "B"].flatMap(symbol => ["buy", "sell"].map((side, index): TradeExecution => ({ id: `${symbol}-${side}`, source: { platform: "futu", row: index }, accountId: "account", accountLabel: "account", instrument: { id: `US:${symbol}`, symbol, name: symbol, market: "US", currency: "USD" }, side: side as "buy" | "sell", executedAt: `2026-09-18T${index ? "15" : "14"}:30:00Z`, quantity: "1", price: index ? "11" : "10", fee: "0" })));
beforeEach(async () => {
  cleanup(); vi.clearAllMocks(); harness.props = null; harness.verify = null;
  await new Promise<void>((resolve,reject) => { const req = indexedDB.deleteDatabase("trade-reviewer"); req.onsuccess=()=>resolve(); req.onerror=()=>reject(req.error); });
  saveImportedExecutions(executions);
  harness.fetch.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.startsWith("/api/storage/trade-revisions?") ? [] : {})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
// Appended to the actual workspace bridge's setup after replacing its two child mocks.
describe("full data reveal actual workspace wiring", () => {
  it("persists a reveal when the real dialog is clicked and workspace immediately unmounts", async () => {
    memory.saved = null;
    const mounted = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
    fireEvent.click(screen.getByRole("button", {name: "open pending"}));
    await screen.findByRole("button", {name: "检查/修复数据"});
    await screen.findByTestId("chart-stub");
    fireEvent.click(screen.getByRole("button", {name: "检查/修复数据"}));
    const reveal = await screen.findByRole("button", {name: "查看完整数据并暂停复盘"});
    expect(screen.queryByText("复盘尚未准备好，请稍后重试。")).toBeNull();
    act(() => { fireEvent.click(reveal); mounted.unmount(); });
    await waitFor(() => expect(memory.saved?.working.hasSeenFuture ?? false).toBe(true));
    memory.loaded = null;
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
    fireEvent.click(screen.getByRole("button", {name: "open pending"}));
    await waitFor(() => expect(memory.loaded?.working.hasSeenFuture).toBe(true));
    await waitFor(() => expect(document.querySelector(".recall-phase-provenance")).toHaveTextContent("已看后续补记"));
  });
  it("does not mark when the real dialog closes before revealing", async () => {
    memory.saved = null;
    const mounted = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
    fireEvent.click(screen.getByRole("button", {name: "open pending"}));
    await screen.findByRole("button", {name: "检查/修复数据"});
    fireEvent.click(screen.getByRole("button", {name: "检查/修复数据"}));
    await screen.findByRole("button", {name: "查看完整数据并暂停复盘"});
    fireEvent.click(screen.getByRole("button", {name: "关闭数据检查"}));
    mounted.unmount();
    expect(readSaved()?.working.hasSeenFuture).not.toBe(true);
  });
  it("rejects a stale dialog after the selected instrument changes", async () => {
    memory.saved = null;
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
    fireEvent.click(screen.getByRole("button", {name: "open pending"}));
    await screen.findByTestId("chart-stub");
    fireEvent.click(screen.getByRole("button", {name: "检查/修复数据"}));
    const reveal = await screen.findByRole("button", {name: "查看完整数据并暂停复盘"});
    // Invoke the actual selection callback supplied by the real workspace. The
    // data-check dialog remains open while the parent switches A to B.
    await act(async () => { harness.props?.onInstrumentChange("US:B"); });
    await waitFor(() => expect(screen.getByRole("heading", {name: /B/})).toBeInTheDocument());
    fireEvent.click(reveal);
    expect(await screen.findByRole("alert")).toHaveTextContent("复盘尚未准备好");
    expect(readSaved()?.working.hasSeenFuture).not.toBe(true);
  });
});
