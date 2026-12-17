import { describe, expect, it } from "vitest";
import { buildInstrumentTradeSummaries } from "../trades/instruments";
import type { TradeExecution } from "../trades/types";
import { buildCachedInstrumentSummaries, buildCachedHoldingIds, buildCachedInstrumentOverlay } from "./instrument-derived-cache";
import { buildCachedTradeLibraryEntries } from "./trade-library-entry-cache";
import { buildTradeLibraryEntries } from "../trades/library";
import { overlayStoredInstrumentMetadata } from "./instrument-display-overlay";
const fill = (id: string, symbol: string): TradeExecution => ({id, accountId:"a", accountLabel:"A", instrument:{id:`US:${symbol}`,symbol,market:"US",name:symbol,currency:"USD"},side:"buy",executedAt:"2025-01-01T00:00:00Z",quantity:"1",price:"2",fee:"0",source:{platform:"fixture",row:1}});
describe("instrument derived cache", () => {
 it("preserves complete results, reuses unchanged groups and releases removed groups", () => {
  const input=[fill("a","A"),fill("b","B")]; const first=buildCachedInstrumentSummaries(undefined,input); const holding=buildCachedHoldingIds(undefined,first.summaries);
  const changed=[{...input[0],fee:"2"},input[1]];const next=buildCachedInstrumentSummaries(first.cache,changed);expect(next.summaries).toEqual(buildInstrumentTradeSummaries(changed));expect(next.summaries[1]).toBe(first.summaries[1]);expect(next.summaries[0]).not.toBe(first.summaries[0]);const nextHolding=buildCachedHoldingIds(holding.cache,next.summaries);expect(nextHolding.cache.get("US:B")).toBe(holding.cache.get("US:B"));expect(buildCachedInstrumentSummaries(next.cache,[]).cache.size).toBe(0);
 });
 it("retains raw episodes for the same summary and replaces them for changed facts", () => {
  const buy=fill("a","A"); const open=buildInstrumentTradeSummaries([buy])[0];
  const first=buildCachedHoldingIds(undefined,[open]);
  expect(first.cache.get("US:A")?.episodes).toHaveLength(1);
  expect(first.cache.get("US:A")?.open).toBe(true);
  expect(buildCachedHoldingIds(first.cache,[open]).cache.get("US:A")).toBe(first.cache.get("US:A"));
  const closed=buildInstrumentTradeSummaries([buy,{...buy,id:"close",side:"sell",executedAt:"2025-01-02T00:00:00Z"}])[0];
  const next=buildCachedHoldingIds(first.cache,[closed]);
  expect(next.cache.get("US:A")?.open).toBe(false);
  expect(next.cache.get("US:A")?.episodes).not.toBe(first.cache.get("US:A")?.episodes);
 });
 it("detects own __proto__ and unsupported values without false reuse", () => {
  const item=fill("a","A"); const parsed: unknown = JSON.parse('{"__proto__":{"x":1}}'); if (!parsed || typeof parsed !== "object") throw new Error("fixture"); Object.defineProperty(item.source,"__proto__",{value:Object.getOwnPropertyDescriptor(parsed,"__proto__")?.value,enumerable:true,configurable:true,writable:true}); const first=buildCachedInstrumentSummaries(undefined,[item]);Object.defineProperty(item.source,"__proto__",{value:{x:2},enumerable:true,configurable:true,writable:true});const next=buildCachedInstrumentSummaries(first.cache,[item]);expect(next.summaries[0]).not.toBe(first.summaries[0]); expect(next.summaries).toEqual(buildInstrumentTradeSummaries([item]));
  Object.defineProperty(item.source,"extra",{value:new Date(),enumerable:true,configurable:true});const unsupported=buildCachedInstrumentSummaries(next.cache,[item]);expect(buildCachedInstrumentSummaries(unsupported.cache,[item]).summaries[0]).not.toBe(unsupported.summaries[0]);
 });
 it("invalidates mutated localized name and preserves original overlay",()=>{const raw=buildCachedInstrumentSummaries(undefined,[fill("a","A")]).summaries;const name={name:"名称",locale:"zh-CN" as const,source:"s",resolvedAt:"2025"};const stored=[{...raw[0].instrument,localizedName:name}];const first=buildCachedInstrumentOverlay(undefined,raw,stored);name.source="new";const next=buildCachedInstrumentOverlay(first.cache,raw,stored);expect(next.summaries).toEqual(overlayStoredInstrumentMetadata(raw,stored));expect(next.summaries[0]).not.toBe(first.summaries[0]);const equal=buildCachedInstrumentOverlay(next.cache,raw,[{...stored[0],localizedName:{...name}}]);expect(equal.summaries[0]).toBe(next.summaries[0]);});
 it("keeps the complete library chain correct and invalidates changed names and barriers", () => {
  const input=[fill("a","A"),fill("b","B")]; const raw=buildCachedInstrumentSummaries(undefined,input); const name={name:"甲",locale:"zh-CN" as const,source:"one",resolvedAt:"2025"}; const stored=[{...raw.summaries[0].instrument,localizedName:name}];
  const overlay=buildCachedInstrumentOverlay(undefined,raw.summaries,stored); const reviews={}; const recalls={}; const candles={}; const statuses={};
  const library=buildCachedTradeLibraryEntries(undefined,overlay.summaries,candles,statuses,reviews,recalls); expect(library.entries).toEqual(buildTradeLibraryEntries(overlay.summaries,candles,statuses,reviews,recalls));
  name.name="乙"; name.source="two"; name.resolvedAt="2026"; const next=buildCachedInstrumentOverlay(overlay.cache,raw.summaries,stored); const nextLibrary=buildCachedTradeLibraryEntries(library.cache,next.summaries,candles,statuses,reviews,recalls);
  expect(next.summaries[0]).not.toBe(overlay.summaries[0]); expect(nextLibrary.cache.byInstrument.get("US:A")).not.toBe(library.cache.byInstrument.get("US:A")); expect(nextLibrary.cache.byInstrument.get("US:B")).toBe(library.cache.byInstrument.get("US:B")); expect(nextLibrary.entries).toEqual(buildTradeLibraryEntries(next.summaries,candles,statuses,reviews,recalls));
  const barrier=buildCachedTradeLibraryEntries(nextLibrary.cache,next.summaries,candles,statuses,{},recalls); expect(barrier.cache.byInstrument.get("US:B")).not.toBe(nextLibrary.cache.byInstrument.get("US:B"));
  expect(buildCachedInstrumentOverlay(next.cache,[],stored).cache.size).toBe(0); expect(buildCachedHoldingIds(undefined,[]).cache.size).toBe(0);
 });
 it("detects nested mutation and conservatively misses accessors and cycles", () => {
  const item = fill("a", "A");
  const nested = { value: 1 };
  Object.defineProperty(item.source, "extra", { value: nested, enumerable: true, configurable: true });
  const first = buildCachedInstrumentSummaries(undefined, [item]);
  nested.value = 2;
  const changed = buildCachedInstrumentSummaries(first.cache, [item]);
  expect(changed.summaries).toEqual(buildInstrumentTradeSummaries([item]));
  expect(changed.summaries[0]).not.toBe(first.summaries[0]);
  let calls = 0;
  Object.defineProperty(item.source, "extra", { enumerable: true, configurable: true, get() { calls++; return nested; } });
  const accessor = buildCachedInstrumentSummaries(changed.cache, [item]);
  expect(buildCachedInstrumentSummaries(accessor.cache, [item]).summaries[0]).not.toBe(accessor.summaries[0]);
  expect(calls).toBe(0);
  const cyclic: { self?: unknown } = {}; cyclic.self = cyclic;
  Object.defineProperty(item.source, "extra", { value: cyclic, enumerable: true, configurable: true });
  const cycle = buildCachedInstrumentSummaries(undefined, [item]);
  expect(buildCachedInstrumentSummaries(cycle.cache, [item]).summaries[0]).not.toBe(cycle.summaries[0]);
 });
});

it('seeds publication summaries for a delta without losing unchanged references', async () => {
 const {seedInstrumentSummaryCache}=await import('./instrument-derived-cache');
 const input=[fill('a','A'),fill('b','B')]; const summaries=buildInstrumentTradeSummaries(input);
 const cache=seedInstrumentSummaryCache(summaries); const changed=[{...input[0],fee:'3'},input[1]];
 const next=buildCachedInstrumentSummaries(cache,changed);
 expect(next.summaries).toEqual(buildInstrumentTradeSummaries(changed));
 expect(next.summaries[0]).not.toBe(summaries[0]); expect(next.summaries[1]).toBe(summaries[1]);
});
