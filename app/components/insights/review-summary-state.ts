import type { ReviewSummaryNote } from "../../lib/reviews/review-summary";

export type ReviewSummaryFilters = {
  preset: "all" | "last-30" | "last-90" | "custom";
  customStart: string;
  customEnd: string;
};

export function initialReviewSummaryFilters(
  today = new Intl.DateTimeFormat("sv-SE").format(new Date()),
): ReviewSummaryFilters {
  return { preset: "all", customStart: today, customEnd: today };
}

type Draft = {
  note: ReviewSummaryNote;
  loaded: boolean;
  dirty: boolean;
};

export type ReviewSummaryDrafts = Record<string, Draft>;
