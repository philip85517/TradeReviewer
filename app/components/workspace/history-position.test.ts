// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readWorkspacePosition, restoreWorkspacePosition } from "./history-position";

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

function rootMarkup() {
  document.body.innerHTML = `<main class="trade-review-app"><nav class="app-shell-rail"><button aria-current="page">分析</button></nav><div class="workspace"><button data-workspace-focus="summary-tab">阶段总结</button><input aria-label="摘要备注" value="草稿内容" /></div></main>`;
  return document.querySelector<HTMLElement>("main.trade-review-app")!;
}

describe("workspace history position", () => {
  it("reads scroll and stable focus without storing form content", () => {
    const root = rootMarkup();
    const workspace = root.querySelector<HTMLElement>(".workspace")!;
    const control = root.querySelector<HTMLButtonElement>("[data-workspace-focus]")!;
    workspace.scrollTop = 184; control.focus();
    expect(readWorkspacePosition(root)).toEqual({ scrollTop: 184, focus: "data-workspace-focus:summary-tab" });
    expect(JSON.stringify(readWorkspacePosition(root))).not.toContain("草稿内容");
  });

  it("ignores navigation focus while restoring a saved page control", () => {
    const root = rootMarkup();
    const rail = root.querySelector<HTMLButtonElement>(".app-shell-rail button")!;
    const control = root.querySelector<HTMLButtonElement>("[data-workspace-focus]")!;
    rail.focus();
    expect(readWorkspacePosition(root).focus).toBeNull();
    restoreWorkspacePosition(root, { scrollTop: 72, focus: "data-workspace-focus:summary-tab" });
    expect(control).toHaveFocus();
    expect(root.querySelector<HTMLElement>(".workspace")!.scrollTop).toBe(72);
  });

  it("retries until lazy content exists", () => {
    vi.useFakeTimers();
    const root = document.createElement("main"); root.className = "trade-review-app"; document.body.appendChild(root);
    restoreWorkspacePosition(root, { scrollTop: 96, focus: "id:late-control" });
    vi.advanceTimersByTime(32);
    const workspace = document.createElement("div"); workspace.className = "workspace"; workspace.innerHTML = '<button id="late-control">稍后出现</button>'; root.appendChild(workspace);
    vi.advanceTimersByTime(32);
    expect(workspace.scrollTop).toBe(96);
    expect(workspace.querySelector("#late-control")).toHaveFocus();
  });

  it("stops bounded retries after a user operation", () => {
    vi.useFakeTimers();
    const root = document.createElement("main"); root.className = "trade-review-app"; document.body.appendChild(root);
    restoreWorkspacePosition(root, { scrollTop: 96, focus: null });
    root.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    const workspace = document.createElement("div"); workspace.className = "workspace"; root.appendChild(workspace);
    vi.advanceTimersByTime(300);
    expect(workspace.scrollTop).toBe(0);
  });

  it("uses the current rail item only when no control is focused", () => {
    const root = rootMarkup();
    const rail = root.querySelector<HTMLButtonElement>(".app-shell-rail button")!;
    document.body.focus();
    restoreWorkspacePosition(root, { scrollTop: 0, focus: null });
    expect(rail).toHaveFocus();
  });
});
