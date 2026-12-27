import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useRecallShortcuts } from "./use-recall-shortcuts";

afterEach(() => vi.restoreAllMocks());

function Harness({ nextBar = vi.fn() }: { nextBar?: () => void }) {
  const shortcuts = useRecallShortcuts({
    modalOpen: false,
    replayReady: true,
    historyMode: false,
    navigationLocked: false,
    canPlay: true,
    changeDrawingHistory: vi.fn(),
    selectText: vi.fn(),
    nextBar,
    previousBar: vi.fn(),
    nextDecision: vi.fn(),
    previousDecision: vi.fn(),
    togglePlaying: vi.fn(),
    pause: vi.fn(),
  });

  return (
    <section aria-label="复盘" onKeyDown={shortcuts.handleWorkspaceKeyDown}>
      <div className="drawing-toolbar">
        <button type="button" aria-label="更多绘图工具">更多</button>
      </div>
      <div tabIndex={0} aria-label="图表">图表</div>
    </section>
  );
}

it("keeps ArrowRight in the drawing toolbar from advancing replay", () => {
  const nextBar = vi.fn();
  render(<Harness nextBar={nextBar} />);

  fireEvent.keyDown(screen.getByRole("button", { name: "更多绘图工具" }), { key: "ArrowRight" });
  expect(nextBar).not.toHaveBeenCalled();

  fireEvent.keyDown(screen.getByLabelText("图表"), { key: "ArrowRight" });
  expect(nextBar).toHaveBeenCalledOnce();
});
