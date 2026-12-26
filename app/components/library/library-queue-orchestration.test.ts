import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ReviewQueueItem } from "../../lib/reviews/review-queue";
import { normalizeTradeLibraryBrowseState } from "../../lib/trades/library-browse-state";
import {
  buildReviewQueueCandidateIds,
  libraryQueueSelectionScopeKey,
  nextReviewQueueItem,
  useLibraryQueueSelection,
} from "./library-queue-orchestration";

function row(id: string, status: "pending" | "completed" = "pending"): ReviewQueueItem {
  return {
    entry: { instrument: { id: `instrument:${id}` } } as ReviewQueueItem["entry"],
    item: {
      episode: { id } as ReviewQueueItem["item"]["episode"],
      review: status === "completed" ? { review: { completed: true } } : undefined,
    } as ReviewQueueItem["item"],
  };
}

describe("library queue orchestration", () => {
  it("keeps selection editable during an upgrade only for the same visible range", () => {
    const browseState = normalizeTradeLibraryBrowseState({ mode: "queue", query: "FB" });
    const range = ["a", "b"];
    const { result, rerender } = renderHook(
      ({ scopeReady, candidateIds }) => useLibraryQueueSelection({ browseState, scopeReady, candidateIds }),
      { initialProps: { scopeReady: true, candidateIds: range } },
    );
    act(() => result.current.updateSelection(new Set(["a"])));
    rerender({ scopeReady: false, candidateIds: range });
    expect([...result.current.selectedIds]).toEqual(["a"]);
    act(() => result.current.updateSelection(new Set([...result.current.selectedIds, "b"])));
    rerender({ scopeReady: false, candidateIds: [] });
    expect(result.current.selectedIds.size).toBe(0);
    rerender({ scopeReady: true, candidateIds: range });
    expect([...result.current.selectedIds]).toEqual(range);
    rerender({ scopeReady: true, candidateIds: ["b"] });
    rerender({ scopeReady: true, candidateIds: range });
    expect(result.current.selectedIds.size).toBe(0);
  });

  it("scopes transient selection to the filtered result set, not sort or pagination", () => {
    const base = normalizeTradeLibraryBrowseState({
      mode: "queue",
      query: "FB",
      accounts: ["account-1"],
      roundPage: 2,
      sort: "newest",
    });
    const oldest = { ...base, sort: "oldest" as const, roundPage: 7 };
    const first = libraryQueueSelectionScopeKey({
      browseState: base,
      candidateIds: ["episode-13", "episode-12", "episode-13"],
    });
    expect(libraryQueueSelectionScopeKey({
      browseState: oldest,
      candidateIds: ["episode-12", "episode-13"],
    })).toBe(first);
    expect(libraryQueueSelectionScopeKey({
      browseState: { ...base, query: "AAPL" },
      candidateIds: ["episode-12", "episode-13"],
    })).not.toBe(first);
    expect(libraryQueueSelectionScopeKey({
      browseState: { ...base, mode: "stocks" },
      candidateIds: ["episode-12", "episode-13"],
    })).not.toBe(first);
    expect(libraryQueueSelectionScopeKey({
      browseState: base,
      candidateIds: ["episode-12"],
    })).not.toBe(first);
  });

  it("keeps candidates in the current filtered order and only adds explicitly expanded reviewed rows", () => {
    const visible = row("visible");
    const reviewed = row("reviewed", "completed");
    const hidden = row("hidden");
    const group = {
      entry: visible.entry,
      rows: [visible],
      allRows: [visible, reviewed],
    };

    expect(buildReviewQueueCandidateIds({
      directoryActive: false,
      showingFills: false,
      browseRows: [visible, hidden],
      mode: "queue",
      reviewStatus: "pending",
      includeReviewedStockIds: [],
      rawStockGroups: [],
    })).toEqual(["visible", "hidden"]);

    expect(buildReviewQueueCandidateIds({
      directoryActive: false,
      showingFills: false,
      browseRows: [visible],
      mode: "stocks",
      reviewStatus: "pending",
      includeReviewedStockIds: [visible.entry.instrument.id],
      rawStockGroups: [group],
    })).toEqual(["visible", "reviewed"]);
  });

  it("uses the directory snapshot in fill and non-fill views, including expanded reviewed rows", () => {
    const visible = row("visible");
    expect(buildReviewQueueCandidateIds({
      directoryActive: true,
      showingFills: true,
      directoryFillCandidateIds: new Set(["fill-1", "fill-2"]),
      browseRows: [visible],
      mode: "stocks",
      reviewStatus: "pending",
      includeReviewedStockIds: [],
      rawStockGroups: [],
    })).toEqual(["fill-1", "fill-2"]);

    const directoryReviewed = row("directory-reviewed", "completed");
    const directoryGroup = {
      entry: visible.entry,
      rows: [visible],
      allRows: [visible, directoryReviewed],
    };
    expect(buildReviewQueueCandidateIds({
      directoryActive: true,
      showingFills: false,
      directoryFillCandidateIds: new Set(["directory-1", "directory-2"]),
      browseRows: [visible],
      mode: "stocks",
      reviewStatus: "pending",
      includeReviewedStockIds: [visible.entry.instrument.id],
      rawStockGroups: [directoryGroup],
    })).toEqual(["directory-1", "directory-2", "visible", "directory-reviewed"]);
  });

  it("continues forward, then revisits only an explicitly reopened pending row", () => {
    const first = row("first");
    const done = row("done", "completed");
    const reopened = row("reopened");
    const last = row("last");
    const rows = [first, done, reopened, last];

    expect(nextReviewQueueItem(rows, "first", new Set(["first"]), new Set())).toBe(reopened);
    expect(nextReviewQueueItem(rows, "last", new Set(["first", "last"]), new Set(["reopened"]))).toBe(reopened);
    expect(nextReviewQueueItem(rows, "last", new Set(["first", "last"]), new Set())).toBeUndefined();
  });
});
