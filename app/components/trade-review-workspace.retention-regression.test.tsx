import type { StockDataDialog } from "./review/stock-data-dialog";
import * as sqliteHttp from "../lib/storage/sqlite-http-client";
import * as commitYield from "../lib/recall/publication-commit-yield";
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
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("revision display handoff retains revoked display during post and reload", async () => {
 const client=createLegacySqliteClient(), originalRead=client.getBootstrap;
 let committed=false, entered=false, releasePost!:()=>void, releaseRead!:()=>void;
 const postGate=new Promise<void>(r=>{releasePost=r}), readGate=new Promise<void>(r=>{releaseRead=r});
 vi.spyOn(client,"getBootstrap").mockImplementation(async()=>{if(committed){entered=true;await readGate;}return {...await originalRead(),executions:executions.map(e=>({...e,fee:e.id==="A-buy"&&committed?"1":e.fee})),recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:committed?2:1}]};});
 const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
 const old=harness.props!.episode, pub=harness.props!.evidencePublication!;
 fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...executions[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"account",reason:"fee",changes:[{before:executions[0],after:revised}]};
 vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>{await postGate;committed=true;return {revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]};});
 let result:unknown,done=false;act(()=>{void harness.revise!(request).then(v=>{result=v;done=true;});});
 await waitFor(()=>expect(pub.tokenFor(old)).toBeUndefined());expect(harness.props!.episode).toBe(old);
 await act(async()=>releasePost());await waitFor(()=>expect(entered).toBe(true));
 expect(done).toBe(false);expect(pub.tokenFor(old)).toBeUndefined();expect(harness.props!.episode,"BASELINE-RELOAD-IDENTITY").toBe(old);
 await act(async()=>releaseRead());await waitFor(()=>expect(done).toBe(true));expect(result).toBeUndefined();await waitFor(()=>expect(harness.props!.episode.executions[0].fee).toBe("1"));expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(2);view.unmount();
});
it("revision display handoff clears after authoritative read failure", async () => {
 const client=createLegacySqliteClient(), read=client.getBootstrap;let committed=false;
 client.getBootstrap=async()=>{if(committed)throw Error("offline");return {...await read(),recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:1}]};};
 render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
 const fallback=vi.spyOn(derivedCache,"buildCachedInstrumentSummaries");fallback.mockClear();
 const old=harness.props!.episode,pub=harness.props!.evidencePublication!;fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...executions[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"account",reason:"fee",changes:[{before:executions[0],after:revised}]};
 vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>{committed=true;return {revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]};});
 let done=false,result:unknown;act(()=>{void harness.revise!(request).then(v=>{result=v;done=true;});});await waitFor(()=>expect(done).toBe(true));
 expect(result).toEqual({kind:"verification-failed"});expect(pub.tokenFor(old)).toBeUndefined();await waitFor(()=>expect(fallback).toHaveBeenCalled());
});

it("authoritative revision follows newer overlapping reload and ignores late response", async () => {
 const client=createLegacySqliteClient(), read=client.getBootstrap; let armed=false;
 const releases:Array<(value:Awaited<ReturnType<typeof read>>)=>void>=[];
 client.getBootstrap=async()=>{const value=await read();return armed?new Promise(resolve=>releases.push(resolve)):{...value,recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:1}]}};
 render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
 const fallback=vi.spyOn(derivedCache,"buildCachedInstrumentSummaries");fallback.mockClear();
 const old=harness.props!.episode, publication=harness.props!.evidencePublication!, reload=harness.props!.reloadEvidence!;const base=await read();
 fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...executions[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"account",reason:"fee",changes:[{before:executions[0],after:revised}]};
 vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>{armed=true;return {revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]}});
 let settled=false,outcome:unknown;act(()=>{void harness.revise!(request).then(x=>{outcome=x;settled=true})});await waitFor(()=>expect(releases).toHaveLength(1));
 fallback.mockClear();let second!:void | Promise<void>;act(()=>{second=reload()});await waitFor(()=>expect(releases).toHaveLength(2));
 await waitFor(()=>expect(fallback).toHaveBeenCalled());expect(harness.props!.episode).not.toBe(old);expect(publication.tokenFor(old)).toBeUndefined();expect(settled).toBe(false);
 await act(async()=>{releases[1]({...base,executions:executions.map(e=>({...e,fee:"3"})),recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:3}]});await second});
 await waitFor(()=>expect(settled).toBe(true));expect(outcome).toBeUndefined();expect(harness.props!.episode.executions[0].fee).toBe("3");expect(harness.props!.evidencePublication?.tokenFor(harness.props!.episode)?.version).toBe(3);
 await act(async()=>releases[0]({...base,executions:executions.map(e=>({...e,fee:"1"}))}));
 expect(harness.props!.episode.executions[0].fee).toBe("3");expect(publication.tokenFor(old)).toBeUndefined();
});


