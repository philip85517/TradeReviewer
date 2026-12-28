import { useEffect, useId, useRef, useState } from "react";

export function MetricCard({ label, value, hint, tone }: {
  label: string;
  value: string;
  hint: string;
  tone?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const popoverId = `strategy-metric-${id.replace(/:/g, "")}`;

  useEffect(() => {
    if (!open) return;
    if (button.current?.closest(".sr-report") && window.matchMedia?.("(min-width: 320px) and (max-width: 1023px)").matches) {
      document.getElementById(popoverId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      button.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open, popoverId]);

  return <div className="st-card st-metric" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <span>{label} <button ref={button} className="st-info" aria-label={`${label}说明`}
      aria-expanded={open} aria-controls={popoverId}
      onClick={() => setOpen(value => !value)}>ⓘ</button></span>
    {open && <div id={popoverId} className="st-info-popover" role="dialog" aria-label={`${label}说明`}>
      <span>{hint}</span>
      <button type="button" className="st-info-popover-close" aria-label={`关闭${label}说明`}
        onClick={() => { setOpen(false); button.current?.focus({ preventScroll: true }); }}>×</button>
    </div>}
    <strong className={value.length > 12 ? `${tone ?? ""} st-long-value` : tone}>{value}</strong>
  </div>;
}
