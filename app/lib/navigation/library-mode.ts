type Mode = "live" | "simulation";
const defaults = { live: "/trades", simulation: "/trades?view=simulation" };
const key = (mode: Mode) => "tradereview.library.list.v1." + mode;

// Storage is only a shortcut between modes. Never redirect an incoming URL
// or navigate to arbitrary session contents, a workspace tab or a detail.
function listHref(mode: Mode, href: string | null) {
  if (!href || !/^\/trades(?:\?[^#]*)?$/.test(href)) return null;
  const params = new URLSearchParams(href.slice("/trades".length));
  const views = params.getAll("view");
  if (mode === "live") return views.length === 0 ? href : null;
  if (views.length !== 1 || views[0] !== "simulation") return null;
  for (const k of ["practice", "revision", "version"]) params.delete(k);
  return "/trades?" + params;
}

export function rememberLibraryMode(mode: Mode, href: string) {
  const list = listHref(mode, href);
  if (!list) return;
  try { window.sessionStorage.setItem(key(mode), list); } catch { /* Private storage may be disabled. */ }
}

export function libraryModeHref(mode: Mode): string {
  try { return listHref(mode, window.sessionStorage.getItem(key(mode))) ?? defaults[mode]; }
  catch { return defaults[mode]; }
}

const positionKey = key("live") + ".position";
type Position = { scrollTop: number; focus?: string };

export function rememberLivePosition(href: string, position: Position) {
  try { window.sessionStorage.setItem(positionKey, JSON.stringify({ href, ...position })); } catch { /* Optional. */ }
}

export function livePosition(): Position | undefined {
  if (typeof window === "undefined") return;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(positionKey) ?? "null");
    if (saved?.href !== window.location.pathname + window.location.search ||
        !Number.isFinite(saved.scrollTop) || saved.scrollTop < 0) return;
    return { scrollTop: saved.scrollTop, focus: typeof saved.focus === "string" ? saved.focus : undefined };
  } catch { return; }
}