it("revision display handoff exits old scope while reload is pending", async () => {
 const client=createLegacySqliteClient(),read=client.getBootstrap;let release!: (value:[])=>void;let entered=false;
 const simulated=executions.filter(e=>e.instrument.id==="US:A").map(e=>({...e,accountId:"sim-a",accountLabel:"模拟 A",source:{...e.source,tradeNature:"simulation" as const,simulationRunId:"run-a"}}));
 client.getBootstrap=async()=>({...await read(),executions:simulated,recallEvidenceTokens:[{account:"sim-a",instrument:"US:A",instance:"test",rule:"test",version:1}]});
 const alias=vi.fn().mockResolvedValueOnce([]).mockImplementationOnce(()=>{entered=true;return new Promise<[]>(resolve=>{release=resolve;});}).mockResolvedValue([]);
 render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={alias} homeLibraryEntry={{market:"all",accounts:[],from:null,to:null}} />);
 await waitFor(()=>expect(screen.getByLabelText("交易性质")).toHaveValue("live"));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"simulation"}});await screen.findByRole("option",{name:"模拟 A"});fireEvent.change(screen.getByLabelText("共享账户"),{target:{value:"sim-a"}});fireEvent.change(screen.getByLabelText("共享模拟运行"),{target:{value:"run-a"}});
 await waitFor(()=>expect(document.querySelector(".library-stock-row")).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);await waitFor(()=>expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);await screen.findByText("recall editor");
 const old=harness.props!.episode,publication=harness.props!.evidencePublication!;fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...simulated[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"sim-a",reason:"fee",changes:[{before:simulated[0],after:revised}]};vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>({revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]}));
 let settled=false;act(()=>{void harness.revise!(request).finally(()=>{settled=true;});});await waitFor(()=>expect(entered).toBe(true));expect(publication.tokenFor(old)).toBeUndefined();
 const fallback=vi.spyOn(derivedCache,"buildCachedInstrumentSummaries");fallback.mockClear();fireEvent.click(screen.getByRole("button",{name:"交易库"}));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"live"}});
 expect(screen.queryByText("recall editor")).not.toBeInTheDocument();expect(screen.getByLabelText("交易性质")).toHaveValue("live");await waitFor(()=>expect(fallback).toHaveBeenCalled());expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();expect(publication.tokenFor(old)).toBeUndefined();
 await act(async()=>release([]));await waitFor(()=>expect(settled).toBe(true));expect(screen.getByLabelText("交易性质")).toHaveValue("live");expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();
});


