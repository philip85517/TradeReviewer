/** The in-memory position carried by one workspace history entry. */
export type WorkspacePosition = {
  scrollTop: number;
  /** A stable attribute token, never an input value. */
  focus: string | null;
};

const FOCUSABLE_SELECTOR = [
  "button", "a[href]", "input", "select", "textarea", "summary", "[tabindex]",
  '[role="button"]', '[contenteditable="true"]',
].join(",");
type FocusAttribute = "data-workspace-focus" | "data-library-focus" | "data-mode" | "id" | "aria-label";
const FOCUS_ATTRIBUTES: readonly FocusAttribute[] = ["data-workspace-focus", "data-library-focus", "data-mode", "id", "aria-label"];

function focusToken(element: Element): string | null {
  for (const attribute of FOCUS_ATTRIBUTES) {
    const value = element.getAttribute(attribute);
    if (value) return `${attribute}:${value}`;
  }
  return null;
}

function focusElements(workspace: HTMLElement): HTMLElement[] {
  return Array.from(workspace.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

function isUsable(element: HTMLElement): boolean {
  if (element.matches(":disabled") || element.hidden || element.getAttribute("aria-hidden") === "true") return false;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (current.hidden || current.hasAttribute("inert")) return false;
    if (current instanceof HTMLDetailsElement && !current.open && current !== element && !element.matches("summary")) return false;
  }
  return true;
}

function findFocusElement(workspace: HTMLElement, token: string): HTMLElement | null {
  const separator = token.indexOf(":");
  if (separator <= 0) return null;
  const attribute = token.slice(0, separator) as FocusAttribute;
  if (!FOCUS_ATTRIBUTES.includes(attribute)) return null;
  const value = token.slice(separator + 1);
  return focusElements(workspace).find(element => isUsable(element) && element.getAttribute(attribute) === value) ?? null;
}

function focusedWorkspaceControl(workspace: HTMLElement): string | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !workspace.contains(active)) return null;
  const candidate = active.matches(FOCUSABLE_SELECTOR) ? active : active.closest<HTMLElement>(FOCUSABLE_SELECTOR);
  if (!candidate || !workspace.contains(candidate) || !isUsable(candidate)) return null;
  const token = focusToken(candidate);
  if (!token) return null;
  // Do not restore a duplicated label to an arbitrary sibling control.
  const matches = focusElements(workspace).filter(element => focusToken(element) === token);
  return matches.length === 1 ? token : null;
}

function workspaceOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>(".workspace");
}

function focusWithoutScroll(element: HTMLElement): void {
  try { element.focus({ preventScroll: true }); } catch { element.focus(); }
}

/** Read only the workspace scroll offset and a stable focused-control identity. */
export function readWorkspacePosition(root: HTMLElement): WorkspacePosition {
  const workspace = workspaceOf(root);
  return {
    scrollTop: workspace && Number.isFinite(workspace.scrollTop) && workspace.scrollTop >= 0 ? workspace.scrollTop : 0,
    focus: workspace ? focusedWorkspaceControl(workspace) : null,
  };
}

/** Restore a position after a route/history transition, with bounded lazy-content retries. */
export function restoreWorkspacePosition(root: HTMLElement, position: WorkspacePosition): () => void {
  const desired = Number.isFinite(position.scrollTop) && position.scrollTop >= 0 ? position.scrollTop : 0;
  const initialActive = document.activeElement;
  const focusTokenToRestore = typeof position.focus === "string" && position.focus ? position.focus : null;
  const initialHadFocus = initialActive instanceof HTMLElement && initialActive !== document.body && initialActive !== document.documentElement;
  const maxAttempts = 8;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastWorkspace: HTMLElement | null = null;
  let lastScrollTop: number | undefined;
  let focusRestored = !focusTokenToRestore;
  let cancelled = false;

  const stop = () => {
    if (cancelled) return;
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    for (const event of ["pointerdown", "mousedown", "wheel", "touchstart", "keydown", "input", "change"]) root.removeEventListener(event, cancel, true);
  };
  const cancel = () => stop();
  for (const event of ["pointerdown", "mousedown", "wheel", "touchstart", "keydown", "input", "change"]) root.addEventListener(event, cancel, true);

  const tryRestore = () => {
    if (cancelled) return;
    attempts += 1;
    const workspace = workspaceOf(root);
    if (!workspace) {
      if (attempts >= maxAttempts) stop(); else timer = setTimeout(tryRestore, 32);
      return;
    }
    // A changed offset between attempts means a newer owner/user has scrolled.
    if (lastWorkspace === workspace && lastScrollTop !== undefined && workspace.scrollTop !== lastScrollTop) { stop(); return; }
    const active = document.activeElement;
    if (active && active !== initialActive && active !== document.body && active !== document.documentElement) { stop(); return; }

    lastWorkspace = workspace;
    workspace.scrollTop = desired;
    lastScrollTop = workspace.scrollTop;
    if (focusTokenToRestore) {
      const target = findFocusElement(workspace, focusTokenToRestore);
      if (target) { focusWithoutScroll(target); focusRestored = true; }
    } else if (!initialHadFocus && (document.activeElement === document.body || document.activeElement === document.documentElement)) {
      // Only an unfocused document may use the current rail item as fallback.
      const currentItem = document.querySelector<HTMLElement>(".app-shell-rail [aria-current=page]");
      if (currentItem && isUsable(currentItem)) focusWithoutScroll(currentItem);
      focusRestored = true;
    }
    const reached = workspace.scrollTop >= desired;
    if ((reached && focusRestored) || attempts >= maxAttempts) { stop(); return; }
    timer = setTimeout(tryRestore, 32);
  };

  tryRestore();
  return stop;
}
