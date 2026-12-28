import type { KeyboardEvent } from "react";

// Native modal dialogs isolate the page, but Tab can still move into browser chrome.
export function trapDialogTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const dialog = event.currentTarget;
  if (!(event.target instanceof Element) || event.target.closest("dialog") !== dialog) return;
  const stops = Array.from(
    dialog.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]"),
  ).filter(
    (node) =>
      node.closest("dialog") === dialog &&
      node.tabIndex >= 0 &&
      !node.matches(":disabled") &&
      !node.closest("[inert], [hidden]") &&
      node.checkVisibility?.({ visibilityProperty: true }) !== false,
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (event.target !== dialog && first && event.target !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  const next = event.shiftKey ? last : first;
  next?.focus();
  if (next === event.target) next.scrollIntoView?.({ block: "nearest" });
}
