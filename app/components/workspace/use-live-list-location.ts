import { useCallback, useEffect, useRef, useState } from "react";
import { livePosition, rememberLibraryMode, rememberLivePosition } from "../../lib/navigation/library-mode";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { TradeLibraryBrowseState } from "../library/library-browse-state";
import { liveBrowseHref } from "../library/live-browse-url";

type Range = { from: string | null; to: string | null } | null;
type Applied = { href: string; state: TradeLibraryBrowseState; scope: SharedScope; range: Range };

// The child publishes committed state after render, including on scroll and quote updates.
// Keep the latest position in memory; flush on document exits and confirmed client-side departures.
export function useLiveListLocation(enabled: boolean, scope: SharedScope, range: Range) {
  const [position] = useState(() => enabled ? livePosition() : undefined);
  const applied = useRef<Applied | null>(null);
  const focus = useRef(position?.focus);
  const savePosition = useCallback(() => {
    const last = applied.current;
    if (last) rememberLivePosition(last.href, { scrollTop: last.state.scrollTop, focus: focus.current });
  }, []);
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("pagehide", savePosition);
    return () => window.removeEventListener("pagehide", savePosition);
  }, [enabled, savePosition]);

  function commit(state: TradeLibraryBrowseState) {
    if (!enabled || scope.nature !== "live" || window.location.pathname !== "/trades") return;
    const last = applied.current;
    if (last && last.scope === scope && last.range === range &&
      (last.state === state || (last.state.scrollTop !== state.scrollTop &&
        (Object.keys(state) as (keyof TradeLibraryBrowseState)[]).every(k => k === "scrollTop" || last.state[k] === state[k])))) {
      last.state = state;
      return;
    }
    // Back changes the address before the outgoing list unmounts. Its last
    // render must not replace the destination or truncate forward history.
    const view = new URLSearchParams(window.location.search).get("view");
    if (view === "data" || view === "settings" || view === "insights" || view === "simulation") return;
    const current = window.location.pathname + window.location.search;
    const href = liveBrowseHref(current, state, scope, range);
    if (current !== href) window.history.replaceState(window.history.state, "", href + window.location.hash);
    if (last?.href !== href) rememberLibraryMode("live", href);
    applied.current = { href, state, scope, range };
  }

  function captureFocus(key: string | null) {
    // A mode switch takes focus before firing change. Preserve the control
    // the user was working with in the list they are leaving.
    if (key !== "label:交易性质") focus.current = key ?? undefined;
  }
  return { position, captureFocus, commit, savePosition };
}