// Default HTTP boundary substitute: every bootstrap is a newly decoded plain graph.
function installHttpFixture(client:ReturnType<typeof createLegacySqliteClient>) {
 const read = client.getBootstrap;
 let instruments: Awaited<ReturnType<typeof read>>["instruments"] = [];
 client.getBootstrap = async () => {
   const snapshot = await read();
   instruments = snapshot.instruments;
   return structuredClone(snapshot);
 };
 if (!client.getLibraryScope) throw new Error("Expected a scoped library fixture");
 vi.spyOn(sqliteHttp,"createSqliteHttpClient").mockReturnValue({
   ...client,
   getLibraryScope: client.getLibraryScope,
   async getInstrumentMetadata(ids, signal) {
     signal?.throwIfAborted();
     return { instruments: structuredClone(instruments.filter(row => ids.includes(row.id))) };
   },
   async putInstrumentMetadata() { throw new Error("Unexpected metadata write in retention fixture"); },
 });
}
it.each(["beforeSummary","beforeAssembly"] as const)("prepared full publication revokes stale output on unmount at checkpoint %i", async (stop) => {
 const client=createLegacySqliteClient(),read=client.getBootstrap;let armed=false,release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve});
 let stage="";vi.spyOn(publicationModule,"yieldPublicationStage").mockImplementation(phase=>{if(armed)stage=phase;return armed && phase===stop?gate:Promise.resolve()});
 const build=vi.spyOn(publicationModule,"prepareOwnedFullRecallEvidencePublication");
 client.getBootstrap=async()=>({...await read(),recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:armed?2:1}]});
 installHttpFixture(client);const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 let result:Promise<unknown>|undefined;
 try {
  await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
  const old=harness.props!.episode,pub=harness.props!.evidencePublication!,reload=harness.props!.reloadEvidence!;armed=true;
  act(()=>{result=Promise.resolve(reload()).then(()=>({status:"fulfilled" as const}),error=>({status:"rejected" as const,error}));});
  await waitFor(()=>expect(stage).toBe(stop));expect(pub.tokenFor(old)).toBeUndefined();view.unmount();
  await act(async()=>release());const outcome=await result!;expect(outcome).toMatchObject({status:"rejected",error:{name:"AbortError"}});await expect(build.mock.results.at(-1)!.value).rejects.toMatchObject({name:"AbortError"});
 } finally {view.unmount();release();if(result)await result;}
});

it.each(["beforeSummary","beforeAssembly"] as const)("failed publication yield rejects reload and later attempt recovers at checkpoint %i", async (stop) => {
 const yieldSpy=vi.spyOn(publicationModule,"yieldPublicationStage").mockResolvedValue(undefined);
 const client=createLegacySqliteClient();installHttpFixture(client);const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 try {await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
  const reload=harness.props!.reloadEvidence!;let failedOnce=false;yieldSpy.mockImplementation(phase=>!failedOnce && phase===stop?(failedOnce=true,Promise.reject(Error("yield failed"))):Promise.resolve());
  let failure:Promise<{status:string,error?:unknown}>|undefined;let retry:Promise<{status:string,error?:unknown}>|undefined;
  try {
   act(()=>{failure=Promise.resolve(reload()).then(()=>({status:"fulfilled"}),error=>({status:"rejected",error}));});
   let failed=false;void failure!.then(()=>{failed=true});await waitFor(()=>expect(failed).toBe(true));
   expect(await failure).toMatchObject({status:"rejected",error:{message:"yield failed"}});
   act(()=>{retry=Promise.resolve(reload()).then(()=>({status:"fulfilled"}),error=>({status:"rejected",error}));});
   let retried=false;void retry!.then(()=>{retried=true});await waitFor(()=>expect(retried).toBe(true));
   expect(await retry).toMatchObject({status:"fulfilled"});await waitFor(()=>expect(harness.props!.evidencePublication).toBeDefined());
  } finally {view.unmount();if(failure)await failure;if(retry)await retry;}
 } finally {view.unmount();}
});

