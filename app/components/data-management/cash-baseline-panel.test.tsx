import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emptyCashBaselineState,
  type CashBaselineState,
} from "../../lib/cash/cash-model";
import { CashClientError } from "../../lib/cash/cash-client";
import type { CashBaselineStorageState } from "../../lib/cash/cash-baseline-contracts";
import { CashBaselinePanel, useCashBaselinePanel } from "./cash-baseline-panel";

afterEach(cleanup);

const state: CashBaselineState = {
  version: 1,
  records: [{
    id: "cash:live:account-a:CNY",
    scope: { nature: "live", simulationRunId: null },
    accountId: "account-a",
    currency: "CNY",
    balance: "100000",
    asOf: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-26T00:00:00.000Z",
  }],
};

function renderPanel(overrides: Partial<React.ComponentProps<typeof CashBaselinePanel>> = {}) {
  const onSave = vi.fn(async () => true);
  const props: React.ComponentProps<typeof CashBaselinePanel> = {
    state,
    accounts: [{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }],
    nature: "live",
    simulationRunId: null,
    onSave,
    ...overrides,
  };
  return { ...render(<CashBaselinePanel {...props} />), onSave };
}

function HookHarness({ props, active }: { props: React.ComponentProps<typeof CashBaselinePanel> | null; active: boolean }) {
  return useCashBaselinePanel(props, active);
}

