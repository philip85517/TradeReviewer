"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Crosshair, Eye, EyeOff, Lock, Trash2, Unlock } from "lucide-react";

import type { DrawingCommand } from "../../lib/chart/drawing-commands";
import type { NormalizedDrawing } from "../../lib/chart/drawings";

type Props = {
  drawings: NormalizedDrawing[];
  onCommand: (command: DrawingCommand) => void;
  onSelectDrawing: (id: string | null) => void;
  selectedDrawingId: string | null;
  readOnly?: boolean;
  /** The host owns the open state; Esc closes only this layer surface. */
  onClose?: () => void;
};

const labels: Record<NormalizedDrawing["tool"], string> = {
  ray: "射线", "rotated-rectangle": "斜矩形框", "price-note": "价格注释",
  "trend-line": "趋势线", "horizontal-line": "水平线", "vertical-line": "垂直线", rectangle: "矩形区间", arrow: "箭头", "parallel-channel": "平行通道", fibonacci: "斐波那契回撤", "price-label": "价格标注", text: "文字标注", measure: "区间测量", "long-risk-reward": "做多盈亏比", "short-risk-reward": "做空盈亏比",
};

function RecallLayerNameInput({
  name,
  drawingId,
  readOnly,
  onSelectDrawing,
  onCommand,
}: {
  name: string;
  drawingId: string;
  readOnly: boolean;
  onSelectDrawing: (id: string | null) => void;
  onCommand: (command: DrawingCommand) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const interactingRef = useRef(false);
  const tooltipId = `drawing-layer-name-${drawingId}`;
  const [value, setValue] = useState(name);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });

  const measure = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const rect = input.getBoundingClientRect();
    const visible = rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    const nextOverflowing = visible && input.scrollWidth > input.clientWidth + 1;
    if (!visible || !nextOverflowing || !interactingRef.current) setOpen(false);
    if (visible && nextOverflowing && interactingRef.current) {
      const panel = input.closest<HTMLElement>(".drawing-layers-panel")?.getBoundingClientRect();
      setPosition({ left: (panel?.right ?? rect.right) + 8, top: rect.top + rect.height / 2 });
      setOpen(true);
    }
  }, []);

  useLayoutEffect(() => {
    if (interactingRef.current) measure();
  }, [measure, value]);
  useEffect(() => {
    if (!open) return;
    const hide = (event: Event) => {
      // Typing scrolls the caret horizontally without moving the input.
      if (event.target === inputRef.current) return;
      interactingRef.current = false;
      setOpen(false);
    };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  const showTooltip = () => {
    const input = inputRef.current;
    if (!input) return;
    interactingRef.current = true;
    measure();
  };
  const commit = (nextValue: string) => {
    const next = nextValue.trim();
    if (!next) {
      setValue(name);
    } else if (next !== name) {
      onCommand({ type: "rename", id: drawingId, name: next });
    }
  };

  return <>
    <input
      ref={inputRef}
      aria-label={`重命名${name}`}
      aria-describedby={open ? tooltipId : undefined}
      value={value}
      disabled={readOnly}
      onFocus={() => { onSelectDrawing(drawingId); showTooltip(); }}
      onMouseEnter={showTooltip}
      onMouseLeave={() => { interactingRef.current = false; setOpen(false); }}
      onChange={(event) => setValue(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      onBlur={(event) => { interactingRef.current = false; setOpen(false); commit(event.currentTarget.value); }}
    />
    {open && <span id={tooltipId} role="tooltip" className="drawing-layer-name-tooltip" style={{ left: position.left, top: position.top }}>{value}</span>}
  </>;
}

export function DrawingLayersPanel({ drawings, onCommand, onSelectDrawing, selectedDrawingId, readOnly = false, onClose }: Props) {
  const sorted = [...drawings].sort((a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0));
  const eligibleIds = sorted.map((drawing) => drawing.id);
  const isRecallLayers = Boolean(onClose);
  if (sorted.length === 0) return <p className="drawing-layers-empty">暂无绘图图层</p>;
  return (
    <div
      className="drawing-layers-panel"
      aria-label="绘图图层"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onClose) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      {sorted.map((drawing, index) => {
        const name = drawing.name ?? labels[drawing.tool];
        const isTop = index === 0;
        const isBottom = index === sorted.length - 1;
        return <div className={`drawing-layer ${selectedDrawingId === drawing.id ? "selected" : ""}`} key={drawing.id}>
          <button className="drawing-layer-select" aria-label={`选择${name}`} aria-pressed={selectedDrawingId === drawing.id} onClick={() => onSelectDrawing(drawing.id)} title={labels[drawing.tool]}>{onClose ? <Crosshair size={16} /> : labels[drawing.tool]}</button>
          {isRecallLayers
            ? <RecallLayerNameInput key={name} name={name} drawingId={drawing.id} readOnly={readOnly} onSelectDrawing={onSelectDrawing} onCommand={onCommand} />
            : <input aria-label={`重命名${name}`} defaultValue={name} disabled={readOnly} onFocus={() => onSelectDrawing(drawing.id)} onKeyDown={(event) => { if (event.key === "Enter") { event.currentTarget.blur(); } }} onBlur={(event) => { const next = event.currentTarget.value.trim(); if (!next) event.currentTarget.value = name; else if (next !== name) onCommand({ type: "rename", id: drawing.id, name: next }); }} />}
          <div className="drawing-layer-actions">
            <button aria-label={`${drawing.hidden ? "显示" : "隐藏"}${name}`} aria-pressed={!drawing.hidden} disabled={readOnly} onClick={() => onCommand({ type: "toggle-hidden", id: drawing.id })}>{drawing.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
            <button aria-label={`${drawing.locked ? "解锁" : "锁定"}${name}`} aria-pressed={drawing.locked} disabled={readOnly} onClick={() => onCommand({ type: "toggle-locked", id: drawing.id })}>{drawing.locked ? <Lock size={14} /> : <Unlock size={14} />}</button>
            <button aria-label={`上移${name}`} title={isTop ? "已在最上层" : "上移图层"} disabled={readOnly || isTop} onClick={() => onCommand({ type: "move", id: drawing.id, direction: "up", eligibleIds })}><ChevronUp size={14} /></button>
            <button aria-label={`下移${name}`} title={isBottom ? "已在最下层" : "下移图层"} disabled={readOnly || isBottom} onClick={() => onCommand({ type: "move", id: drawing.id, direction: "down", eligibleIds })}><ChevronDown size={14} /></button>
            <button aria-label={`删除${name}`} disabled={readOnly || drawing.locked} onClick={() => onCommand({ type: "delete", id: drawing.id })}><Trash2 size={14} /></button>
          </div>
        </div>;
      })}
    </div>
  );
}
