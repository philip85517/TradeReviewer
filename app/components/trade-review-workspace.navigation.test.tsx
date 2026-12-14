import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { saveImportedExecutions } from "../lib/storage/import-library";
import { createRecallDocument } from "../lib/recall/document";
import { summarizeRecallDocument } from "../lib/recall/summary";
import type { TradeExecution } from "../lib/trades/types";
import type { ReviewDashboardProps } from "./dashboard/review-dashboard";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import { reviewState } from "../lib/reviews/review-queue";
import { TradeReviewWorkspace } from "./trade-review-workspace";

const harness = vi.hoisted(() => ({ fetch: vi.fn(), props: null as RecallWorkspaceProps | null, dashboard: null as ReviewDashboardProps | null }));
vi.mock("../lib/recall/summary-client", () => ({ fetchRecallReviewSummaries: () => harness.fetch() }));
vi.mock("./dashboard/review-dashboard", () => ({ ReviewDashboard: (props: ReviewDashboardProps) => {
  harness.dashboard = props;
  const rows = props.entries.flatMap(entry => entry.episodes);
  return <div><output data-testid="pending-count">{rows.filter(row => reviewState(row) === "pending").length}</output><button onClick={() => { const item = rows[0]; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open pending</button></div>;
} }));
vi.mock("./recall/recall-workspace", () => ({ RecallWorkspace: (props: RecallWorkspaceProps) => { harness.props = props; return <div>recall editor</div>; } }));
vi.mock("../lib/instruments/resolve-service", async original => ({ ...await original<typeof import("../lib/instruments/resolve-service")>(), refreshInstrumentMetadata: vi.fn().mockResolvedValue(undefined) }));
const frame: DemoReplayFrame = { cursorIndex: 0, cursor: "2026-09-18T14:30:00Z", candles15m: [{ time: "2026-09-18T14:30:00Z", open: 10, high: 11, low: 9, close: 10, volume: 100 }], executions: [], canGoBack: false, canGoForward: false };
const executions: TradeExecution[] = ["A", "B"].flatMap(symbol => ["buy", "sell"].map((side, index): TradeExecution => ({ id: `${symbol}-${side}`, source: { platform: "futu", row: index }, accountId: "account", accountLabel: "account", instrument: { id: `US:${symbol}`, symbol, name: symbol, market: "US", currency: "USD" }, side: side as "buy" | "sell", executedAt: `2026-09-18T${index ? "15" : "14"}:30:00Z`, quantity: "1", price: index ? "11" : "10", fee: "0" })));
async function mount() {
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
  await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
  await waitFor(() => expect(harness.fetch).toHaveBeenCalled());
}
beforeEach(async () => {
  cleanup(); vi.clearAllMocks(); harness.props = null;
  await new Promise<void>((resolve,reject) => { const req = indexedDB.deleteDatabase("trade-reviewer"); req.onsuccess=()=>resolve(); req.onerror=()=>reject(req.error); });
  saveImportedExecutions(executions);
  harness.fetch.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("strategy navigation guard", () => {
  it("keeps an unsaved Recall open and ignores a stale approved leave", async () => {
    await mount();
    fireEvent.click(screen.getByText("open pending"));
    await screen.findByText("recall editor");
    const guard = vi.fn().mockResolvedValueOnce(false);
    act(() => harness.props!.onLeaveGuardChange?.(guard));
    fireEvent.click(screen.getByRole("button", { name: "策略台" }));
    await waitFor(() => expect(guard).toHaveBeenCalledTimes(1));
    expect(screen.getByText("recall editor")).toBeInTheDocument();

    let resolve!: (allowed: boolean) => void;
    guard.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    fireEvent.click(screen.getByRole("button", { name: "策略台" }));
    guard.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "我的交易室" }));
    await act(async () => { resolve(true); });
    expect(screen.getByText("recall editor")).toBeInTheDocument();
    expect(guard).toHaveBeenCalledTimes(3);
  });
});
