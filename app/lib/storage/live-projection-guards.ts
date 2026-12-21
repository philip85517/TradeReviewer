import type { LiveDetail, LiveDirectory } from "../trades/live-directory";
import { LIVE_FILL_PAGE_SIZE, type LiveFillPage } from "../trades/live-fills";
import type { LiveIndexCounts } from "./live-index-contract";

// Check the envelope at the JSON boundary, not the nested trade model.
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isLiveCounts(value: unknown): value is LiveIndexCounts {
  return record(value) && count(value.executionCount) && count(value.instrumentCount) &&
    count(value.episodeCount) && count(value.holdingCount);
}

export function isLiveCatalog(value: unknown): value is Omit<LiveDirectory, "fillPage"> {
  return record(value) && record(value.sort) &&
    ["instruments", "rows", "stocks", "order", "markets", "accounts"].every(key => Array.isArray(value[key]));
}

export function isLiveDetail(value: unknown): value is LiveDetail {
  return record(value) && record(value.header) && record(value.group) && record(value.effective);
}

export function isLiveFillPage(value: unknown, page: number): value is LiveFillPage {
  if (!record(value) || value.page !== page || !count(value.total) || !Array.isArray(value.rows)) return false;
  const offset = (page - 1) * LIVE_FILL_PAGE_SIZE;
  return (page === 1 || offset < value.total) && value.rows.length === Math.min(LIVE_FILL_PAGE_SIZE, value.total - offset);
}
