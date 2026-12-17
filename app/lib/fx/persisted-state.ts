import Decimal from "decimal.js";

import type { RoomFxSnapshot } from "../reviews/trading-room-scope";
import {
  emptyFxState,
  FX_BASE_CURRENCY,
  FX_SOURCE,
  REQUIRED_FOREIGN_CURRENCIES,
  toRoomFxSnapshot,
  type FxState,
} from "./room-contracts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validDateOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || !value.trim() || !Number.isFinite(Date.parse(value))) return undefined;
  return value;
}

export function readPersistedState(value: unknown): FxState {
  if (!isRecord(value)) return emptyFxState();
  const id = typeof value.id === "string" && value.id.trim() ? value.id : undefined;
  const publishedAt = validDateOrNull(value.publishedAt);
  const fetchedAt = validDateOrNull(value.fetchedAt);
  const lastAttemptDay = value.lastAttemptDay === null
    ? null
    : typeof value.lastAttemptDay === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.lastAttemptDay)
      ? value.lastAttemptDay
      : undefined;
  const status = value.status === "complete" || value.status === "partial" || value.status === "missing"
    ? value.status
    : undefined;
  if (!id || publishedAt === undefined || fetchedAt === undefined || lastAttemptDay === undefined || !status) return emptyFxState();
  if (value.baseCurrency !== FX_BASE_CURRENCY || value.source !== FX_SOURCE) return emptyFxState();
  if (!isRecord(value.rates) || !isRecord(value.publishedAtByCurrency)) return emptyFxState();
  const rates: Record<string, string> = {};
  for (const [currency, rate] of Object.entries(value.rates)) {
    if (typeof rate !== "string" || !rate.trim()) return emptyFxState();
    try {
      const parsed = new Decimal(rate);
      if (!parsed.isFinite() || parsed.lte(0)) return emptyFxState();
    } catch {
      return emptyFxState();
    }
    rates[currency] = rate;
  }
  const publishedAtByCurrency: Record<string, string> = {};
  for (const [currency, timestamp] of Object.entries(value.publishedAtByCurrency)) {
    if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) return emptyFxState();
    publishedAtByCurrency[currency] = timestamp;
  }
  return {
    id,
    baseCurrency: FX_BASE_CURRENCY,
    source: FX_SOURCE,
    publishedAt,
    publishedAtByCurrency,
    fetchedAt,
    rates,
    lastAttemptDay,
    status,
    error: value.error === null ? null : typeof value.error === "string" ? value.error : null,
  };
}

export type LibraryFx = {
  // Keep the validated fields of the quote, separate from later failed attempts.
  quote: FxState;
  snapshot: RoomFxSnapshot | null;
  fetchedAt: number;
  attemptDay: string;
  attemptTime: number;
  failed: boolean;
};

// A failed daily refresh advances lastAttemptDay but keeps the original
// collection date. Only replace the pair as a unit, never mix two quotes.
export function readLibraryFx(value: unknown): LibraryFx {
  const state = readPersistedState(value);
  const snapshot = state.status === "complete" && state.fetchedAt && state.publishedAt &&
    REQUIRED_FOREIGN_CURRENCIES.every(code => state.publishedAtByCurrency[code])
    ? toRoomFxSnapshot(state) : null;
  const time = state.fetchedAt ? Date.parse(state.fetchedAt) : -Infinity;
  return {
    quote: state,
    snapshot: snapshot ?? null,
    fetchedAt: snapshot ? time : -Infinity,
    attemptTime: time,
    attemptDay: state.lastAttemptDay ?? "",
    failed: Boolean(state.error) || state.status === "partial",
  };
}

export function latestLibraryFx(current: LibraryFx | null, incoming: LibraryFx): LibraryFx {
  if (!current) return incoming;
  const newest = incoming.fetchedAt > current.fetchedAt ? incoming : current;
  const other = newest === incoming ? current : incoming;
  // A failure can arrive before the bootstrap containing the usable rates.
  // On equal collection times retain the original snapshot identity as well.
  if (other.failed && (other.attemptDay > newest.attemptDay ||
      (other.attemptDay === newest.attemptDay && other.attemptTime >= newest.attemptTime && !newest.failed))) {
    return { ...newest, attemptDay: other.attemptDay, attemptTime: other.attemptTime, failed: true };
  }
  return newest;
}
