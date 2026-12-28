import type { KeyboardEvent } from "react";

// Move focus within one segment group. Native Enter/Space activates the focused button.
export function moveSegmentFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing ||
    (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
  ) return;

  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
    ':scope > button:is([role="tab"],[aria-pressed],[data-segment]):enabled:not([hidden])',
  ));
  const index = buttons.findIndex((button) => button === event.target);
  if (index < 0 || buttons.length < 2) return;
  event.preventDefault();
  const step = event.key === "ArrowRight" ? 1 : -1;
  buttons[(index + step + buttons.length) % buttons.length].focus();
}
