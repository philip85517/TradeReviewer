"use client";

import {
  Ellipsis,
  Eye,
  EyeOff,
  Lock,
  Layers,
  MousePointer2,
  Redo2,
  Ruler,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";

import { useEffect, useRef } from "react";

import type { DrawingTool } from "../../lib/chart/drawings";
import {
  ArrowIcon,
  FibonacciIcon,
  HorizontalLineIcon,
  LongRiskRewardIcon,
  ParallelChannelIcon,
  PlanPriceIcon,
  PriceLabelIcon,
  PriceNoteIcon,
  RayIcon,
  RectangleIcon,
  RotatedRectangleIcon,
  ShortRiskRewardIcon,
  TrendLineIcon,
  VerticalLineIcon,
} from "./drawing-tool-icons";
import type { DrawingIcon } from "./drawing-tool-icons";
import "./drawing-toolbar.css";

const tools: Array<{
  value: DrawingTool;
  label: string;
  icon: DrawingIcon;
}> = [
  { value: "cursor", label: "选择", icon: MousePointer2 },
  { value: "trend-line", label: "趋势线", icon: TrendLineIcon },
  { value: "ray", label: "射线", icon: RayIcon },
  { value: "horizontal-line", label: "水平线", icon: HorizontalLineIcon },
  { value: "vertical-line", label: "垂直线", icon: VerticalLineIcon },
  { value: "rectangle", label: "矩形区间", icon: RectangleIcon },
  { value: "rotated-rectangle", label: "斜矩形框", icon: RotatedRectangleIcon },
  { value: "arrow", label: "箭头", icon: ArrowIcon },
  { value: "parallel-channel", label: "平行通道", icon: ParallelChannelIcon },
  { value: "fibonacci", label: "斐波那契回撤", icon: FibonacciIcon },
  { value: "price-label", label: "价格标注", icon: PriceLabelIcon },
  { value: "price-note", label: "价格注释", icon: PriceNoteIcon },
  { value: "text", label: "文字标注", icon: Type },
  { value: "measure", label: "区间测量", icon: Ruler },
  { value: "long-risk-reward", label: "做多盈亏比", icon: LongRiskRewardIcon },
  { value: "short-risk-reward", label: "做空盈亏比", icon: ShortRiskRewardIcon },
];

type Props = {
  compact?: boolean;
  activeTool: DrawingTool;
  canUndo: boolean;
  canRedo: boolean;
  drawingsHidden?: boolean;
  onToggleDrawings?: () => void;
  layersOpen?: boolean;
  onToggleLayers?: () => void;
  allLocked: boolean;
  onToolChange: (tool: DrawingTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onToggleLock: () => void;
  onFitPlanPrices?: () => void;
  readOnly?: boolean;
};

export function DrawingToolbar({
  compact = false,
  activeTool,
  canUndo,
  canRedo,
  drawingsHidden,
  onToggleDrawings,
  layersOpen = false,
  onToggleLayers,
  allLocked,
  onToolChange,
  onUndo,
  onRedo,
  onClear,
  onToggleLock,
  onFitPlanPrices,
  readOnly = false,
}: Props) {
  const moreRef = useRef<HTMLDetailsElement>(null);
  const compactPrimary: DrawingTool[] = [
    "cursor",
    "text",
    "trend-line",
    "horizontal-line",
    "parallel-channel",
    "long-risk-reward",
  ];
  const closeMoreMenu = (returnFocus = false) => {
    if (!moreRef.current) return;
    moreRef.current.open = false;
    if (returnFocus) moreRef.current.querySelector("summary")?.focus();
  };
  const hint = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const more = moreRef.current;
    if (!more) return;
    function outside(event: Event) {
      if (more?.open && !more.contains(event.target as Node)) more.open = false;
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  function hideHint() {
    if (hint.current) hint.current.hidden = true;
  }
  function showHint(target: EventTarget) {
    const el = target instanceof Element && target.closest("button, summary");
    if (!el || !hint.current || el.closest(".drawing-more-tools") || moreRef.current?.open) return;
    const rect = el.getBoundingClientRect();
    const name = el.getAttribute("aria-label") ?? "";
    const shortcuts: Record<string, string> = { 趋势线: "线段", 文字标注: "T", 水平线: "H", 平行通道: "P", 撤销绘图: "⌘/Ctrl Z", 重做绘图: "⇧ ⌘/Ctrl Z" };
    hint.current.textContent = shortcuts[name] ? `${name}　${shortcuts[name]}` : name;
    hint.current.style.top = `${rect.top + rect.height / 2}px`;
    hint.current.style.left = `${rect.right + 12}px`;
    hint.current.hidden = false;
  }
  const moreTools = compact
    ? tools.filter(tool => !compactPrimary.includes(tool.value))
    : tools.slice(3);
  const activeMoreTool = moreTools.find(tool => tool.value === activeTool);
  const renderTool = (tool: (typeof tools)[number]) => {
    const Icon = tool.icon;
    const title = tool.value === "trend-line" ? "趋势线（线段）" : tool.value === "text" ? `${tool.label}（快捷键 T）` : tool.label;
    return (
      <button
        key={tool.value}
        className={activeTool === tool.value ? "active" : ""}
        aria-label={tool.label}
        aria-pressed={activeTool === tool.value}
        title={onToggleLayers ? undefined : title}
        disabled={readOnly && tool.value !== "cursor"}
        onClick={(event) => {
          onToolChange(tool.value);
          if (event.currentTarget.closest("details")) closeMoreMenu(true);
        }}
      >
        <Icon size={19} />
      </button>
    );
  };
  return (
    <div className="drawing-toolbar" aria-label="绘图工具"
      onPointerOver={event => showHint(event.target)} onPointerOut={hideHint}
      onFocus={event => { if (event.target.matches(":focus-visible")) showHint(event.target); }}
      onPointerDownCapture={hideHint} onBlur={hideHint} onScroll={hideHint} onKeyDownCapture={hideHint}>
      {onToggleLayers && <div className="drawing-tool-hint" aria-hidden="true" hidden ref={hint} />}
      {(compact ? compactPrimary.map(value => tools.find(tool => tool.value === value)!) : tools.slice(0, 3)).map(renderTool)}
      <details className={`drawing-more${activeMoreTool ? " has-active-tool" : ""}`} ref={moreRef} onKeyDown={(event) => { if (event.key === "Escape" && event.currentTarget.open) { event.preventDefault(); event.stopPropagation(); closeMoreMenu(true); } }}>
        <summary
          title={onToggleLayers ? undefined : activeMoreTool ? `更多绘图工具 · 当前：${activeMoreTool.label} · 按 ? 查看快捷键` : "更多绘图工具 · 按 ? 查看快捷键"}
          aria-label={activeMoreTool ? `更多绘图工具，当前选择：${activeMoreTool.label}` : "更多绘图工具"}
          data-active-tool={activeMoreTool?.value}
        >
          {activeMoreTool ? <activeMoreTool.icon size={19} /> : <Ellipsis size={19} />}
          {activeMoreTool && <span className="drawing-more-active-indicator" aria-hidden="true" />}
          <span className="sr-only">更多绘图工具</span>
        </summary>
        <div className="drawing-more-tools">
          {onFitPlanPrices && <button type="button" aria-label="显示计划价格" title="显示计划价格" style={{ width: 44, height: 44 }} onClick={() => {
            onFitPlanPrices();
            closeMoreMenu(true);
          }}><PlanPriceIcon size={19} /></button>}
          {moreTools.map(renderTool)}
        </div>
      </details>
      <div className="drawing-divider" />
      {onToggleLayers && (
        <button
          type="button"
          aria-label={layersOpen ? "关闭图层管理" : "打开图层管理"}
          aria-pressed={layersOpen}
          className={layersOpen ? "active" : ""}
          onClick={onToggleLayers}
        >
          <Layers size={18} />
        </button>
      )}
      {onToggleDrawings && (
        <button
          type="button"
          aria-label={drawingsHidden ? "恢复显示图形" : "临时隐藏全部图形"}
          aria-pressed={drawingsHidden}
          title={onToggleLayers ? undefined : `${drawingsHidden ? "恢复显示图形" : "临时隐藏全部图形"}（不改变图层与快照）`}
          className={drawingsHidden ? "active" : ""}
          onClick={onToggleDrawings}
        >
          {drawingsHidden ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      )}
      <button
        className={allLocked ? "active" : ""}
        aria-label={allLocked ? "解锁全部图形" : "锁定全部图形"}
        aria-pressed={allLocked}
        title={onToggleLayers ? undefined : allLocked ? "解锁全部图形" : "锁定全部图形"}
        disabled={readOnly}
        onClick={onToggleLock}
      >
        <Lock size={18} />
      </button>
      <button
        aria-label="撤销绘图"
        title={onToggleLayers ? undefined : "撤销"}
        disabled={readOnly || !canUndo}
        onClick={onUndo}
      >
        <Undo2 size={18} />
      </button>
      <button
        aria-label="重做绘图"
        title={onToggleLayers ? undefined : "重做"}
        disabled={readOnly || !canRedo}
        onClick={onRedo}
      >
        <Redo2 size={18} />
      </button>
      <button aria-label="清空绘图" title={onToggleLayers ? undefined : "清空绘图"} disabled={readOnly} onClick={onClear}>
        <Trash2 size={18} />
      </button>
    </div>
  );
}
