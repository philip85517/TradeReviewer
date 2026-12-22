import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import type { Room } from "../shell/app-shell";
import type { WorkspaceView } from "./workspace-bootstrap";
import { readWorkspacePosition, restoreWorkspacePosition, type WorkspacePosition } from "./history-position";
import { readTradesRoute } from "../../trades/trades-url";

type Page = Exclude<Room, "home" | "strategy">;
type Entry = { session: string; index: number };
type Location = { entry: Entry; browserIndex?: number };
type Options = {
  enabled: boolean;
  contentReady: boolean;
  root: RefObject<HTMLElement | null>;
  view: WorkspaceView;
  select: (room: Page) => void;
  guard: (room: Room, proceed: () => void) => void;
  saveList: () => void;
};

// Leaving for /home unmounts the workspace. Keep only recent positions in
// this document, keyed by the originating workspace and history entry.
const positions = new Map<string, WorkspacePosition>();
const positionKey = (entry: Entry) => `${entry.session}:${entry.index}`;

function workspaceEntry(state: unknown): Entry | undefined {
  const entry = (state as { tradeWorkspace?: Entry } | null)?.tradeWorkspace;
  if (entry && typeof entry.session === "string" && Number.isSafeInteger(entry.index)) return entry;
}

function browserEntry() {
  // Across routes there is no shared index in the framework's history.state.
  return (window as Window & { navigation?: { currentEntry?: { index: number; key: string } } }).navigation?.currentEntry;
}

function page(url: URL): Page | undefined {
  const route = readTradesRoute(url);
  return route.kind === "workspace" ? route.view : undefined;
}

function readLocation(): Location {
  const browser = browserEntry();
  const entry = workspaceEntry(history.state) ?? { session: browser?.key || crypto.getRandomValues(new Uint32Array(4)).join("-"), index: 0 };
  return { entry, browserIndex: browser?.index };
}

export function useWorkspaceHistory(options: Options) {
  const { enabled, contentReady, view, root } = options;
  const current = useRef<Location | null>(null);
  const pending = useRef<{ from: Location; delta: number } | null>(null);
  const restore = useRef<WorkspacePosition | undefined>(undefined);
  const returning = useRef<(() => void) | null>(null);
  const approved = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!enabled) return;
    function initialize() {
      if (current.current || !page(new URL(window.location.href))) return;
      current.current = readLocation();
      restore.current = positions.get(positionKey(current.current.entry));
    }
    initialize();
    // Client navigation can mount the workspace before the router publishes
    // its first URL. Capture that entry even if the next action is Back.
    const frame = current.current ? undefined : requestAnimationFrame(initialize);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      current.current = null;
    };
  }, [enabled]);

  function remember() {
    const location = current.current;
    if (!location) return;
    if (view === "library") options.saveList();
    else if (root.current && view !== "review") {
      const key = positionKey(location.entry);
      positions.delete(key);
      positions.set(key, readWorkspacePosition(root.current));
      if (positions.size > 50) positions.delete(positions.keys().next().value!);
    }
  }

  function cancelTraversal() {
    const traversal = pending.current;
    if (!traversal) return;
    pending.current = null;
    current.current = traversal.from;
    if (!traversal.delta) return;
    returning.current = () => {};
    history.go(-traversal.delta);
  }

  function prepareDeparture() {
    if (!enabled || !page(new URL(window.location.href))) return;
    const previous = current.current ??= readLocation();
    remember();
    if (!workspaceEntry(history.state)) history.replaceState({ ...history.state, tradeWorkspace: previous.entry }, "");
  }

  // Called only once a requested view is allowed to open, before the new
  // library can publish filters and replace the current URL.
  function commit(next: WorkspaceView) {
    if (!enabled || next === "dashboard") return;
    const url = new URL(window.location.href);
    const active = page(url);
    if (!active) return;
    // A client route can mount while the address bar still shows /home.
    const previous = current.current ??= readLocation();
    if (next === "review") return;
    if (pending.current) {
      pending.current = null;
      if (active === next) {
        restore.current = positions.get(positionKey(previous.entry)) ?? { scrollTop: 0, focus: null };
        return;
      }
    }
    if (active === next) return;
    prepareDeparture();
    restore.current = undefined;
    if (next === "library") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    const entry = { session: previous.entry.session, index: previous.entry.index + 1 };
    positions.delete(positionKey(entry));
    history.pushState({ ...history.state, tradeWorkspace: entry }, "", url);
    current.current = { entry, browserIndex: browserEntry()?.index };
  }

  useLayoutEffect(() => {
    // The rail can navigate while the connecting screen is visible. Only
    // scroll/focus restoration needs the actual workspace to be mounted.
    if (!enabled || !contentReady || !root.current) return;
    const position = restore.current;
    restore.current = undefined;
    if (!position) return;
    const stop = view === "library" ? undefined : restoreWorkspacePosition(root.current, position);
    // The shared rail publishes its new current item in a separate layout
    // update. Move stale rail focus only if the user has not moved on.
    const active = document.activeElement;
    if (!active?.closest(".app-shell-rail")) return stop;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === active) {
        document.querySelector<HTMLElement>(".app-shell-rail [aria-current=page]")?.focus({ preventScroll: true });
      }
    });
    return () => { cancelAnimationFrame(frame); stop?.(); };
  }, [enabled, contentReady, root, view]);

  // Re-rendering during popstate must not remove the listener before its
  // turn. Keep one subscription while reading the latest committed guards.
  const traverse = useEffectEvent((event: PopStateEvent) => {
    const from = current.current;
    if (!from) return;
    const target = new URL(window.location.href);
    const next = page(target);
    const entry = workspaceEntry(event.state);
    const index = browserEntry()?.index;
    const local = next && entry && entry.session === from.entry.session;
    const delta = index !== undefined && from.browserIndex !== undefined
      ? index - from.browserIndex : local ? entry.index - from.entry.index : -1;
    if (returning.current) {
      event.stopImmediatePropagation();
      const resume = returning.current;
      returning.current = null;
      resume();
      return;
    }
    const allowed = approved.current === target.href;
    approved.current = null;
    if (view === "review" && !allowed && delta) {
      // popstate runs after the URL has changed. Return to the exact source
      // entry before showing the existing async save/cancel dialog.
      event.stopImmediatePropagation();
      returning.current = () => options.guard(target.pathname === "/home" ? "home" : target.pathname === "/strategy" ? "strategy" : next ?? "library", () => {
        approved.current = target.href;
        history.go(delta);
      });
      history.go(-delta);
      return;
    }
    if (!local) {
      remember();
      return;
    }
    // Only this workspace's entries are local. Let the router own home,
    // simulation, and traversals to a different workspace instance.
    event.stopImmediatePropagation();
    remember();
    current.current = { entry, browserIndex: index };
    pending.current = { from, delta };
    history.replaceState(event.state, "", target);
    options.select(next);
  });

  useLayoutEffect(() => {
    if (!enabled) return;
    const onPop = (event: PopStateEvent) => traverse(event);
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [enabled]);

  return { commit, cancelTraversal, prepareDeparture };
}
