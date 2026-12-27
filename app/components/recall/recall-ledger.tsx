"use client";

import { PanelLeftClose } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import { formatMarketCursor } from "./recall-format";

const WIDTH = 240;

function useLedgerSlide(open: boolean) {
  const panel = useRef<HTMLElement>(null);
  const distance = useRef(0);
  useLayoutEffect(() => {
    const node = panel.current;
    const shell = node?.closest<HTMLElement>(".recall-chart-shell");
    const face = node?.firstElementChild;
    if (!node || !shell || !face) return;
    const from = distance.current;
    const to = open ? WIDTH : 0;
    const animations: Animation[] = [];
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    function finish() {
      for (const animation of animations) animation.cancel();
      animations.length = 0;
      shell!.style.setProperty("--ledger-space", `${to}px`);
      node!.style.transform = `translateX(${to - WIDTH}px)`;
      node!.style.visibility = open ? "visible" : "hidden";
      distance.current = to;
    }
    if (!reduced || reduced.matches || Math.abs(to - from) < 1 || !node.animate) {
      finish();
      return;
    }

    // Use the full chart under the moving edge. Only the settled dock changes
    // the plot width. Keep the legend and attribution attached to that edge.
    shell.style.setProperty("--ledger-space", "0px");
    node.style.visibility = "visible";
    const timing: KeyframeAnimationOptions = {
      duration: Math.max(85, (open ? 210 : 180) * Math.abs(to - from) / WIDTH),
      easing: open ? "cubic-bezier(.18,.85,.26,1)" : "cubic-bezier(.58,0,.24,1)",
      fill: "both",
    };
    const frame = (x: number) => ({ transform: `translateX(${x}px)` });
    const slide = node.animate([frame(from - WIDTH), frame(to - WIDTH)], timing);
    const stops = [from, ...([224].filter(x => x > Math.min(from, to) && x < Math.max(from, to))), to];
    animations.push(slide, face.animate(stops.map(x => ({
      ...frame((WIDTH - x) * .65), offset: (x - from) / (to - from), opacity: Math.max(0, (x - 224) / 16),
    })), timing));
    shell.querySelectorAll(".chart-ohlc, .chart-ma-legend, #tv-attr-logo").forEach(legend => {
      animations.push(legend.animate([{ translate: `${from}px` }, { translate: `${to}px` }], timing));
    });
    slide.onfinish = finish;
    const width = shell.clientWidth;
    const observer = new ResizeObserver(() => { if (width !== shell.clientWidth) finish(); });
    observer.observe(shell);
    reduced.addEventListener("change", finish);
    window.addEventListener("resize", finish);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", finish);
      window.removeEventListener("resize", finish);
      slide.onfinish = null;
      if (!animations.length) return;
      distance.current = Math.min(WIDTH, Math.max(0, WIDTH + new DOMMatrix(getComputedStyle(node).transform).m41));
      animations.forEach(animation => animation.cancel());
    };
  }, [open]);
  return panel;
}

type Props = {
  open: boolean;
  episode: TradeEpisode;
  episodes: TradeEpisode[];
  roundNumber: (item: TradeEpisode, index: number) => number;
  onEpisodeChange: (id: string) => void;
  market: string;
  fills: TradeExecution[];
  quantity?: string;
  onClose: () => void;
  onSelect?: (id: string) => void;
  onFirst?: () => void;
  selectedId?: string;
  children: ReactNode;
};

export function RecallLedger({
  open, episode, episodes, roundNumber, onEpisodeChange, market, fills, quantity,
  onClose, onSelect, onFirst, selectedId, children,
}: Props) {
  const panel = useLedgerSlide(open);
  const [records, setRecords] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const days = useMemo(() => {
    const result = new Map<string, { fill: TradeExecution; time: string; exact: string }[]>();
    for (let i = fills.length - 1; i >= 0; i--) {
      const fill = fills[i];
      const precise = executionHasExactTime(fill);
      const exact = precise ? formatMarketCursor(fill.executedAt, market) : fill.executedAt.slice(0, 10);
      const day = exact.slice(0, 10);
      if (!result.has(day)) result.set(day, []);
      result.get(day)!.push({ fill, time: precise ? exact.slice(11, 19) : "仅日期", exact });
    }
    return [...result];
  }, [fills, market]);
  const last = fills.at(-1)?.id;
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [last, fills.length]);

  return (
    <aside id="recall-ledger" ref={panel} inert={!open} aria-hidden={!open} aria-label="本回合交易">
      <div className="ledger-body">
        <div className="ledger-title">
          <strong>本回合交易</strong>
          <select aria-label="切换所属回合" value={episode.id} onChange={event => onEpisodeChange(event.target.value)}>
            {episodes.map((item, index) => <option key={item.id} value={item.id}>第 {roundNumber(item, index)} 回合</option>)}
          </select>
          <button type="button" aria-label="收起交易列表" onClick={onClose}><PanelLeftClose size={16} /></button>
        </div>
        <div className="ledger-tabs" role="group" aria-label="交易列表视图">
          <button type="button" aria-pressed={!records} onClick={() => setRecords(false)}>成交明细</button>
          <button type="button" aria-pressed={records} onClick={() => setRecords(true)}>决策记录</button>
        </div>
        <div className="ledger-rows" ref={scroll} hidden={records}>
          {!days.length && <div className="ledger-empty">目前未显示成交
            {onFirst && <button type="button" onClick={onFirst}>前进到第一笔</button>}
          </div>}
          {days.map(([day, rows]) => <section key={day}>
            <h3>{day}<span>{rows.length} 笔</span></h3>
            {rows.map(({ fill, time, exact }) => {
              const side = fill.side === "buy" ? "买入" : "卖出";
              const label = `${exact} ${side} ${fill.quantity} 股 × ${fill.price}`;
              return <button type="button" key={fill.id} data-side={fill.side} className="ledger-fill"
                aria-current={selectedId === fill.id ? "true" : undefined} disabled={!onSelect}
                aria-label={onSelect ? `${label}，定位到该笔成交并打开复盘评论` : label} title={label}
                onClick={() => onSelect?.(fill.id)}>
                <b>{side}</b><span>{fill.quantity} 股</span><time>{time}</time><strong>{fill.price}</strong>
              </button>;
            })}
          </section>)}
        </div>
        <div className="ledger-decisions" hidden={!records}>{children}</div>
        <div className="ledger-total"><span>已显示 {fills.length} 笔</span>
          <span title={quantity}>持仓 {quantity === undefined ? "待核对" : `${quantity} 股`}</span>
        </div>
      </div>
    </aside>
  );
}
