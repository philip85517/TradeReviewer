import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StrategyDefinition } from "../../lib/contracts/strategy";
import type { StrategyAttributionResponse } from "../../lib/insights/strategy-attribution";
import { LinkedReviews } from "./linked-reviews";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const definition: StrategyDefinition = {
  id: "strategy-1",
  name: "键盘路径",
  market: "CN",
  currency: "CNY",
  kind: "daily-relative-strength-demo",
  description: "测试策略",
  rules: { entry: [], risk: [], exit: [] },
  input: {
    kind: "isolated-demo",
    provider: "test",
    version: "1",
    calendar: "CN",
    universe: [],
    currency: "CNY",
    explicitFixture: true,
  },
  version: 1,
  versionId: "version-1",
  archived: false,
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: "2025-01-01T00:00:00.000Z",
};

const response = (episodes: StrategyAttributionResponse["episodes"]): StrategyAttributionResponse => ({
  version: 1,
  generatedAt: "2025-01-01T00:00:00.000Z",
  episodes,
  groups: [],
  exclusions: [],
});

const episode = {
  episodeId: "episode-1",
  accountId: "account-1",
  instrumentId: "CN:000001",
  instrumentSymbol: "000001",
  instrumentName: "测试标的",
  market: "CN",
  startedAt: "2025-01-02T00:00:00.000Z",
  endedAt: null,
  strategyId: "strategy-1",
  strategyVersionId: "version-1",
  strategyVersion: 1,
  strategyName: "键盘路径",
  currency: "CNY",
  netPnl: null,
  netPnlReason: null,
  exits: [],
};

const originals = (["showModal", "close"] as const).map(name =>
  [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)] as const,
);

function installDialogMethods() {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() { this.setAttribute("open", ""); },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() { this.removeAttribute("open"); },
  });
}

describe("LinkedReviews focus contract", () => {
  beforeEach(installDialogMethods);
  afterEach(() => {
    cleanup();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns focus to the dialog after retry replaces the failed control", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.textContent = "关联复盘";
    opener.focus();
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true, json: async () => response([]) }));

    render(<LinkedReviews definition={definition} close={vi.fn()} />);

    await userEvent.click(await screen.findByRole("button", { name: "重试" }));
    await screen.findByText(/尚无关联的实盘复盘/);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭" }));
    opener.remove();
  });

  it("cycles forward and backward through controls without leaving the dialog", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => response([episode]) }));
    render(<LinkedReviews definition={definition} close={vi.fn()} />);

    const close = await screen.findByRole("button", { name: "关闭" });
    const view = await screen.findByRole("button", { name: /查看复盘/ });
    close.focus();
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(view);
    await user.tab();
    expect(document.activeElement).toBe(close);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(view);
    opener.remove();
  });

  it("closes the native dialog when its cancel event is handled", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => response([]) }));
    const close = vi.fn();
    render(<LinkedReviews definition={definition} close={close} />);

    const dialog = await screen.findByRole("dialog");
    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(dialog).not.toHaveAttribute("open");
    opener.remove();
  });
});