it.each(["beforeSummary","beforeAssembly"] as const)("full publication preserves newer scope after switch at checkpoint %i", async (stop) => {
 const client=createLegacySqliteClient(),read=client.getBootstrap;let release!: ()=>void;let entered=false;let armed=false;const gate=new Promise<void>(resolve=>{release=resolve});vi.spyOn(publicationModule,"yieldPublicationStage").mockImplementation(phase=>{if(armed && phase===stop){entered=true;return gate;}return Promise.resolve();});
 const simulated=executions.filter(e=>e.instrument.id==="US:A").map(e=>({...e,accountId:"sim-a",accountLabel:"模拟 A",source:{...e.source,tradeNature:"simulation" as const,simulationRunId:"run-a"}}));
 client.getBootstrap=async()=>({...await read(),executions:simulated,recallEvidenceTokens:[{account:"sim-a",instrument:"US:A",instance:"test",rule:"test",version:1}]});
 const alias=vi.fn().mockResolvedValue([]);
 let outcome:Promise<unknown>|undefined;let settled=false;
 try {
 installHttpFixture(client);render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={alias} homeLibraryEntry={{market:"all",accounts:[],from:null,to:null}} />);
 await waitFor(()=>expect(screen.getByLabelText("交易性质")).toHaveValue("live"));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"simulation"}});await screen.findByRole("option",{name:"模拟 A"});fireEvent.change(screen.getByLabelText("共享账户"),{target:{value:"sim-a"}});fireEvent.change(screen.getByLabelText("共享模拟运行"),{target:{value:"run-a"}});
 await waitFor(()=>expect(document.querySelector(".library-stock-row")).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);await waitFor(()=>expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);await screen.findByText("recall editor");
 const old=harness.props!.episode,publication=harness.props!.evidencePublication!;fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...simulated[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"sim-a",reason:"fee",changes:[{before:simulated[0],after:revised}]};vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>({revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]}));
 armed=true;act(()=>{outcome=harness.revise!(request).then(value=>({status:"fulfilled",value}),error=>({status:"rejected",error})).finally(()=>{settled=true;});});await waitFor(()=>expect(entered).toBe(true));expect(publication.tokenFor(old)).toBeUndefined();
 const fallback=vi.spyOn(derivedCache,"buildCachedInstrumentSummaries");fallback.mockClear();fireEvent.click(screen.getByRole("button",{name:"交易库"}));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"live"}});
 expect(screen.queryByText("recall editor")).not.toBeInTheDocument();expect(screen.getByLabelText("交易性质")).toHaveValue("live");await waitFor(()=>expect(fallback).toHaveBeenCalled());expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();expect(publication.tokenFor(old)).toBeUndefined();
 await act(async()=>release());await waitFor(()=>expect(settled).toBe(true));expect(await outcome).toMatchObject({status:"fulfilled"});expect(screen.getByLabelText("交易性质")).toHaveValue("live");expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();
 } finally {release();if(outcome)await outcome;}
});


it("post assembly revokes stale output on unmount", async () => {
 const client=createLegacySqliteClient(),read=client.getBootstrap;let armed=false,release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve});
 vi.spyOn(commitYield,"yieldPublicationCommit").mockImplementation(()=>armed?gate:Promise.resolve());
 const build=vi.spyOn(publicationModule,"prepareOwnedFullRecallEvidencePublication");
 client.getBootstrap=async()=>({...await read(),recallEvidenceTokens:[{account:"account",instrument:"US:A",instance:"test",rule:"test",version:armed?2:1}]});
 installHttpFixture(client);const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 let result:Promise<unknown>|undefined;
 try {
  await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
  const old=harness.props!.episode,pub=harness.props!.evidencePublication!,reload=harness.props!.reloadEvidence!;armed=true;
  act(()=>{result=Promise.resolve(reload()).then(()=>({status:"fulfilled" as const}),error=>({status:"rejected" as const,error}));});
  await waitFor(()=>expect(build.mock.results.length).toBeGreaterThan(1));const prepared=await build.mock.results.at(-1)!.value;const preparedEpisode=prepared.episodesForInstrument("US:A")[0];
  expect(prepared.tokenFor(preparedEpisode)?.version).toBe(2);expect(pub.tokenFor(old)).toBeUndefined();view.unmount();
  await act(async()=>release());const outcome=await result!;expect(outcome).toMatchObject({status:"rejected",error:{name:"AbortError"}});expect(prepared.tokenFor(preparedEpisode)).toBeUndefined();
 } finally {view.unmount();release();if(result)await result;}
});