describe("CashBaselinePanel", () => {
  it("explains that the editable value is a real cash baseline and shows the selected scope", () => {
    renderPanel();
    expect(screen.getByRole("region", { name: "现金基准" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "现金基准" })).toBeInTheDocument();
    expect(screen.getByText(/不等于参考分配资本/)).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "100000" })).toBeInTheDocument();
    expect(screen.queryByText("当前范围还没有现金基准记录。")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "编辑" })).toBeInTheDocument();
  });

  it("follows a single shared account without removing other account options", () => {
    renderPanel({
      state: emptyCashBaselineState(),
      scopeAccountIds: ["account-b"],
    });

    const account = screen.getByLabelText("账户");
    expect(account).toHaveValue("account-b");
    expect(account).toBeDisabled();
    expect(screen.getByRole("option", { name: "账户 A" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "账户 B" })).toBeInTheDocument();
  });

  it("keeps new drafts separate per account and announces a recovered draft", async () => {
    const user = userEvent.setup();
    renderPanel({ state: emptyCashBaselineState() });

    const account = screen.getByLabelText("账户");
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.selectOptions(account, "account-b");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);

    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "678.91");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);
    expect(screen.getByRole("status")).toHaveTextContent("已恢复账户 账户 A 的未提交草稿");

    await user.selectOptions(account, "account-b");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(678.91);
  });

  it("allows clearing the account selector without losing its draft", async () => {
    const user = userEvent.setup();
    renderPanel({ state: emptyCashBaselineState() });
    const account = screen.getByLabelText("账户");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.selectOptions(account, "");
    expect(account).toHaveValue("");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);
  });

  it("recovers a draft after a global-scope round trip but keeps runtimes isolated", async () => {
    const user = userEvent.setup();
    const view = renderPanel({ state: emptyCashBaselineState(), scopeAccountIds: ["account-a"] });
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "678.91");

    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      scopeAccountIds={[]}
      nature="live"
      simulationRunId={null}
      onSave={vi.fn(async () => true)}
    />);
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(678.91));

    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      scopeAccountIds={[]}
      nature="simulation"
      simulationRunId="run-a"
      onSave={vi.fn(async () => true)}
    />);
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null));

    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      scopeAccountIds={[]}
      nature="live"
      simulationRunId={null}
      onSave={vi.fn(async () => true)}
    />);
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(678.91));
  });

  it("does not resurrect a new draft after a successful save", async () => {
    const user = userEvent.setup();
    renderPanel({ state: emptyCashBaselineState() });
    const account = screen.getByLabelText("账户");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
  });

  it("keeps a newer account draft when an older save resolves after A to B to A", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    const view = renderPanel({ state: emptyCashBaselineState(), onSave });
    const account = screen.getByLabelText("账户");

    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    await user.selectOptions(account, "account-b");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "222");
    await user.selectOptions(account, "account-a");
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "999");

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(999);

    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(999);
    view.unmount();
  });

  it("clears an unchanged recovered draft when its delayed save succeeds", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    renderPanel({ state: emptyCashBaselineState(), onSave });
    const account = screen.getByLabelText("账户");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
    expect(screen.getByRole("status")).toHaveTextContent("已保存现金基准");
  });

  it("does not call a recovered draft unsubmitted while its save is still pending", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    renderPanel({ state: emptyCashBaselineState(), onSave });
    const account = screen.getByLabelText("账户");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    const pendingButton = screen.getByRole("button", { name: "保存现金基准" });
    expect(pendingButton).toHaveFocus();
    expect(pendingButton).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(onSave).toHaveBeenCalledTimes(1);

    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("status")).toHaveTextContent("正在保存现金基准，请等待结果");
    expect(screen.queryByText("未提交草稿")).not.toBeInTheDocument();

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
  });

  it("restores an editable recovered-draft message after a late A-to-B-to-A save failure", async () => {
    const user = userEvent.setup();
    let rejectSave!: (reason: unknown) => void;
    const onSave = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectSave = reject; }));
    renderPanel({ state: emptyCashBaselineState(), onSave });
    const account = screen.getByLabelText("账户");
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.type(amount, "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    expect(screen.getByRole("status")).toHaveTextContent("正在保存现金基准，请等待结果");

    await act(async () => {
      rejectSave(new Error("网络中断"));
      await Promise.resolve();
    });
    expect(screen.getByRole("status")).toHaveTextContent("已恢复账户 账户 A 的未提交草稿");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);
    expect(screen.getByRole("spinbutton", { name: "余额" })).not.toBeDisabled();
  });

  it("does not clear an identical draft after a save from another runtime succeeds late", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    const view = renderPanel({ state: emptyCashBaselineState(), onSave });
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      nature="simulation"
      simulationRunId="run-b"
      onSave={onSave}
    />);
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);
  });

  it("does not clear an active edit when a new-record save from another runtime succeeds late", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    const simulationState: CashBaselineState = {
      version: 1,
      records: [{
        id: "cash:simulation:run-b:account-a:CNY",
        scope: { nature: "simulation", simulationRunId: "run-b" },
        accountId: "account-a",
        currency: "CNY",
        balance: "123.45",
        asOf: "2026-09-03T02:30:00.000Z",
        source: "manual-entry",
        updatedAt: "2026-09-26T00:00:00.000Z",
      }],
    };
    const view = renderPanel({ state: emptyCashBaselineState(), onSave });
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    view.rerender(<CashBaselinePanel
      state={simulationState}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      nature="simulation"
      simulationRunId="run-b"
      onSave={onSave}
    />);
    await user.click(screen.getByRole("button", { name: "编辑" }));

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("group", { name: "编辑现金基准" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123.45);
  });

  it("drops a late conflict after A to B to A without replacing the new draft", async () => {
    const user = userEvent.setup();
    let rejectSave!: (reason: unknown) => void;
    const onSave = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectSave = reject; }));
    renderPanel({ state: emptyCashBaselineState(), onSave });
    const account = screen.getByLabelText("账户");
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "123.45");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    await user.selectOptions(account, "account-b");
    await user.selectOptions(account, "account-a");
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "999");

    await act(async () => {
      rejectSave(new CashClientError(409, "revision-conflict", "版本冲突", {
        ...state.records[0],
        balance: "130000",
        source: "server-a",
        revision: 3,
      }));
      await Promise.resolve();
    });
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(999);
    expect(screen.queryByText("服务器当前值已变化，已保留你的草稿")).not.toBeInTheDocument();
  });

  it("restores a same-account new draft after cancelling an existing-record edit, while reset clears it", async () => {
    const user = userEvent.setup();
    const view = renderPanel({ state: emptyCashBaselineState() });
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.type(amount, "123");
    view.rerender(<CashBaselinePanel
      state={state}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      nature="live"
      simulationRunId={null}
      onSave={vi.fn(async () => true)}
    />);
    // The existing record is edited after a new-record interaction; canceling
    // that persisted-row edit restores the independent new-record draft.
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.clear(amount);
    await user.type(amount, "456");
    await user.click(screen.getByRole("button", { name: "取消编辑" }));
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(123);
    await user.click(screen.getByRole("button", { name: "重置草稿" }));
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
  });

  it("does not fall back to another account when the selected scope is not ready", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel({
      state: emptyCashBaselineState(),
      scopeAccountIds: ["missing-account"],
    });

    expect(screen.getByLabelText("账户")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/填写账户/);
  });

  it("filters out-of-scope rows while keeping all account choices for an all-account scope", () => {
    renderPanel({
      state: {
        version: 1,
        records: [
          ...state.records,
          { ...state.records[0], id: "cash:live:account-b:CNY", accountId: "account-b", balance: "200000" },
        ],
      },
      scopeAccountIds: ["account-b"],
    });

    expect(screen.queryByRole("cell", { name: "100000" })).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "200000" })).toBeInTheDocument();
  });

  it("edits and saves an existing account/currency baseline with a signed amount", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel();
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByLabelText("账户")).toBeDisabled();
    expect(screen.getByLabelText("原币")).toBeDisabled();
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.clear(amount);
    await user.type(amount, "-12.50");
    const asOf = screen.getByLabelText("截至时间");
    await user.clear(asOf);
    await user.type(asOf, "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      id: "cash:live:account-a:CNY",
      accountId: "account-a",
      currency: "CNY",
      balance: "-12.5",
      asOf: "2026-09-03T02:30:00.000Z",
    }));
    expect(screen.getByRole("status")).toHaveTextContent("已更新现金基准");
  });

  it("keeps a successful save message visible when summary refresh reports an error", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel({ error: "摘要刷新失败" });
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(screen.getByRole("status")).toHaveTextContent("已更新现金基准");
    expect(screen.getByRole("alert")).toHaveTextContent("摘要刷新失败");
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("rejects an incomplete draft without calling persistence", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel({ state: emptyCashBaselineState() });
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/填写账户、有效金额和截至时间/);
  });

  it("offers a reset for a new record after local validation fails", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel({ state: emptyCashBaselineState() });
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "100000");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/截至时间/);
    expect(screen.getByRole("button", { name: "重置草稿" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重置草稿" }));
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("reads a native datetime value committed on blur when the controlled state has not observed fill", async () => {
    const user = userEvent.setup();
    const { onSave } = renderPanel({ state: emptyCashBaselineState() });
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "100000");
    await user.type(screen.getByLabelText("来源"), "manual-entry");
    const asOf = screen.getByLabelText("截至时间") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(asOf, "2026-01-01T08:00");
    fireEvent.blur(asOf);
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      balance: "100000",
      asOf: "2026-01-01T00:00:00.000Z",
    }));
  });

  it("does not report an empty balance list while loading or when the read failed", () => {
    const props = { state: emptyCashBaselineState(), accounts: [{ id: "account-a", label: "账户 A" }], nature: "live" as const, simulationRunId: null, onSave: vi.fn() };
    const view = render(<CashBaselinePanel {...props} loading />);
    expect(screen.getByText("正在读取")).toBeVisible();
    expect(screen.queryByText("当前范围还没有现金基准记录。")).not.toBeInTheDocument();
    view.rerender(<CashBaselinePanel {...props} error="读取失败" />);
    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
    expect(screen.queryByText("当前范围还没有现金基准记录。")).not.toBeInTheDocument();
  });

  it("keeps simulation runs isolated in the editor", () => {
    renderPanel({ nature: "simulation", simulationRunId: "run-a" });
    expect(screen.getByText("模拟运行：run-a")).toBeInTheDocument();
    expect(screen.getByText("当前范围还没有现金基准记录。")).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "100000" })).not.toBeInTheDocument();
  });

  it("returns no JSX for an inactive or absent scope, while preserving only the temporary inactive draft", async () => {
    const user = userEvent.setup();
    const props: React.ComponentProps<typeof CashBaselinePanel> = {
      state: emptyCashBaselineState(),
      accounts: [{ id: "account-a", label: "账户 A" }],
      nature: "live",
      simulationRunId: null,
      onSave: vi.fn(async () => true),
    };
    const view = render(<HookHarness props={props} active />);
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "777");

    view.rerender(<HookHarness props={props} active={false} />);
    expect(view.container).toBeEmptyDOMElement();

    view.rerender(<HookHarness props={props} active />);
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(777);

    view.rerender(<HookHarness props={null} active />);
    expect(view.container).toBeEmptyDOMElement();
    view.rerender(<HookHarness props={props} active />);
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);
  });

  it("resets draft on scope changes and ignores a stale save result", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    const view = renderPanel({ onSave });
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByRole("group", { name: "编辑现金基准" })).toBeInTheDocument();
    const balance = screen.getByRole("spinbutton", { name: "余额" });
    await user.clear(balance);
    await user.type(balance, "12");
    fireEvent.change(screen.getByLabelText("截至时间"), { target: { value: "2026-01-01T00:00" } });
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-b", label: "账户 B" }]}
      nature="simulation"
      simulationRunId="run-b"
      onSave={onSave}
    />);
    expect(screen.getByText("模拟运行：run-b")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "新增现金基准" })).toBeInTheDocument();
    expect(screen.getByLabelText("账户")).toHaveValue("account-b");
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(null);

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("sends source and expected revision while keeping prior history expandable", async () => {
    const user = userEvent.setup();
    const storageState: CashBaselineStorageState = {
      ...state,
      records: [{ ...state.records[0], source: "broker-confirmed", revision: 2 }],
      history: [{
        ...state.records[0],
        source: "legacy-import",
        revision: 1,
        recordedAt: "2026-09-02T00:00:00.000Z",
      }],
    };
    const { onSave } = renderPanel({ state: storageState });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "120000");
    await user.clear(screen.getByLabelText("来源"));
    await user.type(screen.getByLabelText("来源"), "user-confirmed");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      id: "cash:live:account-a:CNY",
      source: "user-confirmed",
      expectedRevision: 2,
    }));
    const history = screen.getByRole("group", { name: "现金基准修订历史" });
    expect(history).not.toHaveAttribute("open");
    await user.click(screen.getByText(/查看历史/));
    expect(history).toHaveAttribute("open");
    expect(history).toHaveTextContent("legacy-import");
    expect(history).toHaveTextContent("版本 1");
  });

  it("keeps the edited draft after a CAS conflict and only replaces it on explicit reload", async () => {
    const user = userEvent.setup();
    const current = {
      ...state.records[0],
      balance: "130000",
      asOf: "2026-09-04T00:00:00.000Z",
      source: "another-session",
      revision: 3,
    };
    const onSave = vi.fn().mockRejectedValue(new CashClientError(409, "revision-conflict", "版本冲突", current));
    renderPanel({ onSave });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.clear(amount);
    await user.type(amount, "125000");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("版本冲突");
    expect(amount).toHaveValue(125000);
    expect(screen.getByRole("alert")).toHaveTextContent(/服务器当前值/);
    await user.click(screen.getByRole("button", { name: "重新载入当前值" }));

    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(130000);
    expect(screen.getByLabelText("来源")).toHaveValue("another-session");
    expect(screen.getByText("当前版本 3")).toBeVisible();
  });

  it("turns an empty-table CAS conflict into an explicit edit without creating a second row", async () => {
    const user = userEvent.setup();
    const current = {
      ...state.records[0],
      balance: "130000",
      source: "another-session",
      revision: 0,
    };
    const onSave = vi.fn()
      .mockRejectedValueOnce(new CashClientError(409, "revision-conflict", "版本冲突", current))
      .mockResolvedValueOnce(true);
    renderPanel({ state: emptyCashBaselineState(), onSave });

    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "125000");
    await user.type(screen.getByLabelText("来源"), "my-draft");
    await user.type(screen.getByLabelText("截至时间"), "2026-09-03T10:30");
    await user.click(screen.getByRole("button", { name: "保存现金基准" }));

    const reloadButton = await screen.findByRole("button", { name: "重新载入当前值" });
    expect(reloadButton).toBeVisible();
    expect(reloadButton).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "重新载入当前值" }));
    expect(screen.getByRole("group", { name: "编辑现金基准" })).toBeInTheDocument();
    expect(screen.getByLabelText("账户")).toBeDisabled();
    expect(screen.getByText("当前版本 0")).toBeVisible();
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveFocus();

    await user.clear(screen.getByRole("spinbutton", { name: "余额" }));
    await user.type(screen.getByRole("spinbutton", { name: "余额" }), "131000");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(onSave).toHaveBeenNthCalledWith(2, expect.objectContaining({
      id: current.id,
      accountId: current.accountId,
      expectedRevision: 0,
      balance: "131000",
    }));
  });

  it("uses the revision captured when editing began after a refreshed state arrives", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    const view = renderPanel({ state: {
      ...state,
      records: [{ ...state.records[0], source: "broker-a", revision: 2 }],
      history: [],
    } as CashBaselineStorageState, onSave });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.clear(amount);
    await user.type(amount, "125000");

    view.rerender(<CashBaselinePanel
      state={{
        ...state,
        records: [{ ...state.records[0], balance: "110000", source: "broker-b", revision: 7 }],
        history: [],
      } as CashBaselineStorageState}
      accounts={[{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }]}
      nature="live"
      simulationRunId={null}
      onSave={onSave}
    />);

    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 2, balance: "125000" }));
  });

  it("preserves seconds and milliseconds when saving an unchanged baseline time", async () => {
    const user = userEvent.setup();
    const preciseState: CashBaselineState = {
      ...state,
      records: [{ ...state.records[0], asOf: "2026-09-01T00:00:37.123Z" }],
    };
    const onSave = vi.fn(async () => true);
    renderPanel({ state: preciseState, accounts: [{ id: "account-a", label: "账户 A" }], onSave });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ asOf: "2026-09-01T00:00:37.123Z" }));
  });

  it("drops a stale conflict after leaving and returning to the same scope", async () => {
    const user = userEvent.setup();
    let rejectSave!: (reason: unknown) => void;
    const onSave = vi.fn(() => new Promise<boolean>((_resolve, reject) => {
      rejectSave = reject;
    }));
    const current = {
      ...state.records[0],
      balance: "130000",
      source: "server-a",
      revision: 3,
    };
    const view = renderPanel({
      state,
      accounts: [{ id: "account-a", label: "账户 A" }],
      onSave,
    });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-b", label: "账户 B" }]}
      nature="live"
      simulationRunId={null}
      onSave={onSave}
    />);
    view.rerender(<CashBaselinePanel
      state={state}
      accounts={[{ id: "account-a", label: "账户 A" }]}
      nature="live"
      simulationRunId={null}
      onSave={onSave}
    />);

    await act(async () => {
      rejectSave(new CashClientError(409, "revision-conflict", "版本冲突", current));
      await Promise.resolve();
    });
    expect(screen.queryByText("服务器当前值已变化，已保留你的草稿")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新载入当前值" })).not.toBeInTheDocument();
  });

  it("keeps a new draft when an old save resolves after an A-to-B-to-A return", async () => {
    const user = userEvent.setup();
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => {
      resolveSave = resolve;
    }));
    const view = renderPanel({
      state,
      accounts: [{ id: "account-a", label: "账户 A" }],
      onSave,
    });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    view.rerender(<CashBaselinePanel
      state={emptyCashBaselineState()}
      accounts={[{ id: "account-b", label: "账户 B" }]}
      nature="live"
      simulationRunId={null}
      onSave={onSave}
    />);
    view.rerender(<CashBaselinePanel
      state={state}
      accounts={[{ id: "account-a", label: "账户 A" }]}
      nature="live"
      simulationRunId={null}
      onSave={onSave}
    />);
    await user.click(screen.getByRole("button", { name: "编辑" }));
    const amount = screen.getByRole("spinbutton", { name: "余额" });
    await user.clear(amount);
    await user.type(amount, "777");

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("group", { name: "编辑现金基准" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "余额" })).toHaveValue(777);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("ignores a late save rejection after the panel unmounts", async () => {
    const user = userEvent.setup();
    let rejectSave!: (reason: unknown) => void;
    const onSave = vi.fn(() => new Promise<boolean>((_resolve, reject) => {
      rejectSave = reject;
    }));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = renderPanel({
      state,
      accounts: [{ id: "account-a", label: "账户 A" }],
      onSave,
    });

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    view.unmount();
    await act(async () => {
      rejectSave(new Error("late response"));
      await Promise.resolve();
    });

    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("completes a save and releases the controls after the StrictMode probe", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    render(
      <StrictMode>
        <CashBaselinePanel
          state={state}
          accounts={[{ id: "account-a", label: "账户 A" }]}
          nature="live"
          simulationRunId={null}
          onSave={onSave}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(await screen.findByRole("status")).toHaveTextContent("已更新现金基准");
    expect(screen.getByRole("button", { name: "保存现金基准" })).toBeEnabled();
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("shows a CAS conflict under StrictMode and keeps the reload action usable", async () => {
    const user = userEvent.setup();
    const current = { ...state.records[0], balance: "130000", source: "server-a", revision: 3 };
    const onSave = vi.fn().mockRejectedValue(new CashClientError(409, "revision-conflict", "版本冲突", current));
    render(
      <StrictMode>
        <CashBaselinePanel
          state={state}
          accounts={[{ id: "account-a", label: "账户 A" }]}
          nature="live"
          simulationRunId={null}
          onSave={onSave}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("版本冲突");
    expect(screen.getByRole("button", { name: "重新载入当前值" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "保存修改" })).toBeEnabled();
  });
});
