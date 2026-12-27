import { describe, expect, it } from "vitest";
import { transitionRecallPanelState as step, type RecallPanelState } from "./recall-panel-state";

const initial: RecallPanelState = {
  episodeId: "one", planOpen: false, ledgerOpen: false, moreOpen: false, lastDock: "ledger",
};

describe("replay docks", () => {
  it("keeps both docks closed across a round change and dismisses More", () => {
    expect(step({ ...initial, moreOpen: true }, { type: "episode-change", episodeId: "two" }))
      .toEqual({ ...initial, episodeId: "two" });
  });
  it.each([390, 1105, 1440, 1920])("overlays More at %i without resizing the chart", contentWidth => {
    const plan = step(initial, { type: "open-plan", contentWidth });
    const menu = step(plan, { type: "toggle-more", contentWidth });
    expect(menu).toEqual({ ...plan, moreOpen: true });
    expect(step(menu, { type: "toggle-more" })).toEqual(plan);
    expect(step(menu, { type: "open-plan", contentWidth })).toEqual(plan);
    expect(step(plan, { type: "toggle-plan", contentWidth }).planOpen).toBe(false);
  });
  it.each(["plan", "ledger"] as const)("keeps the most recent %s when narrowing and never reopens automatically", last => {
    const first = last === "plan" ? "toggle-ledger" : "toggle-plan";
    const second = last === "plan" ? "toggle-plan" : "toggle-ledger";
    const start = step(initial, { type: first, contentWidth: 1648 });
    const both = step(start, { type: second, contentWidth: 1648 });
    expect(both).toMatchObject({ planOpen: true, ledgerOpen: true });
    const narrow = step(both, { type: "resize", contentWidth: 1647 });
    expect(narrow).toMatchObject({ planOpen: last === "plan", ledgerOpen: last === "ledger" });
    expect(step(start, { type: second, contentWidth: 1280 })).toEqual(narrow);
    expect(step(narrow, { type: "resize", contentWidth: 1920 })).toEqual(narrow);
  });
});