it("post assembly yield rejects reload and later attempt recovers", async () => {
 const yieldSpy=vi.spyOn(commitYield,"yieldPublicationCommit").mockResolvedValue(undefined);
 const client=createLegacySqliteClient();installHttpFixture(client);const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 try {await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));fireEvent.click(screen.getByText("open pending"));await screen.findByText("recall editor");
  const reload=harness.props!.reloadEvidence!;yieldSpy.mockRejectedValueOnce(Error("yield failed"));
  let failure:Promise<{status:string,error?:unknown}>|undefined;let retry:Promise<{status:string,error?:unknown}>|undefined;
  try {
   act(()=>{failure=Promise.resolve(reload()).then(()=>({status:"fulfilled"}),error=>({status:"rejected",error}));});
   let failed=false;void failure!.then(()=>{failed=true});await waitFor(()=>expect(failed).toBe(true));
   expect(await failure).toMatchObject({status:"rejected",error:{message:"yield failed"}});
   act(()=>{retry=Promise.resolve(reload()).then(()=>({status:"fulfilled"}),error=>({status:"rejected",error}));});
   let retried=false;void retry!.then(()=>{retried=true});await waitFor(()=>expect(retried).toBe(true));
   expect(await retry).toMatchObject({status:"fulfilled"});await waitFor(()=>expect(harness.props!.evidencePublication).toBeDefined());
  } finally {view.unmount();if(failure)await failure;if(retry)await retry;}
 } finally {view.unmount();}
});

it("post assembly preserves newer scope after switch", async () => {
 const client=createLegacySqliteClient(),read=client.getBootstrap;let release!: ()=>void;let entered=false;let armed=false;const gate=new Promise<void>(resolve=>{release=resolve});vi.spyOn(commitYield,"yieldPublicationCommit").mockImplementation(()=>{if(armed){entered=true;return gate;}return Promise.resolve();});
 const simulated=executions.filter(e=>e.instrument.id==="US:A").map(e=>({...e,accountId:"sim-a",accountLabel:"模拟 A",source:{...e.source,tradeNature:"simulation" as const,simulationRunId:"run-a"}}));
 client.getBootstrap=async()=>({...await read(),executions:simulated,recallEvidenceTokens:[{account:"sim-a",instrument:"US:A",instance:"test",rule:"test",version:1}]});
 const alias=vi.fn().mockResolvedValue([]);
 let outcome:Promise<unknown>|undefined;let settled=false;
 try {
 installHttpFixture(client);render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={alias} homeLibraryEntry={{market:"all",accounts:[],from:null,to:null}} />);
 await waitFor(()=>expect(screen.getByLabelText("交易性质")).toHaveValue("live"));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"simulation"}});await screen.findByRole("option",{name:"模拟 A"});fireEvent.change(screen.getByLabelText("共享账户"),{target:{value:"sim-a"}});fireEvent.change(screen.getByLabelText("共享模拟运行"),{target:{value:"run-a"}});
 await waitFor(()=>expect(document.querySelector(".library-stock-row")).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>(".library-stock-row")!);await waitFor(()=>expect(document.querySelector('[data-library-focus^="stock-round:"]')).not.toBeNull());fireEvent.click(document.querySelector<HTMLButtonElement>('[data-library-focus^="stock-round:"]')!);await screen.findByText("recall editor");
 const old=harness.props!.episode,publication=harness.props!.evidencePublication!;fireEvent.click(screen.getByRole("button",{name:"检查/修复数据"}));await screen.findByText("revision dialog");
 const revised={...simulated[0],fee:"1"};const request={id:"revision",instrumentId:"US:A",accountId:"sim-a",reason:"fee",changes:[{before:simulated[0],after:revised}]};vi.spyOn(tradeRepairClient,"reviseChanges").mockImplementation(async input=>({revision:{...input,recordedAt:"2026-09-18T00:00:00Z"},upserts:[revised],removedIds:[]}));
 armed=true;act(()=>{outcome=harness.revise!(request).then(value=>({status:"fulfilled",value}),error=>({status:"rejected",error})).finally(()=>{settled=true;});});await waitFor(()=>expect(entered).toBe(true));expect(publication.tokenFor(old)).toBeUndefined();
 const fallback=vi.spyOn(derivedCache,"buildCachedInstrumentSummaries");fallback.mockClear();fireEvent.click(screen.getByRole("button",{name:"交易库"}));fireEvent.change(screen.getByLabelText("交易性质"),{target:{value:"live"}});
 expect(screen.queryByText("recall editor")).not.toBeInTheDocument();expect(screen.getByLabelText("交易性质")).toHaveValue("live");await waitFor(()=>expect(fallback).toHaveBeenCalled());expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();expect(publication.tokenFor(old)).toBeUndefined();
 await act(async()=>release());await waitFor(()=>expect(settled).toBe(true));expect(await outcome).toMatchObject({status:"fulfilled"});expect(screen.getByLabelText("交易性质")).toHaveValue("live");expect(document.querySelector('[data-library-focus="stock-round:'+old.id+'"]')).toBeNull();
 } finally {release();if(outcome)await outcome;}
});



