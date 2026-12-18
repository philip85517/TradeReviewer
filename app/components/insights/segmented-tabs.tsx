import type { KeyboardEvent } from "react";
import styles from "./segmented-tabs.module.css";

type Props<Id extends string> = {
  options: readonly {
    id: Id;
    label: string;
    disabled?: boolean;
    buttonId?: string;
    controls?: string;
  }[];
  value: Id;
  onChange: (value: Id) => void;
  ariaLabel: string;
  selection: "selected" | "pressed";
};

// Move focus within this group only. Native button activation commits Enter/Space.
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const count = buttons.length;
  let next: number;
  switch (event.key) {
    case "Home": next = 0; break;
    case "End": next = count - 1; break;
    case "Escape": next = buttons.findIndex((button) => button.tabIndex === 0); break;
    case "ArrowLeft":
    case "ArrowUp": next = (index + count - 1) % count; break;
    case "ArrowRight":
    case "ArrowDown": next = (index + 1) % count; break;
    default: return;
  }
  event.preventDefault();
  buttons[next]?.focus();
}

export function SegmentedTabs<Id extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  selection,
}: Props<Id>) {
  const isTab = selection === "selected";
  return (
    <div className={styles.segmented} role={isTab ? "tablist" : "group"} aria-label={ariaLabel} onKeyDown={moveFocus}>
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            className={styles.option}
            key={option.id}
            id={option.buttonId}
            type="button"
            role={isTab ? "tab" : undefined}
            aria-selected={isTab ? selected : undefined}
            aria-pressed={isTab ? undefined : selected}
            aria-controls={option.controls}
            disabled={option.disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
