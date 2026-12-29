import { useRef, type ChangeEvent, type KeyboardEvent } from "react";

type Prefix = {
  picker: HTMLSelectElement;
  digit: number;
  time: number;
  original: string;
  choose: (value: string) => void;
};

export type GroupEntry = { prefix: number } | { missing: number };

// Native type-ahead cycles through matching prefixes on repeated digits (11, 22).
// Only keep a prefix indefinitely when the caller displays it to the user.
export function useGroupSelect(showEntry?: (entry?: GroupEntry) => void) {
  const pending = useRef<Prefix | null>(null);
  function reset() {
    pending.current = null;
    showEntry?.();
  }

  return (numbers: number[], choose: (value: string) => void) => ({
    onBlur: reset,
    onCompositionStart: showEntry ? reset : undefined,
    onClick: showEntry ? reset : undefined,
    onPointerDown: reset,
    onChange(event: ChangeEvent<HTMLSelectElement>) {
      reset();
      choose(event.currentTarget.value);
    },
    onKeyDown(event: KeyboardEvent<HTMLSelectElement>) {
      const prefix = pending.current;
      reset();
      const { key, currentTarget: picker, timeStamp } = event;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (key !== "Home" && key !== "End" && !/^[0-9]$/.test(key)) return;
      if (window.CSS?.supports?.("selector(:open)") && picker.matches(":open")) return;
      event.preventDefault();
      const options = picker.options;
      if (key === "Home" || key === "End") {
        const value = options[key === "Home" ? 0 : options.length - 1]?.value;
        if (value !== undefined && value !== picker.value) choose(value);
        return;
      }

      const digit = Number(key);
      if (prefix?.picker === picker && (showEntry || timeStamp - prefix.time <= 1000)) {
        // The first digit may have swapped the pair. Resolve both digits against the original pair.
        const number = prefix.digit * 10 + digit;
        const target = options[numbers.indexOf(number)];
        if (!target) showEntry?.({ missing: number });
        prefix.choose(target?.value ?? prefix.original);
        return;
      }
      if (digit && numbers.some((n) => Math.floor(n / 10) === digit)) {
        showEntry?.({ prefix: digit });
        pending.current = { picker, digit, time: timeStamp, original: picker.value, choose };
      }
      const target = options[numbers.indexOf(digit)];
      if (target && target.value !== picker.value) choose(target.value);
    },
  });
}
