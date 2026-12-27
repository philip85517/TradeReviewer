"use client";

import { useEffect, useRef } from "react";

// A drawer can stay mounted behind its history or confirmation dialog.
const modalStack: symbol[] = [];

export function useModalFocus(onClose: () => void, active = true) {
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!active) return;
    const owner = Symbol();
    modalStack.push(owner);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusableSelector =
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      [...(dialog?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])]
        .filter((element) => element.tabIndex >= 0 && !element.closest('[hidden], [inert], input[type="hidden"]'));
    focusable()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (modalStack.at(-1) !== owner || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (elements.length === 0) return;
      const first = elements[0];
      const last = elements.at(-1) ?? first;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const wasTop = modalStack.at(-1) === owner;
      modalStack.splice(modalStack.indexOf(owner), 1);
      if (wasTop) previouslyFocused?.focus();
    };
  }, [active]);

  return dialogRef;
}
