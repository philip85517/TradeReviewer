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
import type { ReviewDashboardProps } from "./dashboard/review-dashboard";
import type { RecallWorkspaceProps } from "./recall/recall-workspace";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import { reviewState } from "../lib/reviews/review-queue";
import { TradeReviewWorkspace } from "./trade-review-workspace";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import { buildTradeEpisodes } from "../lib/trades/episodes";

type DialogProps = Parameters<typeof StockDataDialog>[0];
const harness = vi.hoisted(() => ({ fetch: vi.fn(), props: null as RecallWorkspaceProps | null, dashboard: null as ReviewDashboardProps | null, revise: null as null | DialogProps["onRevise"], verify: null as null | (() => Promise<boolean>) }));
vi.mock("./review/stock-data-dialog", () => ({ StockDataDialog: (props: DialogProps) => { harness.revise = props.onRevise; return <div>revision dialog</div>; } }));
vi.mock("../lib/reviews/episode-identity-verifier", () => ({ createEpisodeIdentityVerifier: () => ({ prepare: async () => {}, verify: async () => harness.verify ? harness.verify() : true, dispose: () => {} }) }));
vi.mock("../lib/recall/summary-client", () => ({ fetchRecallReviewSummaries: () => harness.fetch() }));
vi.mock("./dashboard/review-dashboard", () => ({ ReviewDashboard: (props: ReviewDashboardProps) => {
  harness.dashboard = props;
  const rows = props.entries.flatMap(entry => entry.episodes);
  return <div><output data-testid="pending-count">{rows.filter(row => reviewState(row) === "pending").length}</output><button onClick={() => { const item = rows[0]; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open pending</button><button onClick={() => { const item = rows.find(row => row.episode.instrument.id === "US:B")!; props.onOpenInReview(item.episode.instrument.id, item.episode.id); }}>open B</button></div>;
} }));
vi.mock("./recall/recall-workspace", () => ({ RecallWorkspace: (props: RecallWorkspaceProps) => { harness.props = props; return <div>recall editor{props.headerActions}</div>; } }));
vi.mock("../lib/instruments/resolve-service", async original => ({ ...await original<typeof import("../lib/instruments/resolve-service")>(), refreshInstrumentMetadata: vi.fn().mockResolvedValue(undefined) }));
const frame: DemoReplayFrame = { cursorIndex: 0, cursor: "2026-09-18T14:30:00Z", candles15m: [{ time: "2026-09-18T14:30:00Z", open: 10, high: 11, low: 9, close: 10, volume: 100 }], executions: [], canGoBack: false, canGoForward: false };
const executions: TradeExecution[] = ["A", "B"].flatMap(symbol => ["buy", "sell"].map((side, index): TradeExecution => ({ id: `${symbol}-${side}`, source: { platform: "futu", row: index }, accountId: "account", accountLabel: "account", instrument: { id: `US:${symbol}`, symbol, name: symbol, market: "US", currency: "USD" }, side: side as "buy" | "sell", executedAt: `2026-09-18T${index ? "15" : "14"}:30:00Z`, quantity: "1", price: index ? "11" : "10", fee: "0" })));
async function mount() {
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={createLegacySqliteClient()} />);
  await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent(/^[12]$/));
  await waitFor(() => expect(harness.fetch).toHaveBeenCalled());
}
beforeEach(async () => {
  cleanup(); vi.clearAllMocks(); harness.props = null; harness.verify = null;
  await new Promise<void>((resolve,reject) => { const req = indexedDB.deleteDatabase("trade-reviewer"); req.onsuccess=()=>resolve(); req.onerror=()=>reject(req.error); });
  saveImportedExecutions(executions);
  harness.fetch.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const marketHarness = vi.hoisted(() => ({ scheduler: null as import("../lib/market/home-market-read-scheduler").HomeMarketReadScheduler | null }));
vi.mock("../lib/market/home-market-read-scheduler", async original => { const actual = await original<typeof import("../lib/market/home-market-read-scheduler")>(); return {...actual, createHomeMarketReadScheduler: (...args: Parameters<typeof actual.createHomeMarketReadScheduler>) => { const scheduler=actual.createHomeMarketReadScheduler(...args);marketHarness.scheduler=scheduler;return scheduler; }} });
describe('revision background pause workspace', () => {
 it.each(['success','post-failure','refresh-failure','unmount'])('releases its pause on %s',async mode=>{
  const client=createLegacySqliteClient();const read=client.getBootstrap;let failRefresh=false;
  client.getBootstrap=async()=>{if(failRefresh)throw Error('refresh failed');return read()};
  const mounted=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client}/>);
  await waitFor(()=>expect(screen.getByTestId('pending-count')).toHaveTextContent(/^[12]$/));
  fireEvent.click(screen.getByRole('button',{name:'open pending'}));await screen.findByText('recall editor');
  fireEvent.click(screen.getByRole('button',{name:'检查/修复数据'}));await screen.findByText('revision dialog');
  let resolvePost!: (value:TradeRevisionDeltaResult)=>void; let rejectPost!: (reason:Error)=>void;
  const post=new Promise<TradeRevisionDeltaResult>((resolve,reject)=>{resolvePost=resolve;rejectPost=reject});
  vi.spyOn(tradeRepairClient,'reviseChanges').mockReturnValue(post);
  const request={id:'revision',instrumentId:'US:A',accountId:'account',reason:'fee',changes:[{before:executions[0],after:{...executions[0],fee:'1'}}]};
  let operation!:ReturnType<DialogProps["onRevise"]>;act(()=>{operation=harness.revise!(request)});
  const scheduler=marketHarness.scheduler!;let started=false;
  const pending=scheduler.read('test-background',async()=>{started=true;return 'done'});void pending.catch(()=>{});
  await Promise.resolve();expect(started).toBe(false);
  const interactive=scheduler.read('test-interactive',async()=>42,undefined,'interactive');await expect(interactive).resolves.toBe(42);
  if(mode==='unmount'){ mounted.unmount(); await expect(pending).rejects.toMatchObject({name:'AbortError'}); }
  failRefresh=mode==='refresh-failure';
  if(mode==='post-failure')rejectPost(Error('post failed'));else resolvePost({revision:{...request,recordedAt:'2026-09-18T00:00:00Z'},upserts:[request.changes[0].after],removedIds:[]});
  let settled=false;let outcome:unknown;void operation.then(value=>{settled=true;outcome=value},error=>{settled=true;outcome=error});
  await waitFor(()=>expect(settled).toBe(true));
  if(mode==='post-failure')expect(outcome).toBeInstanceOf(Error);
  if(mode==='refresh-failure')expect(outcome).toEqual({kind:'verification-failed'});
  if(mode!=='unmount'){await expect(pending).resolves.toBe('done');expect(started).toBe(true)} else expect(started).toBe(false);
 });
});
