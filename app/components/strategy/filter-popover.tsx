"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./filter-popover.css";

type Props = {
  label: string;
  summary: string;
  children: ReactNode;
  apply: (draft: FormData) => void;
};

export function FilterPopover({ label, summary, children, apply }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const summaryId = useId();

  useLayoutEffect(() => {
    const node = dialog.current;
    const anchor = trigger.current;
    if (!open || !node || !anchor) return;
    if (!node.open) {
      if (typeof node.showModal === "function") node.showModal();
      else node.open = true;
    }
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const below = rect.bottom + 6;
      const above = rect.top - height - 6;
      const top = below + height <= innerHeight - 12 ? below : Math.max(12, above);
      node.style.left = Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + "px";
      node.style.top = top + "px";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  function close() {
    dialog.current?.close?.();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="sc-filter-trigger"
        aria-label={label}
        aria-describedby={summaryId}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        筛选 · <span id={summaryId}>{summary}</span>
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="sc-filter-popover"
          aria-label={label}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            event.preventDefault();
            close();
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              apply(new FormData(event.currentTarget));
              close();
            }}
          >
            <h3>{label}</h3>
            {children}
            <footer>
              <button type="button" onClick={close}>取消</button>
              <button type="submit" className="st-primary">应用</button>
            </footer>
          </form>
        </dialog>
      )}
    </>
  );
}
