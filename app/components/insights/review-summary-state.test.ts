import { describe, expect, it } from "vitest";

import { rangeFor, reviewSummaryRangeIssue, type ReviewSummaryFilters } from "./review-summary-state";

const custom = (customStart: string, customEnd: string): ReviewSummaryFilters => ({
  preset: "custom",
  customStart,
  customEnd,
});

describe("review summary custom range validation", () => {
  it("keeps empty custom values instead of substituting today", () => {
    expect(rangeFor("custom", "2026-01-10", "", "")).toMatchObject({
      id: "custom::",
      startDate: "",
      endDate: "",
    });
    expect(reviewSummaryRangeIssue(custom("", "2026-01-10"))).toBe("missing-start");
  });

  it("rejects impossible dates, year zero, and reversed ranges", () => {
    expect(reviewSummaryRangeIssue(custom("2025-02-30", "2025-04-31"))).toBe("invalid-start");
    expect(reviewSummaryRangeIssue(custom("2025-03-01", "2025-04-31"))).toBe("invalid-end");
    expect(reviewSummaryRangeIssue(custom("0000-01-01", "2025-01-01"))).toBe("invalid-start");
    expect(reviewSummaryRangeIssue(custom("2025-05-01", "2025-04-30"))).toBe("reversed");
  });

  it("accepts a real calendar range", () => {
    expect(reviewSummaryRangeIssue(custom("2024-02-29", "2025-04-30"))).toBeNull();
  });
});