it("custom storage client retains synchronous publication path", async () => {
 const sync=vi.spyOn(publicationModule,"createFullRecallEvidencePublication");
 const staged=vi.spyOn(publicationModule,"prepareOwnedFullRecallEvidencePublication");
 const client=createLegacySqliteClient();
 const view=render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} storageClient={client} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
 try { await waitFor(()=>expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));expect(sync).toHaveBeenCalled();expect(staged).not.toHaveBeenCalled(); }
 finally { view.unmount(); }
});

it("live navigation ignores a late pending read after a newer history selection", async () => {
  const client = createLegacySqliteClient(), read = client.getBootstrap;
  const build = vi.spyOn(publicationModule, "prepareOwnedFullRecallEvidencePublication");
  let count = 0, release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  client.getBootstrap = async () => {
    const version = ++count;
    const data = await read();
    if (version === 2) await delayed;
    return { ...data, liveIndexRevision: String(version), executions: executions.map(e => ({ ...e, fee: String(version) })) };
  };
  installHttpFixture(client);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ revision: String(count + 1) })));
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
  await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
  const request = { positionStatus: "closed" as const, closeDateFrom: "2026-09-01", closeDateTo: "2026-09-30", sourceSnapshot: null };
  act(() => harness.dashboard!.onViewAllPending!({ ...request, reviewStatus: "pending" }));
  await waitFor(() => expect(count).toBe(2));
  expect(screen.getByTestId("pending-count")).toHaveTextContent("2");
  act(() => harness.dashboard!.onViewHistoryLibrary!({ ...request, reviewStatus: "all" }));
  await screen.findByLabelText("交易性质");
  await act(async () => release());
  expect(count).toBe(3);
  expect(build).toHaveBeenCalledTimes(2);
  expect(build.mock.calls[1][0].executions[0].fee).toBe("3");
});

it("live navigation preserves the editor and publication when leaving is denied", async () => {
  const client = createLegacySqliteClient(), read = client.getBootstrap;
  client.getBootstrap = async () => ({ ...await read(), liveIndexRevision: "1", recallEvidenceTokens: [{account:"account",instrument:"US:A",instance:"test",rule:"test",version:1}] });
  installHttpFixture(client);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ revision: "2" })));
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} legacyStateExporter={async()=>null} activeAliasLoader={async()=>[]} />);
  await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2"));
  fireEvent.click(screen.getByText("open pending"));
  await screen.findByText("recall editor");
  const old = harness.props!.episode, publication = harness.props!.evidencePublication!;
  const guard = vi.fn(async () => false);
  act(() => harness.props!.onLeaveGuardChange!(guard));
  fireEvent.click(screen.getByRole("button", { name: "交易库" }));
  await waitFor(() => expect(guard).toHaveBeenCalled());
  expect(screen.getByText("recall editor")).toBeInTheDocument();
  expect(publication.tokenFor(old)?.version).toBe(1);
  expect(harness.props!.episode).toBe(old);
});

