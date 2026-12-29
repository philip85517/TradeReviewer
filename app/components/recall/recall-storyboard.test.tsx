import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecallDocument, RecallSnapshot } from "../../lib/recall/types";
import { RecallStoryboard } from "./recall-storyboard";

afterEach(cleanup);
const date = "2026-01-01T00:00:00.000Z";
const snapshot: RecallSnapshot = { id: "holding-image", phase: "holding", decisionId: "d", timeframe: "1D", cursor: date, executionCursor: "e", candles: [], drawings: [], imageDataUrl: "data:image/png;base64,AA==", createdAt: date, updatedAt: date };
const document: RecallDocument = { version: 1, episodeId: "e", revision: 1, decisions: [{ id: "d", executionIds: ["e"] }], snapshots: [snapshot], working: { drawings: [], timeframe: "1D", cursor: date, executionCursor: "e", selectedDecisionId: "d" }, status: "in-progress", updatedAt: date };

describe("RecallStoryboard", () => {
  it("shows missing stages, legacy exclusion and emits a persisted retained selection only", () => {
    const onChangeDocument = vi.fn();
    render(<RecallStoryboard document={document} onChangeDocument={onChangeDocument} />);
    expect(screen.getByText("导出不含当前未留存编辑")).toBeInTheDocument();
    expect(screen.getAllByText("该阶段尚无已留存快照")).toHaveLength(2);
    expect(screen.getByText("缺少已留存全局版本组合，汇总不可用")).toBeInTheDocument();
    expect(screen.getByText(/决策 1 · 第 1 张/)).toBeInTheDocument();
    expect(screen.queryByText(/holding-image/)).not.toBeInTheDocument();
    expect(screen.getByText("最后可见 K 线")).toBeInTheDocument();
    expect(screen.getByText("回放游标（客户端时区）")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("持仓过程代表快照"), { target: { value: "holding-image" } });
    expect(onChangeDocument.mock.calls[0][0]).toMatchObject({ storyboard: { holding: { snapshotId: "holding-image" } }, status: "in-progress" });
  });
  it("formal source uses its own retained images and disables selection edits", () => {
    const formalImage = { ...snapshot, id: "formal", imageDataUrl: "data:image/png;base64,AQ==" };
    const withFormal: RecallDocument = { ...document, lastCompleted: { ...document, snapshots: [formalImage], status: "completed", completedAt: date } };
    const onChangeDocument = vi.fn();
    render(<RecallStoryboard document={withFormal} onChangeDocument={onChangeDocument} />);
    fireEvent.click(screen.getByRole("button", { name: "正式版本" }));
    expect(screen.getByAltText("持仓过程已留存原图")).toHaveAttribute("src", formalImage.imageDataUrl);
    expect(screen.getByLabelText("持仓过程代表快照")).toBeDisabled();
    expect(screen.getByRole("article", { name: "持仓过程 · 正式版本" })).toHaveTextContent("正式版本");
    expect(screen.getByRole("article", { name: "入场前判断 · 正式版本" })).toHaveTextContent("缺少已留存原图");
    expect(onChangeDocument).not.toHaveBeenCalled();
  });
  it("scrolls only the storyboard body after an explicit desktop source switch", () => {
    const formalImage = { ...snapshot, id: "formal", imageDataUrl: "data:image/png;base64,AQ==" };
    const withFormal: RecallDocument = { ...document, lastCompleted: { ...document, snapshots: [formalImage], status: "completed", completedAt: date } };
    const scroller = window.document.createElement("div");
    scroller.className = "recall-replay-more__body";
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 300 },
    });
    window.document.body.appendChild(scroller);
    const { unmount } = render(<RecallStoryboard document={withFormal} onChangeDocument={vi.fn()} />, { container: scroller });
    const heading = scroller.querySelector<HTMLElement>(".recall-storyboard-heading");
    expect(heading).not.toBeNull();
    scroller.scrollTop = 100;
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
    vi.spyOn(heading!, "getBoundingClientRect").mockReturnValue({ top: 160 } as DOMRect);

    fireEvent.click(screen.getByRole("button", { name: "正式版本" }));

    expect(scroller.scrollTop).toBe(152);
    expect(window.scrollY).toBe(0);
    frame.mockRestore();
    vi.unstubAllGlobals();
    unmount();
    scroller.remove();
  });
  it("shows a stale selected reference rather than silently previewing another image", () => {
    render(<RecallStoryboard document={{ ...document, storyboard: { holding: { snapshotId: "deleted" } } }} onChangeDocument={vi.fn()} />);
    expect(screen.getByText("所选快照已删除或被替换，请重新选择")).toBeInTheDocument();
    expect(screen.queryByAltText("持仓过程已留存原图")).not.toBeInTheDocument();
  });
});
