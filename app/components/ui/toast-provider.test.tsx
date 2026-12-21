import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ToastProvider, useToast } from "./toast-provider";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Trigger() {
  const { showToast } = useToast();
  return <button type="button" onClick={() => showToast({ message: "已保存", durationMs: 100 })}>保存</button>;
}

describe("ToastProvider", () => {
  it("renders status feedback in a fixed live region and allows keyboard dismissal", () => {
    render(<ToastProvider><Trigger /></ToastProvider>);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("已保存");
    expect(screen.getByLabelText("通知")).toContainElement(toast);

    toast.focus();
    fireEvent.keyDown(toast, { key: "Escape" });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("pauses its timeout while hovered and resumes after leaving", () => {
    vi.useFakeTimers();
    render(<ToastProvider><Trigger /></ToastProvider>);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const toast = screen.getByRole("status");
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByRole("status")).toBeInTheDocument();

    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(100));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
