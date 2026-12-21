import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReferenceCapitalState } from "../../lib/principal/reference-capital-model";
import { ReferenceCapitalPanel } from "./reference-capital-panel";

const state: ReferenceCapitalState = {
  version: 2,
  records: [
    { id: "a", nature: "live", simulationRunId: null, accountId: "acct-a", currency: "CNY", fromDate: "2026-01-01", toDate: "2026-03-31", amount: "1000", updatedAt: "2026-01-01T00:00:00Z" },
    { id: "b", nature: "live", simulationRunId: null, accountId: "acct-b", currency: "USD", fromDate: "2026-01-01", toDate: "2026-03-31", amount: "2000", updatedAt: "2026-01-01T00:00:00Z" },
  ],
};

function renderPanel(overrides: Partial<Parameters<typeof ReferenceCapitalPanel>[0]> = {}) {
  return render(<ReferenceCapitalPanel state={state} accounts={[{ id: "acct-a", label: "主账户" }, { id: "acct-b", label: "副账户" }]} nature="live" simulationRunId={null} onSave={vi.fn().mockResolvedValue(true)} onRemove={vi.fn().mockResolvedValue(true)} {...overrides} />);
}

describe("ReferenceCapitalPanel", () => {
  afterEach(() => cleanup());

  it("explains an empty account scope only after a successful read", () => {
    const props = { state, accounts: [{ id: "acct-c", label: "第三账户" }], nature: "live" as const, simulationRunId: null, onSave: vi.fn(), onRemove: vi.fn() };
    const empty = "当前范围暂无参考本金配置。";
    const view = render(<ReferenceCapitalPanel {...props} loading />);
    expect(screen.getByText("正在读取")).toBeVisible();
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    view.rerender(<ReferenceCapitalPanel {...props} error="读取失败" />);
    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    view.rerender(<ReferenceCapitalPanel {...props} />);
    expect(screen.getByRole("table", { name: "当前账本期间配置" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "期间" })).toBeVisible();
    expect(screen.getByText(empty)).toBeVisible();
    expect(screen.getByRole("button", { name: "保存参考资本" })).toBeEnabled();
    view.rerender(<ReferenceCapitalPanel {...props} accounts={[{ id: "acct-a", label: "主账户" }]} />);
    expect(screen.getByRole("cell", { name: "1000" })).toBeVisible();
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
  });

  it("shows only the selected account scope and resets a draft when scope changes", async () => {
    const user = userEvent.setup();
    const view = renderPanel({ accounts: [{ id: "acct-a", label: "主账户" }] });
    expect(screen.getAllByText("主账户").length).toBeGreaterThan(0);
    expect(screen.queryByText("副账户")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("金额"), "99");
    const onSave = vi.fn().mockResolvedValue(true);
    view.rerender(<ReferenceCapitalPanel state={state} accounts={[{ id: "acct-b", label: "副账户" }]} nature="live" simulationRunId={null} onSave={onSave} onRemove={vi.fn().mockResolvedValue(true)} />);
    expect(screen.getByLabelText("账户")).toHaveValue("acct-b");
    expect(screen.getByLabelText("金额")).toHaveValue("");
    expect(screen.queryByText("acct-a")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("起始日期"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("结束日期"), { target: { value: "2026-03-31" } });
    await user.type(screen.getByLabelText("金额"), "2500");
    await user.click(screen.getByRole("button", { name: "保存参考资本" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ accountId: "acct-b", amount: "2500" }));
  });

  it("ignores a late edit receipt after switching away and back to the same account", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const props = { state, nature: "live" as const, simulationRunId: null, onSave: vi.fn(() => pending.promise), onRemove: vi.fn() };
    const panel = (id: string) => <ReferenceCapitalPanel {...props} accounts={[{ id, label: id }]} />;
    const view = render(panel("acct-a"));
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(props.onSave).toHaveBeenCalledTimes(1);
    view.rerender(panel("acct-b"));
    view.rerender(panel("acct-a"));
    expect(screen.getByLabelText("金额")).toHaveValue("");
    await user.type(screen.getByLabelText("金额"), "781");
    await act(async () => pending.resolve(true));
    expect(screen.getByLabelText("金额")).toHaveValue("781");
    expect(screen.queryByText("已更新参考分配资本")).not.toBeInTheDocument();
  });

  it("edits by id and cancel returns to a clean new configuration", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    renderPanel({ onSave });
    await user.click(screen.getAllByRole("button", { name: "编辑" })[0]!);
    const editForm = screen.getByRole("group", { name: "编辑参考资本配置" });
    expect(editForm).toBeInTheDocument();
    await user.clear(screen.getByLabelText("金额", { selector: "input" }));
    await user.type(screen.getByLabelText("金额", { selector: "input" }), "1500");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: "a", amount: "1500" }));
    await user.click(screen.getAllByRole("button", { name: "编辑" })[0]!);
    await user.click(screen.getByRole("button", { name: "取消编辑" }));
    expect(screen.getByRole("group", { name: "新增参考资本配置" })).toBeInTheDocument();
    expect(screen.getByLabelText("金额", { selector: "input" })).toHaveValue("");
  });

  it("disables save and delete actions while saving", () => {
    renderPanel({ saving: true });
    expect(screen.getByRole("button", { name: "保存参考资本" })).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "编辑" })[0]).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "删除" })[0]).toBeDisabled();
  });
});
