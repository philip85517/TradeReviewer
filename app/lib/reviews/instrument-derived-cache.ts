import { buildInstrumentTradeSummaries, type InstrumentTradeSummary } from "../trades/instruments";
import { preparedPairs } from "../trades/live-pair-binding";
import { buildTradeEpisodes } from "../trades/episodes";
import type { TradeExecution } from "../trades/types";
import type { StoredInstrument } from "../storage/sqlite-contracts";
import { overlayStoredInstrumentMetadata } from "./instrument-display-overlay";

type Snapshot = null | undefined | string | number | boolean | bigint | Snapshot[] | { [key: string]: Snapshot };
type Captured = { ok: true; value: Snapshot } | { ok: false };
function capture(value: unknown, seen = new Set<object>()): Snapshot {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return value;
  if (typeof value !== "object" || seen.has(value)) throw new Error("unsupported snapshot value");
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) throw new Error("unsupported snapshot prototype");
  if (Reflect.ownKeys(value).some(key => typeof key === "symbol")) throw new Error("unsupported snapshot symbol");
  const copy: Snapshot[] | { [key: string]: Snapshot } = Array.isArray(value) ? new Array(value.length) : Object.create(proto);
  seen.add(value);
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) throw new Error("unsupported snapshot accessor");
    Object.defineProperty(copy, key, { value: capture(descriptor.value, seen), enumerable: true, configurable: true, writable: true });
  }
  seen.delete(value);
  return copy;
}
function deeplyFrozenSnapshot(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return true;
  if (typeof value !== "object" || seen.has(value) || !Object.isFrozen(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false;
  if (Reflect.ownKeys(value).some(key => typeof key === "symbol")) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !deeplyFrozenSnapshot(descriptor.value, seen)) { seen.delete(value); return false; }
  }
  seen.delete(value);
  return true;
}
function snapshot(value: unknown): Captured {
  try { if (deeplyFrozenSnapshot(value)) return { ok: true, value: value as Snapshot }; } catch { /* preserve original capture behavior */ }
  try { return { ok: true, value: capture(value) }; } catch { return { ok: false }; }
}
function equal(left: Snapshot, right: Snapshot): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right) || Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) return false;
  const leftKeys = Object.keys(left), rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key => Object.hasOwn(right, key) && equal((left as Record<string, Snapshot>)[key], (right as Record<string, Snapshot>)[key]));
}
// Compare against the independent prior snapshot without allocating a new one.
// Descriptors avoid invoking accessors; unsupported values always miss.
function matchesSnapshot(value: unknown, previous: Snapshot, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== "object") return Object.is(value, previous);
  if (previous === null || typeof previous !== "object" || seen.has(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false;
  if (Array.isArray(value) !== Array.isArray(previous) || prototype !== Object.getPrototypeOf(previous)) return false;
  if (Reflect.ownKeys(value).some(key => typeof key === "symbol")) return false;
  if (Array.isArray(value) && Array.isArray(previous) && value.length !== previous.length) return false;
  const keys = Object.keys(value);
  if (keys.length !== Object.keys(previous).length) return false;
  seen.add(value);
  for (const key of keys) {
    const current = Object.getOwnPropertyDescriptor(value, key);
    const prior = Object.getOwnPropertyDescriptor(previous, key);
    if (!current || !("value" in current) || !prior || !("value" in prior) || !matchesSnapshot(current.value, prior.value, seen)) {
      seen.delete(value);
      return false;
    }
  }
  seen.delete(value);
  return true;
}
function safelyMatchesSnapshot(value: unknown, previous: Snapshot): boolean {
  try { return matchesSnapshot(value, previous); } catch { return false; }
}
type RawItem = { summary: InstrumentTradeSummary; snapshot: Captured };
export type InstrumentSummaryCache = ReadonlyMap<string, RawItem>;
const directSummaryCache = new WeakMap<object, readonly InstrumentTradeSummary[]>();

/**
 * Startup repeatedly asks for the same immutable execution publication. Keep
 * this identity cache deliberately narrow: mutable arrays always rebuild, so
 * a caller cannot observe a stale summary after an in-place edit.
 */
export function cachedBuildInstrumentTradeSummaries(executions: TradeExecution[]): InstrumentTradeSummary[] {
  if (!Object.isFrozen(executions)) return buildInstrumentTradeSummaries(executions);
  const cached = directSummaryCache.get(executions);
  if (cached) return [...cached] as InstrumentTradeSummary[];
  const summaries = buildInstrumentTradeSummaries(executions);
  directSummaryCache.set(executions, summaries);
  return [...summaries];
}

export function seedInstrumentSummaryCache(summaries: readonly InstrumentTradeSummary[]): InstrumentSummaryCache {
  return new Map(summaries.map(summary => [summary.instrument.id, { summary, snapshot: snapshot(summary) }]));
}
export function buildCachedInstrumentSummaries(previous: InstrumentSummaryCache | undefined, executions: TradeExecution[]) {
  const cache = new Map<string, RawItem>();
  const summaries = buildInstrumentTradeSummaries(executions).map(summary => {
    const old = previous?.get(summary.instrument.id);
    const item = old?.snapshot.ok && safelyMatchesSnapshot(summary, old.snapshot.value)
      ? old
      : { summary, snapshot: snapshot(summary) };
    cache.set(summary.instrument.id, item); return item.summary;
  });
  return { summaries, cache };
}
type HoldingItem = { summary: InstrumentTradeSummary; open: boolean; episodes: ReturnType<typeof buildTradeEpisodes> };
export type InstrumentHoldingCache = ReadonlyMap<string, HoldingItem>;
export function buildCachedHoldingIds(previous: InstrumentHoldingCache | undefined, summaries: InstrumentTradeSummary[]) {
  const cache = new Map<string, HoldingItem>(), ids = new Set<string>();
  for (const summary of summaries) {
    const old = previous?.get(summary.instrument.id);
    const episodes = old?.summary === summary ? old.episodes : preparedPairs(summary.executions) ?? buildTradeEpisodes(summary.executions);
    const item = old?.summary === summary ? old : { summary, episodes, open: episodes.some(episode => episode.status === "open") };
    cache.set(summary.instrument.id, item); if (item.open) ids.add(summary.instrument.id);
  }
  return { ids, cache };
}
type OverlayItem = { raw: InstrumentTradeSummary; summary: InstrumentTradeSummary; name: Captured; hasName: boolean };
export type InstrumentOverlayCache = ReadonlyMap<string, OverlayItem>;
export function buildCachedInstrumentOverlay(previous: InstrumentOverlayCache | undefined, raw: InstrumentTradeSummary[], stored: StoredInstrument[]) {
  const cache = new Map<string, OverlayItem>();
  const summaries = overlayStoredInstrumentMetadata(raw, stored).map((summary, index) => {
    const base = raw[index], name = snapshot(summary.instrument.localizedName), hasName = Object.hasOwn(summary.instrument, "localizedName"), old = previous?.get(summary.instrument.id);
    const item = old && old.raw === base && old.summary.instrument.name === summary.instrument.name && old.name.ok && name.ok && equal(old.name.value, name.value) && old.hasName === hasName ? old : { raw: base, summary, name, hasName };
    cache.set(summary.instrument.id, item); return item.summary;
  });
  return { summaries, cache };
}
