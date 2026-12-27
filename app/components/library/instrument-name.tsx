import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { InstrumentPresentation } from "../../lib/instruments/instrument-presentation";
import styles from "./instrument-name.module.css";

export function InstrumentName({ name, descriptionId, bold = false }: {
  name: InstrumentPresentation;
  descriptionId?: string;
  bold?: boolean;
}) {
  const label = useRef<HTMLElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const full = name.originalName !== name.primaryName ? name.originalName : undefined;

  // The row remains the only tab stop and owns the click action.
  useEffect(() => {
    const row = label.current?.closest("button");
    if (!full || !row) return;
    const focus = () => { if (row.matches(":focus-visible")) setOpen(true); };
    const close = () => setOpen(false);
    row.addEventListener("focus", focus);
    row.addEventListener("blur", close);
    return () => {
      row.removeEventListener("focus", focus);
      row.removeEventListener("blur", close);
    };
  }, [full]);

  useLayoutEffect(() => {
    const anchor = label.current;
    const bubble = tip.current;
    if (!open || !anchor || !bubble) return;
    const box = anchor.getBoundingClientRect();
    const row = anchor.closest("button")?.getBoundingClientRect() ?? box;
    const { width, height } = bubble.getBoundingClientRect();
    bubble.style.left = Math.min(0, window.innerWidth - 12 - box.left - width) + "px";
    // Keep the price and quantity visible even when they wrap onto several lines.
    const above = row.top - height - 4;
    bubble.style.top = ((above >= 4 ? above : row.bottom + 4) - box.top) + "px";
    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("keydown", escape, options);
    document.addEventListener("pointerdown", close, options);
    window.addEventListener("resize", close, options);
    window.addEventListener("scroll", close, options);
    return () => controller.abort();
  }, [open, full]);

  const Tag = bold ? "strong" : "span";
  return (
    <Tag
      ref={label}
      className={styles.label}
      onPointerEnter={event => { if (full && event.pointerType !== "touch") setOpen(true); }}
      onPointerLeave={event => { if (event.pointerType !== "touch") setOpen(false); }}
      onPointerDown={event => { if (full && event.pointerType === "touch") setOpen(true); }}
    >
      {name.primaryName}
      {full && <span id={descriptionId} hidden={!open} ref={tip} role={open ? "tooltip" : undefined} aria-hidden="true" className={styles.tip}>{full}</span>}
    </Tag>
  );
}