async function mountLiveEntry() {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const client = createLegacySqliteClient(), read = client.getBootstrap;
  let revision = "1";
  const bootstrap = vi.fn(async () => ({
    ...await read(), liveIndexRevision: revision,
    executions: executions.slice(0, 2).map(e => ({
      ...e, instrument: { id: "CN-SH:600000", market: "CN-SH", symbol: "600000", name: "样本", currency: "CNY" },
      quantity: "100", fee: "1", price: e.side === "buy" ? "10" : revision === "1" ? "12" : "13",
    })),
  }));
  client.getBootstrap = bootstrap;
  installHttpFixture(client);
  const check = vi.fn(async () => Response.json({ revision }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) =>
    input === "/api/storage/live-index?revision=1" ? check() : Response.json({}, { status: 404 })));
  render(<TradeReviewWorkspace initialFrame={frame} showDemo={false} formalSimulationEntry
    homeLibraryEntry={{ market: "all", accounts: [], from: null, to: null }}
    legacyStateExporter={async () => null} activeAliasLoader={async () => []} />);
  await waitFor(() => expect(document.querySelector(".library-stock-pnl strong")).toHaveTextContent("198"));
  expect(check).not.toHaveBeenCalled();
  return { bootstrap, check, revise: () => { revision = "2"; } };
}

it("live entry verifies a return from unknown before displaying corrected PnL", async () => {
  const { bootstrap, check, revise } = await mountLiveEntry();
  const change = (value: string) => fireEvent.change(screen.getByLabelText("交易性质"), { target: { value } });
  change("unknown");
  expect(screen.getByLabelText("交易性质")).toHaveValue("unknown");
  expect(check).not.toHaveBeenCalled();
  revise();
  change("live");
  await waitFor(() => expect(document.querySelector(".library-stock-pnl strong")).toHaveTextContent("298"));
  expect(check).toHaveBeenCalledTimes(1);
  expect(bootstrap).toHaveBeenCalledTimes(2);
});

it.each([false, true])("live entry opens analysis evidence against the current revision (changed=%s)", async changed => {
  const { bootstrap, check, revise } = await mountLiveEntry();
  fireEvent.click(screen.getByRole("button", { name: "分析" }));
  fireEvent.click(await screen.findByText(/总结证据（/));
  if (changed) revise();
  fireEvent.click(screen.getByRole("button", { name: "查看回合" }));
  if (changed) {
    await waitFor(() => expect(document.querySelector(".library-episode-card.active")).toHaveTextContent("298"));
    expect(harness.props).toBeNull();
  } else {
    await screen.findByText("recall editor");
    expect(harness.props!.episode.executions[1].price).toBe("12");
  }
  expect(check).toHaveBeenCalledTimes(1);
  expect(bootstrap).toHaveBeenCalledTimes(changed ? 2 : 1);
});

it("live entry discards a delayed switch after a newer navigation", async () => {
  const { bootstrap, check, revise } = await mountLiveEntry();
  fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "unknown" } });
  revise();
  let release!: (response: Response) => void;
  check.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  fireEvent.change(screen.getByLabelText("交易性质"), { target: { value: "live" } });
  expect(check).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "分析" }));
  await act(async () => release(Response.json({ revision: "2" })));
  expect(screen.getByLabelText("交易性质")).toHaveValue("unknown");
  expect(bootstrap).toHaveBeenCalledTimes(1);
});
