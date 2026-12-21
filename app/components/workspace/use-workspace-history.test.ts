import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceHistory } from "./use-workspace-history";
import { useLiveListLocation } from "./use-live-list-location";
import { DEFAULT_TRADE_LIBRARY_BROWSE_STATE } from "../library/library-browse-state";
import { DEFAULT_SHARED_SCOPE } from "../../lib/reviews/shared-scope";

const original = { href: location.href, state: history.state };
afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(original.state, "", original.href);
});

function open() {
  history.replaceState({ router: "owned elsewhere" }, "", "/trades?view=data&tag=a&tag=b#cash");
  const select = vi.fn();
  const hook = renderHook(() => useWorkspaceHistory({
    enabled: true, contentReady: false, view: "data", root: { current: null }, select, guard: vi.fn(), saveList: vi.fn(),
  }));
  return { ...hook, select };
}

it("records committed rail changes even while connecting, keeping review transient and source parameters intact", () => {
  const { result, unmount } = open();
  const push = vi.spyOn(history, "pushState");
  act(() => {
    result.current.commit("review");
    result.current.commit("data");
    result.current.commit("settings");
    result.current.commit("settings");
  });
  expect(push).toHaveBeenCalledTimes(1);
  expect(history.state.router).toBe("owned elsewhere");
  expect(location.search + location.hash).toBe("?view=settings&tag=a&tag=b#cash");
  unmount();
});

it("does not let a late live list update overwrite the destination during Back", () => {
  history.replaceState({}, "", "/trades");
  const { result, unmount } = renderHook(() => useLiveListLocation(true, DEFAULT_SHARED_SCOPE, null));
  const destination = "/trades?view=data&tag=a&tag=b#cash";
  history.replaceState({}, "", destination);
  act(() => result.current.commit(DEFAULT_TRADE_LIBRARY_BROWSE_STATE));
  expect(location.pathname + location.search + location.hash).toBe(destination);
  unmount();
});

it("handles only local traversals, leaving the simulation and other sessions to the router", () => {
  const { result, select, unmount } = open();
  const replace = vi.spyOn(history, "replaceState");
  const url = location.href;
  act(() => result.current.commit("insights"));
  const previous = { state: replace.mock.calls[0][0], url };
  const router = vi.fn();
  window.addEventListener("popstate", router);
  function visit(state: unknown, url: string) {
    history.replaceState(state, "", url);
    window.dispatchEvent(new PopStateEvent("popstate", { state }));
  }
  try {
    act(() => visit(previous.state, previous.url));
    expect(select).toHaveBeenCalledWith("data");
    act(() => result.current.commit("data"));
    expect(router).not.toHaveBeenCalled();
    act(() => visit(previous.state, "/trades?view=simulation"));
    act(() => visit({ tradeWorkspace: { session: "another", index: 1 } }, "/trades?view=data"));
    expect(select).toHaveBeenCalledTimes(1);
    expect(router).toHaveBeenCalledTimes(2);
  } finally {
    window.removeEventListener("popstate", router);
    unmount();
  }
});
