import { onTestFinished } from "vitest";

import { fullLibraryEntry } from "../home/full-library";
import { readLiveBrowse } from "../library/live-browse-url";
import type { TradeReviewWorkspaceProps } from "../trade-review-workspace";

/** Set both parts of the /trades entry. Bootstrap restores saved accounts only on the bare URL. */
export function openLiveWorkspaceEntry(
  params: { view?: TradeReviewWorkspaceProps["initialView"]; mode?: "stocks" } = {},
): NonNullable<TradeReviewWorkspaceProps["homeLibraryEntry"]> {
  const previousUrl = window.location.href;
  const previousState = window.history.state;
  onTestFinished(() => window.history.replaceState(previousState, "", previousUrl));
  const query = new URLSearchParams(params).toString();
  window.history.replaceState(null, "", query ? `/trades?${query}` : "/trades");

  const source = fullLibraryEntry(params);
  const { browse, reportCurrency, notice } = readLiveBrowse(params);
  return {
    ...source,
    browse,
    reportCurrency,
    notice: [source.notice, notice].filter(Boolean).join("；"),
  };
}
