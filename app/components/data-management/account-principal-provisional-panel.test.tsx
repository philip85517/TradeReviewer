import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountPrincipalProvisionalError,
  type AccountPrincipalProvisionalClient,
} from "../../lib/principal/account-principal-provisional-client";
import type { AccountPrincipalProvisional } from "../../lib/principal/account-principal-provisional-contracts";
import { TRADINGVIEW_CANONICAL_ACCOUNT_ID } from "../../lib/trades/tradingview-account-identity";
import { AccountPrincipalProvisionalPanel, useAccountPrincipalProvisionalPanel } from "./account-principal-provisional-panel";

afterEach(cleanup);

const record: AccountPrincipalProvisional = {
  accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
  currency: "CNY",
  amount: "100000",
  asOf: null,
  status: "provisional",
  source: "user-default",
  revision: 0,
  updatedAt: "2026-09-26T00:00:00.000Z",
};

function client(overrides: Partial<AccountPrincipalProvisionalClient> = {}): AccountPrincipalProvisionalClient {
  return {
    read: vi.fn().mockResolvedValue(record),
    save: vi.fn().mockResolvedValue(record),
    revise: vi.fn().mockResolvedValue(record),
    ...overrides,
  };
}

describe("AccountPrincipalProvisionalPanel", () => {
  it("reads one canonical provisional principal and keeps it separate from cash", async () => {
    const principalClient = client();
    render(<AccountPrincipalProvisionalPanel client={principalClient} />);

    expect(await screen.findByText("CNY 100000")).toBeVisible();
    expect(screen.getByText("日期未提供")).toBeVisible();
    expect(screen.getByText(/暂定本金不等于现金基准/)).toBeVisible();
    expect(principalClient.read).toHaveBeenCalledWith(TRADINGVIEW_CANONICAL_ACCOUNT_ID);
    expect(screen.getByText("来源：user-default")).toBeVisible();
  });

  it("rejects empty edits, supports cancel, and sends a CAS revision", async () => {
    const user = userEvent.setup();
    const principalClient = client({ revise: vi.fn().mockResolvedValue({ ...record, amount: "101000", revision: 1 }) });
    render(<AccountPrincipalProvisionalPanel client={principalClient} />);

    await screen.findByText("CNY 100000");
    await user.click(screen.getByRole("button", { name: "编辑暂定本金" }));
    const amount = screen.getByRole("spinbutton", { name: "本金金额" });
    await user.clear(amount);
    await user.click(screen.getByRole("button", { name: "保存暂定本金" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请输入大于 0 的金额");
    expect(principalClient.revise).not.toHaveBeenCalled();

    await user.type(amount, "101000");
    await user.click(screen.getByRole("button", { name: "取消编辑" }));
    expect(screen.getByText("CNY 100000")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "编辑暂定本金" }));
    await user.clear(screen.getByRole("spinbutton", { name: "本金金额" }));
    await user.type(screen.getByRole("spinbutton", { name: "本金金额" }), "101000");
    await user.click(screen.getByRole("button", { name: "保存暂定本金" }));

    expect(principalClient.revise).toHaveBeenCalledWith(expect.objectContaining({
      accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      amount: "101000",
      asOf: null,
      expectedRevision: 0,
    }));
    expect(await screen.findByRole("status")).toHaveTextContent("已保存暂定本金");
  });

  it("keeps a conflicted draft and explicitly reloads the server current record", async () => {
    const user = userEvent.setup();
    const current = { ...record, amount: "102000", source: "user-confirmed", revision: 1 };
    const principalClient = client({
      revise: vi.fn().mockRejectedValue(new AccountPrincipalProvisionalError(409, "revision-conflict", "版本冲突", current)),
    });
    render(<AccountPrincipalProvisionalPanel client={principalClient} />);

    await screen.findByText("CNY 100000");
    await user.click(screen.getByRole("button", { name: "编辑暂定本金" }));
    const amount = screen.getByRole("spinbutton", { name: "本金金额" });
    await user.clear(amount);
    await user.type(amount, "101500");
    await user.click(screen.getByRole("button", { name: "保存暂定本金" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("版本冲突");
    expect(amount).toHaveValue(101500);
    await user.click(screen.getByRole("button", { name: "重新载入当前本金" }));
    expect(screen.getByRole("spinbutton", { name: "本金金额" })).toHaveValue(102000);
    expect(screen.getByLabelText("本金来源")).toHaveValue("user-confirmed");
    expect(screen.getByText("当前版本 1")).toBeVisible();
  });

  it("keeps an absent editor in the same scope and drops it when the selection changes", async () => {
    const user = userEvent.setup();
    const principalClient = client();
    function Session({ active, selection }: { active: boolean; selection: string }) {
      return useAccountPrincipalProvisionalPanel({ client: principalClient }, active, selection);
    }
    const view = render(<Session active selection="all" />);
    await screen.findByText("CNY 100000");
    await user.click(screen.getByRole("button", { name: "编辑暂定本金" }));
    await user.type(screen.getByLabelText("本金来源"), "-draft");
    view.rerender(<Session active={false} selection="all" />);
    expect(view.container).toBeEmptyDOMElement();
    view.rerender(<Session active selection="all" />);
    expect(screen.getByLabelText("本金来源")).toHaveValue("user-default-draft");
    expect(principalClient.read).toHaveBeenCalledTimes(1);
    view.rerender(<Session active={false} selection="canonical" />);
    view.rerender(<Session active selection="all" />);
    await screen.findByText("CNY 100000");
    expect(screen.queryByLabelText("本金来源")).not.toBeInTheDocument();
    expect(principalClient.revise).not.toHaveBeenCalled();
  });

  it("isolates a late save when switching accounts so the new editor stays usable", async () => {
    const user = userEvent.setup();
    const recordA = { ...record, accountId: "A" };
    const saveA = Promise.withResolvers<AccountPrincipalProvisional>();
    const readB = Promise.withResolvers<undefined>();
    const principalClient = client({
      read: vi.fn((accountId?: string) => accountId === "A" ? Promise.resolve(recordA) : readB.promise),
      revise: vi.fn().mockReturnValue(saveA.promise),
    });
    const onSaved = vi.fn();
    const { rerender } = render(
      <AccountPrincipalProvisionalPanel accountId="A" client={principalClient} onSaved={onSaved} />,
    );

    await screen.findByText("CNY 100000");
    await user.click(screen.getByRole("button", { name: "编辑暂定本金" }));
    const amount = screen.getByRole("spinbutton", { name: "本金金额" });
    await user.clear(amount);
    await user.type(amount, "101000");
    await user.click(screen.getByRole("button", { name: "保存暂定本金" }));
    expect(principalClient.revise).toHaveBeenCalledWith(expect.objectContaining({ accountId: "A", amount: "101000" }));

    rerender(<AccountPrincipalProvisionalPanel accountId="B" client={principalClient} onSaved={onSaved} />);
    expect(screen.getByText("账户参考数据 · B")).toBeVisible();
    expect(screen.queryByText("CNY 100000")).not.toBeInTheDocument();
    await act(async () => readB.resolve(undefined));
    await waitFor(() => expect(screen.getByRole("button", { name: "填写暂定本金" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "填写暂定本金" }));
    const draftB = screen.getByRole("spinbutton", { name: "本金金额" });
    await user.type(draftB, "2500");

    await act(async () => saveA.resolve({ ...recordA, amount: "101000", revision: 1 }));
    expect(draftB).toBeEnabled();
    expect(draftB).toHaveValue(2500);
    expect(screen.getByRole("button", { name: "取消编辑" })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText("账户参考数据 · B")).toBeVisible();
  });

  it("does not fabricate the default amount when the canonical record is missing", async () => {
    const principalClient = client({ read: vi.fn().mockResolvedValue(undefined) });
    render(<AccountPrincipalProvisionalPanel client={principalClient} />);

    await waitFor(() => expect(screen.getByText("尚未读取到暂定本金记录")).toBeVisible());
    expect(screen.queryByText("CNY 100000")).not.toBeInTheDocument();
    expect(screen.getByText(/不能由此推导现金基准或可信收益率/)).toBeVisible();
  });
});
