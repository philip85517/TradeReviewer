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
  { value: "long-risk-reward", label: "做多盈亏比", icon: ChartNoAxesCombined },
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
  const renderTool = (tool: (typeof tools)[number]) => {
        const Icon = tool.icon;
        return (
          <button
            key={tool.value}
            className={activeTool === tool.value ? "active" : ""}
            aria-label={tool.label}
            aria-pressed={activeTool === tool.value}
            title={tool.label}
            onClick={() => { onToolChange(tool.value); if (moreRef.current) moreRef.current.open = false; }}
          >
            <Icon size={19} />
          </button>
        );
      };
  return (
    <div className="drawing-toolbar" aria-label="绘图工具">
      {(compact ? compactPrimary.map(value => tools.find(tool => tool.value === value)!) : tools.slice(0, 3)).map(renderTool)}
      <details className="drawing-more" ref={moreRef} onKeyDown={(event) => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}>
        <summary title="更多绘图工具"><Ellipsis size={19} /><span className="sr-only">更多绘图工具</span></summary>
        <div className="drawing-more-tools">
          {onFitPlanPrices && <button type="button" aria-label="显示计划价格" title="显示计划价格" style={{ width: 44, height: 44 }} onClick={() => {
            onFitPlanPrices();
            if (moreRef.current) { moreRef.current.open = false; moreRef.current.querySelector("summary")?.focus(); }
          }}><MoveVertical size={19} /></button>}
          {(compact ? tools.filter(tool => !compactPrimary.includes(tool.value)) : tools.slice(3)).map(renderTool)}
        </div>
      </details>
      <div className="drawing-divider" />
      <button
        className={allLocked ? "active" : ""}
        aria-label={allLocked ? "解锁全部图形" : "锁定全部图形"}
        aria-pressed={allLocked}
        title={allLocked ? "解锁全部图形" : "锁定全部图形"}
        onClick={onToggleLock}
      >
        <Lock size={18} />
      </button>
      <button
        aria-label="撤销绘图"
        title="撤销"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 size={18} />
      </button>
      <button
        aria-label="重做绘图"
        title="重做"
        disabled={!canRedo}
        onClick={onRedo}
      >
        <Redo2 size={18} />
      </button>
      <button aria-label="清空绘图" title="清空绘图" onClick={onClear}>
        <Trash2 size={18} />
      </button>
    </div>
  );
}
