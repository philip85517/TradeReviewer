// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { libraryModeHref, livePosition, rememberLibraryMode, rememberLivePosition } from "./library-mode";

afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

it("keeps independent list destinations, never a practice detail or another tab", () => {
  rememberLibraryMode("live", "/trades?market=HK");
  rememberLibraryMode("simulation", "/trades?view=simulation&search=600330&practice=p&revision=12&version=v");
  for (const href of ["/trades?view=data", "/trades?view=simulation", "//example.org/trades", "/trades/../home"]) {
    rememberLibraryMode("live", href);
  }
  rememberLibraryMode("simulation", "/trades?view=simulation&view=data");
  expect(libraryModeHref("live")).toBe("/trades?market=HK");
  expect(libraryModeHref("simulation")).toBe("/trades?view=simulation&search=600330");
});

it("only restores position at its exact list and tolerates blocked storage", () => {
  const pos = { scrollTop: 250, focus: "label:搜索股票" };
  rememberLivePosition("/trades?market=HK", pos);
  history.replaceState(null, "", "/trades");
  expect(livePosition()).toBeUndefined();
  history.replaceState(null, "", "/trades?market=HK");
  expect(livePosition()).toEqual(pos);
  vi.spyOn(window.sessionStorage, "getItem").mockImplementation(() => { throw new Error("disabled"); });
  expect(libraryModeHref("simulation")).toBe("/trades?view=simulation");
  expect(libraryModeHref("live")).toBe("/trades");
  expect(livePosition()).toBeUndefined();
});
