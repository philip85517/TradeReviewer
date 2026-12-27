import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { DrawingTool } from "../../lib/chart/drawings";
import { DrawingToolbar } from "./drawing-toolbar";

afterEach(cleanup);

it("selects an advanced drawing tool through the secondary menu", async () => {
  function Harness() {
    const [tool, setTool] = useState<DrawingTool>("cursor");
    return <><output>{tool}</output><DrawingToolbar activeTool={tool} canUndo={false} canRedo={false} allLocked={false} onToolChange={setTool} onUndo={vi.fn()} onRedo={vi.fn()} onClear={vi.fn()} onToggleLock={vi.fn()} /></>;
  }
  const user = userEvent.setup();
  render(<Harness />);
  expect(screen.getByText("更多绘图工具").closest("details")).not.toHaveAttribute("open");
  await user.click(screen.getByText("更多绘图工具"));
  await user.click(screen.getByRole("button", { name: "文字标注" }));
  expect(screen.getByRole("status")).toHaveTextContent("text");
});

it("keeps the compact priority tools out of the More menu while retaining every legacy tool", () => {
  render(
    <DrawingToolbar
      compact
      activeTool="cursor"
      canUndo={false}
      canRedo={false}
      allLocked={false}
      onToolChange={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onClear={vi.fn()}
      onToggleLock={vi.fn()}
    />,
  );

  const more = screen.getAllByText("更多绘图工具").at(-1)?.closest("details");
  expect(more).not.toBeNull();
  expect(more?.querySelectorAll('button[aria-label="趋势线"]')).toHaveLength(0);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="趋势线"]')).toHaveLength(1);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="垂直线"]')).toHaveLength(1);
  expect(more?.querySelectorAll('button[aria-label="撤销绘图"]')).toHaveLength(0);
  expect(more?.querySelectorAll('button[aria-label="重做绘图"]')).toHaveLength(0);
  expect(more?.querySelectorAll('button[aria-label="锁定全部图形"]')).toHaveLength(0);
  expect(more?.querySelectorAll('button[aria-label="清空绘图"]')).toHaveLength(0);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="撤销绘图"]')).toHaveLength(1);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="重做绘图"]')).toHaveLength(1);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="锁定全部图形"]')).toHaveLength(1);
  expect(more?.parentElement?.querySelectorAll('button[aria-label="清空绘图"]')).toHaveLength(1);
});


it("offers the plan-price action in More and returns keyboard focus", async () => {
  const action = vi.fn(); const user = userEvent.setup();
  const props = { compact: true, activeTool: "cursor" as const, canUndo: false, canRedo: false, allLocked: false, onToolChange: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onClear: vi.fn(), onToggleLock: vi.fn() };
  const { rerender } = render(<DrawingToolbar {...props} onFitPlanPrices={action} />);
  const summary = screen.getByText("更多绘图工具").closest("summary")!;
  summary.focus(); await user.keyboard("{Enter}");
  const button = screen.getByRole("button", { name: "显示计划价格" });
  expect(button.closest("details")).toBe(summary.closest("details"));
  button.focus(); await user.keyboard("{Enter}");
  expect(action).toHaveBeenCalledOnce(); expect(summary.closest("details")).not.toHaveAttribute("open"); expect(summary).toHaveFocus();
  rerender(<DrawingToolbar {...props} />); await user.click(summary); expect(screen.queryByRole("button", {name:"显示计划价格"})).toBeNull();
});

it("keeps a selected secondary tool discoverable after More closes", () => {
  render(
    <DrawingToolbar
      activeTool="rectangle"
      canUndo={false}
      canRedo={false}
      allLocked={false}
      onToolChange={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onClear={vi.fn()}
      onToggleLock={vi.fn()}
    />,
  );

  const summary = screen.getByText("更多绘图工具").closest("summary")!;
  expect(summary).toHaveAttribute("aria-label", "更多绘图工具，当前选择：矩形区间");
  expect(summary).toHaveAttribute("data-active-tool", "rectangle");
  expect(summary.closest("details")).toHaveClass("has-active-tool");
  expect(screen.getByRole("button", { name: "文字标注" })).toHaveAttribute("title", "文字标注（快捷键 T）");
});

it("exposes the optional layer entry in the lower tool rail", async () => {
  const user = userEvent.setup();
  const onToggleLayers = vi.fn();
  render(
    <DrawingToolbar
      activeTool="cursor"
      canUndo={false}
      canRedo={false}
      allLocked={false}
      layersOpen={false}
      onToggleLayers={onToggleLayers}
      onToolChange={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onClear={vi.fn()}
      onToggleLock={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "打开图层管理" }));
  expect(onToggleLayers).toHaveBeenCalledOnce();
});
