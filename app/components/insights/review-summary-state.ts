import type { ReviewSummaryNote, ReviewSummaryRange } from "../../lib/reviews/review-summary";

export type ReviewSummaryFilters = {
  preset: "all" | "last-30" | "last-90" | "custom";
  customStart: string;
  customEnd: string;
};

export type ReviewSummaryRangeIssue =
  | "missing-start"
  | "missing-end"
  | "invalid-start"
  | "invalid-end"
  | "reversed";

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value.slice(0, 4) === "0000") return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function reviewSummaryRangeIssue(filters: ReviewSummaryFilters): ReviewSummaryRangeIssue | null {
  if (filters.preset !== "custom") return null;
  if (!filters.customStart) return "missing-start";
  if (!filters.customEnd) return "missing-end";
  if (!isCalendarDate(filters.customStart)) return "invalid-start";
  if (!isCalendarDate(filters.customEnd)) return "invalid-end";
  if (filters.customStart > filters.customEnd) return "reversed";
  return null;
}

export function initialReviewSummaryFilters(
  today = new Intl.DateTimeFormat("sv-SE").format(new Date()),
): ReviewSummaryFilters {
  return { preset: "all", customStart: today, customEnd: today };
}

type Draft = {
  note: ReviewSummaryNote;
  loaded: boolean;
  dirty: boolean;
  conflict?: true | ReviewSummaryNote;
};

export type ReviewSummaryDrafts = Record<string, Draft>;

function subtractDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

export function rangeFor(
  preset: ReviewSummaryFilters["preset"],
  today: string,
  customStart: string,
  customEnd: string,
): ReviewSummaryRange {
  if (preset === "all") {
    return { id: "all", label: "全部", startDate: null, endDate: null };
  }
  if (preset === "last-30" || preset === "last-90") {
    const days = preset === "last-30" ? 30 : 90;
    const startDate = subtractDays(today, days - 1);
    return {
      id: `custom:${startDate}:${today}`,
      label: `最近 ${days} 天（${startDate}—${today}）`,
      startDate,
      endDate: today,
    };
  }
  // Empty or malformed custom values are intentionally preserved. The caller
  // must surface the validation issue instead of silently changing the range.
  const startDate = customStart;
  const endDate = customEnd;
  return {
    id: `custom:${startDate}:${endDate}`,
    label: `${startDate}—${endDate}`,
    startDate,
    endDate,
  };
}
