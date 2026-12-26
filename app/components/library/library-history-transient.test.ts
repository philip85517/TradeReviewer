import { afterEach, describe, expect, it } from "vitest";

import { normalizeTradeLibraryBrowseState } from "./library-browse-state";
import {
  clearLibraryHistoryTransient,
  readLibraryHistoryTransient,
  rememberLibraryHistoryTransient,
  restoreLibraryHistoryTransient,
} from "./library-history-transient";
import type { TradeLibraryEntry } from "../../lib/trades/library";

const state = normalizeTradeLibraryBrowseState({ mode: "stocks" });
const entries = [
  {
    instrument: { id: "FB" },
    episodes: [{ episode: { id: "fb-13" } }, { episode: { id: "fb-14" } }],
  },
  { instrument: { id: "IFBH" }, episodes: [{ episode: { id: "ifbh-1" } }] },
] as unknown as TradeLibraryEntry[];

afterEach(() => {
  history.replaceState(null, "", "/trades");
});

describe("library history transient", () => {
  it("restores only the same filtered entry and permits mixed-symbol candidates", () => {
    history.replaceState({ tradeWorkspace: { session: "s", index: 4 } }, "", "/trades?q=FB");
    rememberLibraryHistoryTransient({
      browseState: state,
      instrumentId: "FB",
      episodeId: "fb-13",
      candidateIds: ["fb-13", "fb-14", "ifbh-1"],
      focusKey: "control:stock-round:fb-13",
    });

    expect(readLibraryHistoryTransient()?.candidateIds).toEqual(["fb-13", "fb-14", "ifbh-1"]);
    expect(restoreLibraryHistoryTransient(state, entries)?.transient.focusKey).toBe("control:stock-round:fb-13");

    const changed = { ...state, query: "other" };
    expect(restoreLibraryHistoryTransient(changed, entries)).toBeUndefined();
  });

  it("drops a transient when the workspace entry changes or it is explicitly cleared", () => {
    history.replaceState({ tradeWorkspace: { session: "s", index: 4 } }, "", "/trades");
    rememberLibraryHistoryTransient({ browseState: state, instrumentId: "FB", episodeId: "fb-13", candidateIds: ["fb-13"], focusKey: "control:stock-round:fb-13" });
    history.replaceState({ tradeWorkspace: { session: "s", index: 5 }, tradeReviewLibraryTransient: history.state.tradeReviewLibraryTransient }, "", "/trades");
    expect(readLibraryHistoryTransient()).toBeUndefined();
    clearLibraryHistoryTransient();
    expect(history.state?.tradeReviewLibraryTransient).toBeUndefined();
  });
});
