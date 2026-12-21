import { useLayoutEffect } from "react";
import type { InstrumentMetadataRead } from "../lib/storage/sqlite-contracts";
import type { TradeRevisionDeltaResult } from "../lib/storage/trade-revisions";
import type { StockDataDialog } from "./review/stock-data-dialog";
import * as publicationModule from "../lib/recall/evidence-publication";
import * as entryCache from "../lib/reviews/trade-library-entry-cache";
import * as tagCache from "../lib/insights/tag-suggestion-cache";
import * as derivedCache from "../lib/reviews/instrument-derived-cache";
import * as importedReplayHelpers from "../lib/replay/imported-replay";
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLegacySqliteClient } from "./test-support/legacy-sqlite-client";
import { saveImportedExecutions } from "../lib/storage/import-library";
import { createRecallDocument } from "../lib/recall/document";
import { summarizeRecallDocument } from "../lib/recall/summary";
import type { TradeExecution } from "../lib/trades/types";
import type { ReviewDashboardProps } from "./workspace/workspace-dashboard-contract";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import { sharedScopeV2StorageKey } from "../lib/reviews/shared-scope";
import { reviewState } from "../lib/reviews/review-queue";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import { buildTradeEpisodes } from "../lib/trades/episodes";

type DialogProps = Parameters<typeof StockDataDialog>[0];
const harness = vi.hoisted(() => ({ fetch: vi.fn(), props: null as RecallWorkspaceProps | null, dashboard: null as ReviewDashboardProps | null, revise: null as null | DialogProps["onRevise"] }));
vi.mock("./review/stock-data-dialog", () => ({ StockDataDialog: (props: DialogProps) => { harness.revise = props.onRevise; return <div>revision dialog</div>; } }));
vi.mock("../lib/recall/summary-client", () => ({ fetchRecallReviewSummaries: () => harness.fetch() }));
const DashboardProbe = (props: ReviewDashboardProps) => {
  useLayoutEffect(() => { harness.dashboard = props; }, [props]);
  const rows = props.entries.flatMap(entry => entry.episodes);
  return <div><output data-testid="pending-count">{rows.filter(row => reviewState(row) === "pending").length}</output><button onClick={() => { const item = rows[0]; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open pending</button><button onClick={() => { const item = rows.find(row => row.episode.instrument.id === "US:B")!; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open B</button></div>;
};
vi.mock("./recall/recall-workspace", () => ({ RecallWorkspace: (props: RecallWorkspaceProps) => { harness.props = props; return <div>recall editor{props.headerActions}</div>; } }));
vi.mock("../lib/instruments/resolve-service", async original => ({ ...await original<typeof import("../lib/instruments/resolve-service")>(), refreshInstrumentMetadata: vi.fn().mockResolvedValue(undefined) }));
const frame: DemoReplayFrame = { cursorIndex: 0, cursor: "2026-09-18T14:30:00Z", candles15m: [{ time: "2026-09-18T14:30:00Z", open: 10, high: 11, low: 9, close: 10, volume: 100 }], executions: [], canGoBack: false, canGoForward: false };
const executions: TradeExecution[] = ["A", "B"].flatMap(symbol => ["buy", "sell"].map((side, index): TradeExecution => ({ id: `${symbol}-${side}`, source: { platform: "futu", row: index }, accountId: "account", accountLabel: "account", instrument: { id: `US:${symbol}`, symbol, name: symbol, market: "US", currency: "USD" }, side: side as "buy" | "sell", executedAt: `2026-09-18T${index ? "15" : "14"}:30:00Z`, quantity: "1", price: index ? "11" : "10", fee: "0" })));
function reloadAndWait(): Promise<void> {
  const completion = harness.props!.reloadEvidence!();
  if (!completion) throw new Error("Workspace reload must expose its completion promise");
  return completion;
}
async function mount() {
  render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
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
afterEach(() => {
  cleanup();
  // A simulation selection from a revision must not enter the next fixture's live-only ledger.
  window.localStorage.removeItem(sharedScopeV2StorageKey());
  vi.unstubAllGlobals();
});
describe("Recall summary homepage bridge", () => {
  it.each(["unchanged", "alias-pending", "alias-failure"])("retains the latest scope after revision (%s)", async mode => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const simulated = executions.filter(e => e.instrument.id === "US:A").map(e => ({
      ...e, accountId: "sim-a", accountLabel: "模拟 A",
      source: { ...e.source, tradeNature: "simulation" as const, simulationRunId: "run-a" },
    }));
    let fee = "0";
    let releaseAlias!: (value: []) => void;
    const alias = vi.fn().mockResolvedValueOnce([]).mockImplementationOnce(() => mode === "alias-pending" ? new Promise<[]>(resolve => { releaseAlias = resolve; }) : mode === "alias-failure" ? Promise.reject(new Error("alias offline")) : Promise.resolve([])).mockResolvedValue([]);
    client.getBootstrap = async () => ({ ...await read(), executions: simulated.map(e => ({ ...e, fee })) });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client}
      legacyStateExporter={async () => null} activeAliasLoader={alias}
      homeLibraryEntry={{ market: "all", accounts: [], from: null, to: null }} />);
    await waitFor(() => expect(screen.getByLabelText("交易性质")).toHaveValue("live"));
    fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "simulation" } });
    await screen.findByRole("option", { name: "模拟 A" });
    fireEvent.change(screen.getByLabelText("共享账户"), { target: { value: "sim-a" } });
    fireEvent.change(screen.getByLabelText("共享模拟运行"), { target: { value: "run-a" } });
    await waitFor(() => expect(screen.getByLabelText("共享模拟运行")).toHaveValue("run-a"));
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
    await waitFor(() => expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);
    await screen.findByText("recall editor");
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" }));
    await screen.findByText("revision dialog");
    const revised = { ...simulated[0], fee: "1" };
    const request = { id: "revision", instrumentId: "US:A", accountId: "sim-a", reason: "fee", changes: [{ before: simulated[0], after: revised }] };
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async input => {
      fee = "1";
      return { revision: { ...input, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] };
    });
    let settled = false;
    act(() => { void harness.revise!(request).then(() => { settled = true; }); });
    if (mode === "alias-pending") {
      await waitFor(() => expect(releaseAlias).toBeDefined());
      fireEvent.click(screen.getByRole("button", { name: "交易库" }));
      fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
      await act(async () => releaseAlias([]));
    }
    await waitFor(() => expect(settled).toBe(true));
    if (mode === "alias-failure") {
      expect(screen.getByText(/账户范围恢复失败：alias offline/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "重试账户范围恢复" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "重试账户范围恢复" })).toBeNull());
      await waitFor(() => expect(alias).toHaveBeenCalledTimes(3));
    }
    if (mode !== "alias-pending") {
      expect(harness.props!.episode.executions[0].fee).toBe("1");
      fireEvent.click(screen.getByRole("button", { name: "交易库" }));
      expect(screen.getByLabelText("交易性质")).toHaveValue("simulation");
      expect(screen.getByLabelText("共享账户")).toHaveValue("sim-a");
      expect(screen.getByLabelText("共享模拟运行")).toHaveValue("run-a");
    } else expect(screen.getByLabelText("交易性质")).toHaveValue("live");
    write.mockRestore();
  });
  it.each(["resolve", "reject"])("settles revision when write %s arrives after unmount", async completion => {
    const client = createLegacySqliteClient();
    const read = vi.spyOn(client, "getBootstrap");
    const view = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const revised = { ...executions[0], fee: "2" };
    const request = { id: "revision", instrumentId: "US:A", accountId: "account", reason: "fee", changes: [{ before: executions[0], after: revised }] };
    let resolveWrite!: (value: TradeRevisionDeltaResult) => void, rejectWrite!: (error: Error) => void;
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(() => new Promise((resolve, reject) => { resolveWrite = resolve; rejectWrite = reject; }));
    let settled = false, outcome: unknown, error: unknown;
    act(() => { void harness.revise!(request).then(value => { outcome = value; settled = true; }, reason => { error = reason; settled = true; }); });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(publication.tokenFor(old)).toBeUndefined();
    view.unmount();
    const readsAtUnmount = read.mock.calls.length;
    if (completion === "resolve") resolveWrite({ revision: { ...request, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] });
    else rejectWrite(new Error("write failed"));
    await waitFor(() => expect(settled).toBe(true));
    if (completion === "resolve") expect(outcome).toEqual({ kind: "verification-failed" });
    else expect(error).toEqual(new Error("write failed"));
    expect(read).toHaveBeenCalledTimes(readsAtUnmount);
    write.mockRestore();
  });
  it("retains the displayed episode while revision authority is revoked", async () => {
    const client = createLegacySqliteClient();
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open B")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    const oldEntries = harness.dashboard!.entries;
    const build = vi.spyOn(derivedCache, "buildCachedInstrumentSummaries");
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const revised = { ...executions[2], fee: "2" };
    const request = { id: "revision", instrumentId: "US:B", accountId: "account", reason: "fee", changes: [{ before: executions[2], after: revised }] };
    let rejectWrite!: (error: Error) => void;
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(() => new Promise((_, reject) => { rejectWrite = reject; }));
    act(() => { void harness.revise!(request).catch(() => {}); });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(harness.props!.evidencePublication).toBeUndefined());
    expect(publication.tokenFor(old)).toBeUndefined();
    expect(harness.props!.episode).toBe(old);
    expect(harness.dashboard!.entries).toBe(oldEntries);
    expect(build).not.toHaveBeenCalled();
    await act(async () => { rejectWrite(new Error("failed")); });
    build.mockRestore(); write.mockRestore();
  });
  it("reuses the unaffected library entry after revision delta", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const entries = vi.spyOn(entryCache, "buildCachedTradeLibraryEntries");
    let committed = false;
    client.getBootstrap = async () => ({
      ...await read(),
      executions: executions.map(e => committed && e.id === "B-buy" ? { ...e, fee: "2" } : e),
    });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open B")); await screen.findByText("recall editor");
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const previous = entries.mock.results.at(-1);
    if (previous?.type !== "return") throw new Error("Missing initial library projection");
    const [, , candles, statuses, reviews, summaries, , projections] = entries.mock.calls.at(-1)!;
    const entryA = harness.dashboard!.entries.find(entry => entry.instrument.id === "US:A")!;
    const entryB = harness.dashboard!.entries.find(entry => entry.instrument.id === "US:B")!;
    const revised = { ...executions[2], fee: "2" };
    const request = { id: "revision", instrumentId: "US:B", accountId: "account", reason: "fee", changes: [{ before: executions[2], after: revised }] };
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async () => { committed = true; return { revision: { ...request, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] }; });
    let settled = false; act(() => { void harness.revise!(request).then(() => { settled = true; }); });
    expect(harness.dashboard!.entries.find(entry => entry.instrument.id === "US:A")).toBe(entryA);
    await waitFor(() => expect(write).toHaveBeenCalledWith(request));
    await waitFor(() => expect(harness.props!.episode.executions[0].fee).toBe("2"));
    // A full read can replace both review maps. Isolate the instrument delta
    // against the prior inputs before checking the live reloaded dashboard.
    const [, updated, , , , , publication] = entries.mock.calls.at(-1)!;
    const delta = entryCache.buildCachedTradeLibraryEntries(previous.value.cache, updated, candles, statuses, reviews, summaries, publication, projections);
    expect(delta.entries.find(entry => entry.instrument.id === "US:A")).toBe(entryA);
    expect(delta.entries.find(entry => entry.instrument.id === "US:B")).not.toBe(entryB);
    expect(harness.dashboard!.entries.find(entry => entry.instrument.id === "US:A")?.episodes[0].episode).toBe(entryA.episodes[0].episode);
    expect(harness.dashboard!.entries.find(entry => entry.instrument.id === "US:B")).not.toBe(entryB);
    await waitFor(() => expect(settled).toBe(true));
    entries.mockRestore(); write.mockRestore();
  });
  it("preserves unchanged summary facts and episodes through full revision reload", async () => {
    const client = createLegacySqliteClient(); const read = client.getBootstrap; let version = 1;
    let release!: () => void;
    client.getBootstrap = async () => {
      if (version === 2) await new Promise<void>(resolve => { release = resolve; });
      const value = { ...await read(), executions: executions.map((e, i) => ({ ...e, fee: i === 0 && version === 2 ? "2" : e.fee })), recallEvidenceTokens: ["US:A", "US:B"].map(instrument => ({ account: "account", instrument, instance: "test", rule: "test", version })) };
      return JSON.parse(JSON.stringify(value));
    };
    const publications = vi.spyOn(publicationModule, "createFullRecallEvidencePublication");
    const tags = vi.spyOn(tagCache, "buildCachedTagSuggestions");
    const entries = vi.spyOn(entryCache, "buildCachedTradeLibraryEntries");
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const oldEpisode = harness.props!.episode, oldPub = harness.props!.evidencePublication!;
    expect(oldPub.tokenFor(oldEpisode)?.version).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const revised = { ...executions[0], fee: "2" };
    const request = { id: "revision", instrumentId: "US:A", accountId: "account", reason: "fee", changes: [{ before: executions[0], after: revised }] };
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async () => { version = 2; return { revision: { ...request, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] }; });
    let settled = false; act(() => { void harness.revise!(request).then(() => { settled = true; }); });
    await waitFor(() => expect(release).toBeDefined());
    expect(settled).toBe(false);
    expect(harness.props!.episode).toBe(oldEpisode);
    expect(oldPub.tokenFor(oldEpisode)).toBeUndefined();
    const retainedSummaryB = oldPub.displaySnapshot.summaries.find(s => s.instrument.id === "US:B")!;
    const retainedEntryB = harness.dashboard!.entries.find(e => e.instrument.id === "US:B")!;
    const tagsBefore = tags.mock.results.length;
    const retainedArgs = entries.mock.calls.at(-1)!;
    const retainedCachedB = entries.mock.results.at(-1)!.value.cache.byInstrument.get("US:B")!;
    act(() => { release(); });
    await waitFor(() => expect(settled).toBe(true));
    await waitFor(() => expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2));
    const newPub = harness.props!.evidencePublication!;
    const reloadSummaryB = newPub.summaries.find(s => s.instrument.id === "US:B")!;
    const reloadEntryB = harness.dashboard!.entries.find(e => e.instrument.id === "US:B")!;
    const tagCalls = tags.mock.results.slice(tagsBefore).map(r => r.value.recomputedEntryCount);
    const reloadArgs = entries.mock.calls.at(-1)!;
    const reloadCachedB = entries.mock.results.at(-1)!.value.cache.byInstrument.get("US:B")!;
    console.log("RELOAD_DIAGNOSTIC", JSON.stringify({summarySame:retainedSummaryB===reloadSummaryB,summaryEqual:JSON.stringify(retainedSummaryB)===JSON.stringify(reloadSummaryB),entrySame:retainedEntryB===reloadEntryB,entryEqual:JSON.stringify(retainedEntryB)===JSON.stringify(reloadEntryB),tagRecomputed:tagCalls,oldToken:oldPub.tokenFor(oldEpisode) ?? null,newTokenVersion:newPub.tokenFor(harness.props!.episode)?.version,fee:harness.props!.episode.executions[0].fee,publicationCount:publications.mock.results.length, reviewMapSame:retainedArgs[4]===reloadArgs[4], reviewMapEqual:JSON.stringify(retainedArgs[4])===JSON.stringify(reloadArgs[4]), recallMapSame:retainedArgs[5]===reloadArgs[5], candlesMapSame:retainedArgs[2]===reloadArgs[2], statusesMapSame:retainedArgs[3]===reloadArgs[3], candlesBSame:retainedArgs[2]["US:B"]===reloadArgs[2]["US:B"], statusBSame:retainedArgs[3]["US:B"]===reloadArgs[3]["US:B"], overlaySummaryBSame:retainedArgs[1].find(x=>x.instrument.id==="US:B")===reloadArgs[1].find(x=>x.instrument.id==="US:B"), cachePriorBPresent:reloadArgs[0]?.byInstrument.has("US:B"), factsPresent:!!retainedCachedB.facts && !!reloadCachedB.facts, factsSame:retainedCachedB.facts===reloadCachedB.facts, rawSummarySame:retainedCachedB.rawSummary===reloadCachedB.rawSummary, episodeBSame:retainedEntryB.episodes[0]?.episode===reloadEntryB.episodes[0]?.episode}));
    expect(harness.props!.episode.executions[0].fee).toBe("2");
    expect(oldPub.tokenFor(oldEpisode)).toBeUndefined();
    expect(newPub.tokenFor(harness.props!.episode)?.version).toBe(2);
    expect(reloadSummaryB).toBe(retainedSummaryB);
    expect(reloadCachedB.rawSummary).toBe(retainedCachedB.rawSummary);
    expect(reloadCachedB.facts).toBe(retainedCachedB.facts);
    expect(reloadEntryB.episodes[0]?.episode).toBe(retainedEntryB.episodes[0]?.episode);
    expect(tagCalls.reduce((a,b)=>a+b,0)).toBeLessThan(2);
    expect(newPub.tokenFor(oldEpisode)).toBeUndefined();
    expect(newPub.tokenFor(retainedEntryB.episodes[0].episode)).toBeUndefined();
    write.mockRestore(); publications.mockRestore(); tags.mockRestore(); entries.mockRestore();
  });
  it("revokes revision authority before the write and reloads its committed member", async () => {
    const client = createLegacySqliteClient(); const read = client.getBootstrap;
    let version = 1;
    client.getBootstrap = async () => ({ ...await read(), executions: executions.map(e => ({ ...e, fee: String(version) })), recallEvidenceTokens: ["US:A", "US:B"].map(instrument => ({ account: "account", instrument, instance: "test", rule: "test", version })) });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open B")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const revised = { ...executions[2], fee: "2" };
    const request = { id: "revision", instrumentId: "US:B", accountId: "account", reason: "fee", changes: [{ before: executions[2], after: revised }] };
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async input => {
      expect(publication.tokenFor(old)).toBeUndefined(); version = 2;
      return { revision: { ...input, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] };
    });
    let pending!: Promise<unknown>;
    act(() => { pending = harness.revise!(request); });
    await waitFor(() => expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2));
    await act(async () => { await pending; });
    expect(write).toHaveBeenCalledTimes(1);
    expect(harness.props!.episode.id).toBe(old.id);
    expect(harness.props!.episode.executions[0].fee).toBe("2");
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2);
    write.mockRestore();
  });
  it.each(["write", "reload"])("keeps revision authority revoked on %s failure", async failure => {
    const client = createLegacySqliteClient(); const read = client.getBootstrap; let failRead = false;
    client.getBootstrap = async () => { if (failRead) throw new Error("offline"); return { ...await read(), recallEvidenceTokens: [{ account: "account", instrument: "US:A", instance: "test", rule: "test", version: 1 }] }; };
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" })); await screen.findByText("revision dialog");
    const revised = { ...executions[0], fee: "2" };
    const request = { id: "revision", instrumentId: "US:A", accountId: "account", reason: "fee", changes: [{ before: executions[0], after: revised }] };
    const write = vi.spyOn(tradeRepairClient, "reviseChanges").mockImplementation(async input => {
      expect(publication.tokenFor(old)).toBeUndefined();
      if (failure === "write") throw new Error("write failed");
      failRead = true; return { revision: { ...input, recordedAt: "2026-09-18T00:00:00Z" }, upserts: [revised], removedIds: [] };
    });
    let settled = false; let outcome: unknown; let error: unknown;
    act(() => { void harness.revise!(request).then(value => { outcome = value; settled = true; }, reason => { error = reason; settled = true; }); });
    await waitFor(() => expect(settled).toBe(true));
    expect(write).toHaveBeenCalledTimes(1);
    expect(publication.tokenFor(old)).toBeUndefined();
    if (failure === "write") expect(error).toEqual(new Error("write failed"));
    else expect(outcome).toEqual({ kind: "verification-failed" });
    write.mockRestore();
  });
  it("revokes the old member synchronously and publishes the changed authoritative member on reload", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const putState = vi.spyOn(client, "putReviewState");
    const marketRead = vi.spyOn(client, "getMarketData");
    const episodeId = buildTradeEpisodes(executions.filter(e => e.instrument.id === "US:B"))[0].id;
    const cursor = "2026-09-18T14:45:00Z";
    const drawing = { id: "draft", version: 2 as const, episodeId, name: "draft", tool: "price-label" as const, anchors: [{ time: cursor, price: 10 }], style: { color: "#fff", lineWidth: 1, opacity: 1 }, hidden: false, locked: false, visibleOn: "all" as const, stage: "pre-trade" as const, createdAtCursor: cursor, zIndex: 0, text: "draft" };
    let version = 1;
    client.getBootstrap = async () => ({ ...await read(), reviewStates: version === 1 ? [{ version: 2, episodeId, replayCursor: cursor, timeframe: "1D", activePanelTab: "notes", drawings: [drawing] }] : [], executions: executions.map(e => ({ ...e, fee: String(version) })), recallEvidenceTokens: ["US:A", "US:B"].map(instrument => ({ account: "account", instrument, instance: "test", rule: "test", version })) });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open B"));
    await screen.findByText("recall editor");
    expect(putState).not.toHaveBeenCalled();
    const old = harness.props!.episode;
    expect(old.instrument.id).toBe("US:B");
    const publication = harness.props!.evidencePublication!;
    expect(publication.tokenFor(old)).toBeDefined();
    expect(harness.props!.initialDrawings).toEqual([drawing]);
    act(() => harness.props!.onTimeframeChange!("1h"));
    await waitFor(() => expect(putState).toHaveBeenLastCalledWith(expect.objectContaining({ episodeId, replayCursor: cursor, timeframe: "1h", activePanelTab: "notes", drawings: [drawing] })));
    const dailyReads = marketRead.mock.calls.filter(([input]) => input.instrumentId === "US:B" && input.dailyOnly).length;
    const originalReplay = importedReplayHelpers.createImportedReplay;
    const replaySpy = vi.spyOn(importedReplayHelpers, "createImportedReplay");
    version = 2;
    let pending!: Promise<void>;
    act(() => { pending = reloadAndWait(); expect(publication.tokenFor(old)).toBeUndefined(); });
    await act(async () => { await pending; });
    expect(harness.props!.episode.id).toBe(old.id);
    expect(harness.props!.episode.executions[0].fee).toBe("2");
    const changedCall = replaySpy.mock.calls.find(([input]) => input.executions.some(e => e.id === "B-buy" && e.fee === "2"));
    expect(changedCall).toBeDefined();
    const changedIndex = replaySpy.mock.calls.indexOf(changedCall!);
    const actual = replaySpy.mock.results[changedIndex].value;
    const expected = originalReplay(changedCall![0]);
    expect(actual.currentCursor).toBe(expected.currentCursor);
    expect(actual.nextExecution()).toBe(expected.nextExecution());
    expect(actual.currentCursor).toBe("");
    replaySpy.mockRestore();
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2);
    expect(harness.props!.initialDrawings).toEqual([drawing]);
    expect(putState).toHaveBeenLastCalledWith(expect.objectContaining({ episodeId, replayCursor: cursor, timeframe: "1h", activePanelTab: "notes", drawings: [drawing] }));
    expect(putState).toHaveBeenCalledTimes(1);
    act(() => harness.props!.onTimeframeChange!("1D"));
    await waitFor(() => expect(putState).toHaveBeenLastCalledWith(expect.objectContaining({ episodeId, replayCursor: cursor, timeframe: "1D", drawings: [drawing] })));
    expect(putState).toHaveBeenCalledTimes(2);
    expect(marketRead.mock.calls.filter(([input]) => input.instrumentId === "US:B" && input.dailyOnly)).toHaveLength(dailyReads);
  });

  it("uses safe current values when a real review has no saved parent state", async () => {
    const client = createLegacySqliteClient();
    const putState = vi.spyOn(client, "putReviewState");
    const read = client.getBootstrap;
    client.getBootstrap = async () => ({ ...await read(), reviewStates: [] });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open B"));
    await screen.findByText("recall editor");
    expect(putState).not.toHaveBeenCalled();
    let rejectWrite!: (reason: unknown) => void;
    putState.mockImplementationOnce(() => new Promise((_, reject) => { rejectWrite = reject; }));
    act(() => harness.props!.onTimeframeChange!("1h"));
    await waitFor(() => expect(putState).toHaveBeenCalledTimes(1));
    expect(putState).toHaveBeenLastCalledWith(expect.objectContaining({ episodeId: harness.props!.episode.id, timeframe: "1h", replayCursor: expect.any(String), activePanelTab: "notes", drawings: [] }));
    const id = harness.props!.episode.id;
    const mirror = () => harness.props!.reviewStateSave!;
    expect(mirror().pending).toBe(true);
    const waiting = mirror().wait(id);
    await act(async () => {
      rejectWrite(Object.assign(new Error("Unavailable"), { status: 503 }));
      expect(await waiting).toBe(false);
    });
    expect(mirror().error).toBe("服务暂不可用（503）");
    expect(await mirror().wait(id)).toBe(false);
    expect(putState).toHaveBeenCalledTimes(1);
    await act(async () => {
      mirror().retry();
      expect(await mirror().wait(id)).toBe(true);
    });
    expect(mirror().error).toBeUndefined();
    expect(putState).toHaveBeenCalledTimes(2);
    expect(putState.mock.calls[1]).toEqual(putState.mock.calls[0]);
  });

  it("rejects a delayed metadata refresh after authoritative inventory and facts reload", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const oldName = { name: "旧名称", locale: "zh-CN" as const, source: "nasdaq", resolvedAt: "2026-09-12T00:00:00Z" };
    const newName = { ...oldName, name: "新名称", resolvedAt: "2026-11-30T00:00:00Z" };
    let version = 1;
    const newer = { id: "US:C", symbol: "C", name: "Current C", market: "US" as const, currency: "USD" };
    client.getBootstrap = vi.fn(async () => {
      const base = await read();
      return { ...base, instruments: version === 1 ? base.instruments : [...base.instruments.map(row => row.id === "US:A" ? { ...row, name: "Current A", localizedName: newName } : row), newer], executions: version === 1 ? executions : [...executions.map(e => ({ ...e, fee: "2" })), { ...executions[0], id: "C-buy", instrument: newer }], recallEvidenceTokens: ["US:A", "US:B", "US:C"].map(instrument => ({ account: "account", instrument, instance: "test", rule: "test", version })) };
    });
    let release!: (value: InstrumentMetadataRead) => void;
    let metadataSignal: AbortSignal | undefined;
    client.getInstrumentMetadata = vi.fn((_ids: string[], signal?: AbortSignal) => { metadataSignal = signal; return new Promise<InstrumentMetadataRead>(resolve => { release = resolve; }); });
    client.putInstrumentMetadata = vi.fn().mockResolvedValue({ ok: true });
    const view = render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    await waitFor(() => expect(client.getInstrumentMetadata).toHaveBeenCalledTimes(1));
    version = 2;
    let pending!: Promise<void>;
    act(() => { pending = reloadAndWait(); });
    await act(async () => { await pending; });
    expect(harness.props!.episode.executions[0].fee).toBe("2");
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2);
    expect(metadataSignal?.aborted).toBe(false);
    const nameBeforeLate = harness.props!.instrument.name;
    await act(async () => { release({ instruments: [{ ...executions[0].instrument, localizedName: oldName }] }); });
    expect(harness.props!.instrument.name).toBe(nameBeforeLate);
    expect(harness.props!.instrument.localizedName).toEqual(newName);
    expect(harness.props!.episode.executions[0].fee).toBe("2");
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2);
    expect(harness.props!.evidencePublication?.summaries.map(entry => entry.instrument.id)).toContain("US:C");
    view.unmount();
    expect(metadataSignal?.aborted).toBe(true);
  });
  it("keeps the old member untrusted when reload fails", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    let fail = false;
    client.getBootstrap = async () => { if (fail) throw new Error("offline"); return { ...await read(), recallEvidenceTokens: [{ account: "account", instrument: "US:A", instance: "test", rule: "test", version: 1 }] }; };
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    fail = true;
    let pending!: Promise<void>;
    act(() => { pending = reloadAndWait(); });
    await act(async () => { await expect(pending).rejects.toThrow("offline"); });
    expect(publication.tokenFor(old)).toBeUndefined();
  });
  it("ignores a superseded read that returns after the later reload", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    let armed = false;
    const releases: Array<(value: Awaited<ReturnType<typeof read>>) => void> = [];
    client.getBootstrap = async () => {
      const value = await read();
      return armed ? new Promise(resolve => { releases.push(resolve); }) : { ...value, recallEvidenceTokens: [{ account: "account", instrument: "US:A", instance: "test", rule: "test", version: 1 }] };
    };
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
    const base = await read();
    armed = true;
    let first!: Promise<void>, second!: Promise<void>, firstSettled = false, secondSettled = false;
    act(() => { first = reloadAndWait(); first.then(() => { firstSettled = true; }); });
    await waitFor(() => expect(releases).toHaveLength(1));
    act(() => { second = reloadAndWait(); second.then(() => { secondSettled = true; }); });
    await waitFor(() => expect(releases.length).toBeGreaterThanOrEqual(2));
    await act(async () => { releases[0]({ ...base, executions: executions.map(e => ({ ...e, fee: "2" })) }); });
    expect(firstSettled).toBe(false); expect(secondSettled).toBe(false);
    expect(publication.tokenFor(old)).toBeUndefined();
    expect(harness.props!.episode.executions[0].fee).toBe("0");
    await act(async () => { releases[1]({ ...base, executions: executions.map(e => ({ ...e, fee: "3" })), recallEvidenceTokens: [{ account: "account", instrument: "US:A", instance: "test", rule: "test", version: 3 }] }); });
    await act(async () => { await Promise.all([first, second]); });
    expect(firstSettled).toBe(true);
    expect(secondSettled).toBe(true);
    expect(harness.props!.episode.executions[0].fee).toBe("3");
  });
  it("passes the actual authoritative full publication member to Recall", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const token = { account: "account", instrument: "US:A", instance: "test", rule: "test", version: 1 };
    client.getBootstrap = async () => ({ ...await read(), recallEvidenceTokens: [token] });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    fireEvent.click(screen.getByText("open pending"));
    await screen.findByText("recall editor");
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)).toEqual(token);
    expect(harness.props!.episodes).toContain(harness.props!.episode);
  });
  it("passes scoped evidence episodes instead of rebuilding the clipped bootstrap", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const marketRead = vi.spyOn(client, "getMarketData");
    const token = { account: "account", instrument: "US:A", instance: "test", rule: "test", version: 2 };
    const raw = executions.map(e => ({ ...e, source: { ...e.source, tradeNature: "live" as const } }));
    const effective = raw.filter(e => e.instrument.id === "US:A").map(e => ({ ...e, fee: "7", source: { ...e.source, historyIncomplete: ["statement"] } }));
    const scopedEpisodes = buildTradeEpisodes(effective);
    let completeFull!: (bootstrap: Awaited<ReturnType<typeof read>>) => void;
    client.getBootstrap = () => new Promise(resolve => { completeFull = resolve; });
    client.getLibraryScope = async scope => ({ scope, revision: "test", effectiveExecutions: effective, evidenceEpisodes: scopedEpisodes, bootstrap: { ...await read(), executions: raw.filter(e => e.instrument.id === "US:A"), recallEvidenceTokens: [token] }, accountDirectory: [{ id: "account", label: "account", natures: ["live"] }], accountAliases: [], recallSummaries: [] });
    render(<TradeReviewWorkspace Dashboard={DashboardProbe} initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async () => null} activeAliasLoader={async () => []} homeLibraryEntry={{ market: "all", accounts: ["account"], from: null, to: null, instrumentId: "US:A", returnTo: "/home", notice: "" }} />);
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
    await waitFor(() => expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);
    expect(screen.queryByText(/该交易回合已变化/)).toBeNull();
    await screen.findByText("recall editor");
    expect(harness.props!.episode).toBe(scopedEpisodes[0]);
    expect(harness.props!.episode.executions[0].fee).toBe("7");
    expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)).toEqual(token);
    const dailyReads = marketRead.mock.calls.filter(([input]) => input.instrumentId === "US:A" && input.dailyOnly).length;
    expect(dailyReads).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "分析" }));
    await waitFor(() => expect(completeFull).toBeDefined());
    await act(async () => completeFull({ ...await read(), executions: raw }));
    await waitFor(() => expect(screen.queryByText(/正在读取完整交易库/)).not.toBeInTheDocument());
    expect(marketRead.mock.calls.filter(([input]) => input.instrumentId === "US:A" && input.dailyOnly)).toHaveLength(dailyReads);
  });
  it("waits for the save guard while upgrading scoped review data and requires reselect after a stale round", async () => {
    const client = createLegacySqliteClient();
    const read = client.getBootstrap;
    const raw = executions.map(e => ({ ...e, source: { ...e.source, tradeNature: "live" as const } }));
    const scopedExecutions = raw.filter(e => e.instrument.id === "US:A");
    const scopedEpisodes = buildTradeEpisodes(scopedExecutions);
    let releaseGuard!: (allowed: boolean) => void;
    client.getLibraryScope = async scope => ({
      scope,
      revision: "test",
      effectiveExecutions: scopedExecutions,
      evidenceEpisodes: scopedEpisodes,
      bootstrap: { ...await read(), executions: scopedExecutions },
      accountDirectory: [{ id: "account", label: "account", natures: ["live"] }],
      accountAliases: [],
      recallSummaries: [],
    });
    client.getBootstrap = vi.fn(async () => {
      const changed = raw.map(e => e.id === "A-buy"
        ? { ...e, executedAt: "2026-09-18T13:30:00Z" }
        : e);
      return { ...await read(), executions: changed };
    });
    render(<TradeReviewWorkspace
      Dashboard={DashboardProbe}
      initialFrame={frame}
      showDemo={false}
      storageClient={client}
      legacyStateExporter={async () => null}
      activeAliasLoader={async () => []}
      homeLibraryEntry={{ market: "all", accounts: ["account"], from: null, to: null, instrumentId: "US:A", returnTo: "/home", notice: "" }}
    />);
    await waitFor(() => expect(document.querySelector(".library-stock-row")).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);
    await waitFor(() => expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);
    await screen.findByText("recall editor");
    const oldEpisode = harness.props!.episode;
    const guard = vi.fn(async () => true).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { releaseGuard = resolve; }),
    );
    act(() => harness.props!.onLeaveGuardChange!(guard));

    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" }));
    await waitFor(() => expect(guard).toHaveBeenCalledTimes(1));
    expect(client.getBootstrap).toHaveBeenCalledTimes(1);
    expect(screen.getByText("recall editor")).toBeInTheDocument();
    expect(screen.queryByText("revision dialog")).toBeNull();

    await act(async () => releaseGuard(false));
    expect(screen.queryByText(/正在恢复账户范围/)).toBeNull();
    expect(screen.getByText("recall editor")).toBeInTheDocument();
    expect(harness.props!.episode.id).toBe(oldEpisode.id);
    expect(screen.queryByText("revision dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "检查/修复数据" }));
    await screen.findByText(/原交易回合已变化/);
    expect(client.getBootstrap).toHaveBeenCalledTimes(2);
    expect(guard).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("recall editor")).toBeNull();
    expect(screen.queryByText("revision dialog")).toBeNull();
  });
  it("uses only successful saved status, keeps drafts pending and restores persisted completion on remount", async () => {
    await mount();
    expect(screen.getByTestId("pending-count")).toHaveTextContent("2");
    fireEvent.click(screen.getByText("open pending"));
    await screen.findByText("recall editor");
    const doc = createRecallDocument(harness.props!.episode, "2026-09-25T12:00:00Z");
    fireEvent.click(screen.getByRole("button", { name: "返回我的交易室" }));
    // Failed saves never emit onSaved; returning alone must not manufacture completion.
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    for (const status of ["in-progress", "needs-confirmation"] as const) {
      harness.props!.onSaved?.({ ...doc, status });
      await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
    }
    const saved = { ...doc, status: "completed" as const, completedAt: doc.updatedAt };
    harness.props!.onSaved?.(saved);
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("1"));
    cleanup(); harness.fetch.mockResolvedValue([summarizeRecallDocument(saved)]);
    await mount();
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("1"));
  });
  it("quietly tolerates unavailable summaries and preserves saved state on failed dashboard refresh", async () => {
    harness.fetch.mockRejectedValue(new Error("offline"));
    await mount();
    expect(screen.getByTestId("pending-count")).toHaveTextContent("2");
    fireEvent.click(screen.getByText("open pending")); await screen.findByText("recall editor");
    const saved = { ...createRecallDocument(harness.props!.episode, "2026-09-25T12:00:00Z"), status: "completed" as const };
    harness.props!.onSaved?.(saved);
    fireEvent.click(screen.getByRole("button", { name: "返回我的交易室" }));
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("1"));
    expect(screen.queryByText("offline")).not.toBeInTheDocument();
  });
  it("shares a pending dashboard read when leaving to review and preserves intervening saves", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof summarizeRecallDocument>[]>();
    harness.fetch.mockReturnValueOnce(pending.promise);
    await mount();
    fireEvent.click(screen.getByText("open pending"));
    await screen.findByText("recall editor");
    expect(harness.fetch).toHaveBeenCalledTimes(1);
    const draft = createRecallDocument(harness.props!.episode, "2026-09-25T12:00:00Z");
    await act(async () => {
      harness.props!.onSaved?.({ ...draft, status: "completed", completedAt: draft.updatedAt });
      pending.resolve([{ ...summarizeRecallDocument(draft), updatedAt: "2026-09-26T12:00:00Z" }]);
    });
    fireEvent.click(screen.getByRole("button", { name: "返回我的交易室" }));
    await waitFor(() => expect(harness.fetch).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("pending-count")).toHaveTextContent("1");
  });
  it("does not let a slow dashboard refresh overwrite a newly saved completion", async () => {
    await mount();
    fireEvent.click(screen.getByText("open pending"));
    await screen.findByText("recall editor");
    const draft = createRecallDocument(harness.props!.episode, "2026-09-25T12:00:00Z");
    let resolve!: (summaries: ReturnType<typeof summarizeRecallDocument>[]) => void;
    harness.fetch.mockImplementation(() => new Promise(done => { resolve = done; }));
    fireEvent.click(screen.getByRole("button", { name: "返回我的交易室" }));
    await waitFor(() => expect(resolve).toBeDefined());
    await act(async () => {
      harness.props!.onSaved?.({ ...draft, status: "completed", completedAt: draft.updatedAt });
      resolve([summarizeRecallDocument(draft)]);
    });
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("1"));
  });

});
