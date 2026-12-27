"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

export type SearchableInstrument = {
  id: string;
  name: string;
  symbol: string;
  market: string;
};

const BUNDLED_DEMO: SearchableInstrument = {
  id: "demo:XPEV",
  name: "小鹏汽车",
  symbol: "XPEV",
  market: "NYSE",
};

type Props = {
  open: boolean;
  instruments: SearchableInstrument[];
  onClose: () => void;
  onSelectInstrument: (instrumentId: string) => void;
  triggerRef?: RefObject<HTMLElement | null>;
  /** The identity shown in the toolbar. It is deliberately not an option. */
  currentInstrument?: SearchableInstrument;
};

export function InstrumentSearchPopover({
  open,
  instruments,
  onClose,
  onSelectInstrument,
  triggerRef,
  currentInstrument,
}: Props) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const results = useMemo(() => {
    const availableInstruments = instruments.length > 0 ? instruments : [BUNDLED_DEMO];
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return availableInstruments;
    const ranked = availableInstruments.flatMap((instrument, index) => {
      const symbol = instrument.symbol.toLocaleLowerCase();
      const name = instrument.name.toLocaleLowerCase();
      const market = instrument.market.toLocaleLowerCase();
      const rank = symbol === normalizedQuery
        ? 0
        : symbol.startsWith(normalizedQuery)
          ? 1
          : name.startsWith(normalizedQuery)
            ? 2
            : symbol.includes(normalizedQuery)
              ? 3
              : name.includes(normalizedQuery)
                ? 4
                : market.includes(normalizedQuery)
                  ? 5
                  : undefined;
      return rank === undefined ? [] : [{ instrument, rank, index }];
    });
    // Keep the source order for equal matches. It makes a same-symbol pair
    // predictable while still putting an exact code ahead of a name hit.
    return ranked
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ instrument }) => instrument);
  }, [instruments, query]);

  const close = () => {
    onClose();
    triggerRef?.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    popoverRef.current
      ?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !popoverRef.current?.contains(target) &&
        !triggerRef?.current?.contains(target)
      ) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  });

  if (!open) return null;
  const selectedIndex = Math.min(activeIndex, Math.max(0, results.length - 1));

  const select = (instrument: SearchableInstrument) => {
    onSelectInstrument(instrument.id);
    close();
  };

  return (
    <div className="chart-popover instrument-search-popover" ref={popoverRef} role="dialog" aria-label="搜索标的">
      {currentInstrument && (
        <div className="instrument-search-current" aria-label="当前标的">
          <span>当前标的</span>
          <strong>{currentInstrument.name || "未提供全名"}</strong>
          <small>{currentInstrument.symbol} · {currentInstrument.market}</small>
        </div>
      )}
      <label className="instrument-search-field">
        <span>切换标的</span>
        <input
          ref={inputRef}
          type="search"
          role="searchbox"
          aria-label="搜索标的"
          placeholder="输入名称或代码"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && results.length > 0) {
              event.preventDefault();
              setActiveIndex((index) => (index + 1) % results.length);
            }
            if (event.key === "ArrowUp" && results.length > 0) {
              event.preventDefault();
              setActiveIndex((index) => (index - 1 + results.length) % results.length);
            }
            if (event.key === "Enter" && results[selectedIndex]) {
              event.preventDefault();
              select(results[selectedIndex]);
            }
          }}
        />
      </label>
      <div role="listbox" aria-label="搜索结果">
        {results.length === 0 ? (
          <p className="popover-empty">没有匹配的标的</p>
        ) : (
          results.map((instrument, index) => (
            <button
              className="instrument-search-option"
              key={instrument.id}
              role="option"
              aria-selected={selectedIndex === index}
              onMouseMove={() => setActiveIndex(index)}
              onClick={() => select(instrument)}
            >
              {instrument.name} {instrument.symbol} {instrument.market}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
