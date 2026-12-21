"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { SharedScope } from "../../app/lib/reviews/shared-scope";
import type { RoomAllocationOptions } from "../../app/lib/reviews/trading-room-allocation";
import type { RoomContributionDimension } from "../../app/lib/reviews/trading-room-contribution";
import type { HoldingsHistoryGranularity } from "../../app/lib/reviews/trading-room-history";

type PanelChoices = {
  allocation: RoomAllocationOptions["dimension"];
  currency: string | undefined;
  contribution: RoomContributionDimension;
  sort: "recent" | "pnl";
  history: {
    scope: string;
    metric: "marketValue" | "unrealizedPnl" | "return";
    granularity: HoldingsHistoryGranularity;
  } | undefined;
};

type Options = Partial<PanelChoices>;
const Choices = createContext<[Options, Dispatch<SetStateAction<Options>>] | null>(null);

// Cards also render on their own. A dashboard keeps only user choices between
// visits, never the computed portfolio, positions, quote data or hover state.
export function usePanelChoice<K extends keyof PanelChoices>(key: K, initial: PanelChoices[K]) {
  const shared = useContext(Choices);
  const [local, setLocal] = useState(initial);
  if (!shared) return [local, setLocal] as const;
  const [values, setValues] = shared;
  return [values[key] ?? initial, (value: PanelChoices[K]) => {
    setValues(previous => ({ ...previous, [key]: value }));
  }] as const;
}

type Props = { workspace: boolean; scope?: SharedScope; children: ReactNode };

export function DashboardPanels({ workspace, scope, children }: Props) {
  const choices = useState<Options>({});
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<{ key: string; top: number; scope: string } | null>(null);
  const identity = JSON.stringify([scope?.nature, scope?.accountIds, scope?.simulationRunId]);
  const active = Boolean(children);

  useLayoutEffect(() => {
    if (!active || !root.current) return;
    const saved = origin.current;
    origin.current = null;
    if (!saved || saved.scope !== identity) return;
    const panel = root.current;
    const button = Array.from(panel.querySelectorAll<HTMLButtonElement>("[data-room-return]"))
      .find(item => item.dataset.roomReturn === saved.key && !item.disabled);
    const page = panel.closest<HTMLElement>(".workspace");
    if (document.activeElement === document.body) {
      (button ?? panel).focus({ preventScroll: true });
    }
    if (!page) return;
    page.scrollTop = saved.top;

    // The first render can be shorter while the holdings worker is running.
    // Retry a clamped position only while the user stays at the source button.
    let applied = page.scrollTop;
    if (!button || applied >= saved.top || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (page.scrollTop !== applied || document.activeElement !== button) {
        observer.disconnect();
        return;
      }
      page.scrollTop = saved.top;
      applied = page.scrollTop;
      if (applied >= saved.top) observer.disconnect();
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [active, identity]);

  if (!active) return null;
  return <Choices.Provider value={choices}>
    {workspace ? <div
      ref={root}
      tabIndex={-1}
      style={{ gridColumn: "1 / -1", minWidth: 0, minHeight: 0, overflow: "auto", overflowAnchor: "none" }}
      onClickCapture={event => {
        const key = event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-room-return]")?.dataset.roomReturn
          : undefined;
        const page = event.currentTarget.closest(".workspace");
        origin.current = key ? { key, top: page?.scrollTop ?? 0, scope: identity } : null;
      }}
    >{children}</div> : children}
  </Choices.Provider>;
}
