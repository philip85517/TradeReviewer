import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecallStageNoteEditor } from "./recall-stage-note-editor";

afterEach(cleanup);

const cutoff = { cursor: "2026-04-09T16:00:00.000Z", executionCursor: "__recall_before_first_execution__" };

describe("RecallStageNoteEditor", () => {
  it("shows the stage question and edits ordinary notes independently", () => {
    const onChange = vi.fn();
    render(<RecallStageNoteEditor phase="pre-entry" knowledgeCutoff={cutoff} onChange={onChange} />);
    expect(screen.getByText("准备在什么条件下入场？")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "阶段笔记：准备在什么条件下入场？" }), { target: { value: "等待突破" } });
    expect(onChange).toHaveBeenCalledWith("等待突破");
  });

  it("makes a future-seen note visibly a supplement and keeps history read-only", () => {
    render(<RecallStageNoteEditor
      phase="holding"
      note={{ version: 1, id: "n", phase: "holding", scope: "global", decisionId: "global", text: "原始判断", source: "original", knowledgeCutoff: cutoff, hasSeenFuture: false, createdAt: cutoff.cursor, updatedAt: cutoff.cursor }}
      hasSeenFuture
      readOnly
      knowledgeCutoff={cutoff}
    />);
    expect(screen.getByText("补记")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "阶段笔记：接下来怎么管理仓位？" })).toHaveAttribute("readonly");
    expect(screen.getByText(/原始判断不变/)).toBeInTheDocument();
  });
});
