import { createLibraryLoadingScreen } from "../workspace-connecting";
import styles from "./library-stock-rounds.module.css";

function isDirectNavigation(href: string) {
  try {
    const entries = window.performance?.getEntriesByType?.("navigation");
    if (entries?.length !== 1) return false;
    const navigation = entries[0] as PerformanceNavigationTiming;
    return navigation.type === "navigate" && navigation.name === href;
  } catch {
    return false;
  }
}

// The caller owns first-entry eligibility and the initial scroll restoration.
export function prepareLibraryLayout(section: HTMLElement, owner: HTMLElement) {
  const scheduler = (window as Window & { scheduler?: { yield(): Promise<void> } }).scheduler;
  const app = section.closest<HTMLElement>("main.trade-review-app");
  const firstFill = section.querySelector<HTMLElement>(".library-fill-row");
  const list = firstFill?.parentElement ?? section.querySelector<HTMLElement>(".library-stock-list");
  const focus = document.activeElement;
  if (typeof scheduler?.yield !== "function" || !app || !list || !list.isConnected ||
      !app.contains(owner) || !owner.contains(section) || !owner.matches(".workspace.library-mode") ||
      section.closest("[inert]") || (focus && focus !== document.body && focus !== document.documentElement) ||
      app.classList.contains(styles.preparingApp) || owner.classList.contains(styles.preparingScroll) ||
      list.childElementCount <= 24) return;

  // The toolbar and column headings precede a continuous run of collapsed fills.
  const children = Array.from(list.children);
  const rows = firstFill ? children.slice(children.indexOf(firstFill))
    : children.filter(row => row.classList.contains(styles.stockGroup));
  const invalidFills = () => firstFill && rows.some(row =>
    !row.matches('button.library-fill-row[aria-expanded="false"]:enabled'));
  if (rows.length <= 24 || invalidFills() || list.querySelector("[data-layout-cut]") || section.hasAttribute("data-layout-shell")) return;
  const entry = window.location.href;
  const count = list.childElementCount;
  const before = rows[0].previousElementSibling;
  const first = 8;
  const batches = Math.ceil((rows.length - first) / (firstFill ? 21 : 46));
  const increment = Math.ceil((rows.length - first) / batches);
  const loading = createLibraryLoadingScreen();
  loading.classList.add(styles.layoutLoading);
  let next = first;
  let marked: Element | undefined = rows[first - 1];
  let shellPending = false;

  const restoreSection = () => {
    if (shellPending && section.getAttribute("data-layout-shell") === "first-layout") {
      section.removeAttribute("data-layout-shell");
    }
    shellPending = false;
  };

  const cancel = () => {
    if (!marked) return;
    restoreSection();
    if (marked.getAttribute("data-layout-cut") === "") marked.removeAttribute("data-layout-cut");
    marked = undefined;
    loading.remove();
    owner.classList.remove(styles.preparingScroll);
    app.classList.remove(styles.preparingApp);
    // A later inert="" from a different owner must stay in force.
    if (app.getAttribute("inert") === "inert") app.removeAttribute("inert");
    window.removeEventListener("pagehide", cancel);
  };
  const check = () => {
    if (!marked) return;
    if (window.location.href !== entry || !loading.isConnected || !list.isConnected || !app.contains(owner) ||
        !owner.contains(section) || !section.contains(list) || !owner.matches(".workspace.library-mode") ||
        !app.classList.contains(styles.preparingApp) || !owner.classList.contains(styles.preparingScroll) ||
        (shellPending && section.getAttribute("data-layout-shell") !== "first-layout") ||
        app.getAttribute("inert") !== "inert" || marked.getAttribute("data-layout-cut") !== "" ||
        list.childElementCount !== count || invalidFills() || rows[0].previousElementSibling !== before ||
        rows.at(-1) !== list.lastElementChild ||
        rows.some((row, i) => i ? row.previousElementSibling !== rows[i - 1] : row.parentElement !== list)) {
      cancel();
    }
  };

  const advance = async () => {
    app.setAttribute("inert", "inert");
    app.classList.add(styles.preparingApp);
    owner.classList.add(styles.preparingScroll);
    document.body.appendChild(loading);
    window.addEventListener("pagehide", cancel);
    marked?.setAttribute("data-layout-cut", "");
    if (isDirectNavigation(entry)) {
      // Let the caller reset the workspace scroll before laying out the first eight rows.
      shellPending = true;
      section.setAttribute("data-layout-shell", "first-layout");
      await scheduler.yield();
      check();
      if (!marked) return;
      restoreSection();
      void owner.scrollHeight;
    }
    while (marked) {
      await scheduler.yield();
      check();
      if (!marked) return;
      next += increment;
      if (next >= rows.length || rows[next - 1].hasAttribute("data-layout-cut")) {
        cancel();
      } else {
        marked.removeAttribute("data-layout-cut");
        marked = rows[next - 1];
        marked.setAttribute("data-layout-cut", "");
      }
      // Complete this batch's natural layout before the next yield or paint.
      void owner.scrollHeight;
    }
  };
  void advance().catch(cancel);
  return { cancel, check, get pending() { return !!marked; } };
}
