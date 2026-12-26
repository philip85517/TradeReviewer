import { useLayoutEffect, useRef, type MouseEvent } from "react";

// At either end of a list Chrome blurs the newly disabled page button.
export function usePagerFocus(page: number) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const button = trigger.current;
    trigger.current = null;
    if (!button?.disabled || !button.isConnected) return;
    const owner = button.ownerDocument;
    if (owner.activeElement !== owner.body && owner.activeElement !== button) return;
    button.closest("nav")?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
  }, [page]);

  return (event: MouseEvent<HTMLElement>) => {
    const active = event.currentTarget.ownerDocument.activeElement;
    trigger.current = active instanceof HTMLButtonElement && active === event.target ? active : null;
  };
}
