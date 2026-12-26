"use client";

import {
  ChartNoAxesCombined,
  Ellipsis,
  ArrowDownUp,
  ArrowUpRight,
  BoxSelect,
  ChartNoAxesColumnIncreasing,
  Lock,
  Minus,
  MousePointer2,
  MoveVertical,
  Ruler,
  Redo2,
  Tag,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
} from "lucide-react";

import { useRef } from "react";

import type { DrawingTool } from "../../lib/chart/drawings";
import "./drawing-toolbar.css";

const tools: Array<{
  value: DrawingTool;
  label: string;
  icon: typeof MousePointer2;
}> = [
  { value: "cursor", label: "选择", icon: MousePointer2 },
  { value: "trend-line", label: "趋势线", icon: TrendingUp },
  { value: "horizontal-line", label: "水平线", icon: Minus },
  { value: "vertical-line", label: "垂直线", icon: MoveVertical },
  { value: "rectangle", label: "矩形区间", icon: BoxSelect },
  { value: "arrow", label: "箭头", icon: ArrowUpRight },
  { value: "parallel-channel", label: "平行通道", icon: ChartNoAxesColumnIncreasing },
  { value: "fibonacci", label: "斐波那契回撤", icon: ChartNoAxesCombined },
  { value: "price-label", label: "价格标注", icon: Tag },
  { value: "text", label: "文字标注", icon: Type },
  { value: "measure", label: "区间测量", icon: Ruler },
  { value: "long-risk-reward", label: "做多盈亏比", icon: TrendingUp },
  { value: "short-risk-reward", label: "做空盈亏比", icon: ArrowDownUp },
];

type Props = {
  compact?: boolean;
  activeTool: DrawingTool;
  canUndo: boolean;
  canRedo: boolean;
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
  const moreTools = compact
    ? tools.filter(tool => !compactPrimary.includes(tool.value))
    : tools.slice(3);
  const activeMoreTool = moreTools.find(tool => tool.value === activeTool);
  const renderTool = (tool: (typeof tools)[number]) => {
    const Icon = tool.icon;
    const title = tool.value === "text" ? `${tool.label}（快捷键 T）` : tool.label;
    return (
      <button
        key={tool.value}
        className={activeTool === tool.value ? "active" : ""}
        aria-label={tool.label}
        aria-pressed={activeTool === tool.value}
        title={title}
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
    <div className="drawing-toolbar" aria-label="绘图工具">
      {(compact ? compactPrimary.map(value => tools.find(tool => tool.value === value)!) : tools.slice(0, 3)).map(renderTool)}
      <details className={`drawing-more${activeMoreTool ? " has-active-tool" : ""}`} ref={moreRef} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeMoreMenu(true); } }}>
        <summary
          title={activeMoreTool ? `更多绘图工具 · 当前：${activeMoreTool.label} · 按 ? 查看快捷键` : "更多绘图工具 · 按 ? 查看快捷键"}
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
          }}><MoveVertical size={19} /></button>}
          {moreTools.map(renderTool)}
        </div>
      </details>
      <div className="drawing-divider" />
      <button
        className={allLocked ? "active" : ""}
        aria-label={allLocked ? "解锁全部图形" : "锁定全部图形"}
        aria-pressed={allLocked}
        title={allLocked ? "解锁全部图形" : "锁定全部图形"}
        disabled={readOnly}
        onClick={onToggleLock}
      >
        <Lock size={18} />
      </button>
      <button
        aria-label="撤销绘图"
        title="撤销"
        disabled={readOnly || !canUndo}
        onClick={onUndo}
      >
        <Undo2 size={18} />
      </button>
      <button
        aria-label="重做绘图"
        title="重做"
        disabled={readOnly || !canRedo}
        onClick={onRedo}
      >
        <Redo2 size={18} />
      </button>
      <button aria-label="清空绘图" title="清空绘图" disabled={readOnly} onClick={onClear}>
        <Trash2 size={18} />
      </button>
    </div>
  );
}
