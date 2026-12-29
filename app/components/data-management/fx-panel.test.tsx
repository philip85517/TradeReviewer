import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FxPanel } from "./fx-panel";

afterEach(cleanup);

const completeState = {
  id: "boc:2026-09-19T03:00:00.000Z",
  baseCurrency: "CNY" as const,
  source: "BOC" as const,
  publishedAt: "2026-09-19T10:30:00+08:00",
  publishedAtByCurrency: {
    USD: "2026-09-19T10:30:00+08:00",
    HKD: "2026-09-19T09:20:00+08:00",
  },
  fetchedAt: "2026-09-19T03:00:00.000Z",
  rates: { USD: "6.7521", HKD: "0.8606" },
  lastAttemptDay: "2026-09-19",
  status: "complete" as const,
  error: null,
};

describe("FxPanel", () => {
  it("shows source, per-currency values, source times, and a manual refresh action", async () => {
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(<FxPanel state={completeState} loading={false} refreshing={false} error={null} onRefresh={onRefresh} />);

    expect(screen.getByText(/中国银行/)).toBeVisible();
    expect(screen.getByText(/中行折算价/)).toBeVisible();
    expect(screen.getByText("USD/CNY")).toBeVisible();
    expect(screen.getByText("6.7521")).toBeVisible();
    expect(screen.getByText("HKD/CNY")).toBeVisible();
    expect(screen.getByText("0.8606")).toBeVisible();
    const details = screen.getByText("查看来源与技术详情");
    expect(details).toBeVisible();
    expect(screen.getAllByText(/源发布时间/).every(element => !(element.closest("details") as HTMLDetailsElement).open)).toBe(true);
    await user.click(details);
    expect(screen.getAllByText(/源发布时间/)).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "刷新汇率" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("explains a partial or stale snapshot and preserves an original-currency warning", async () => {
    render(<FxPanel state={{ ...completeState, status: "partial", rates: { USD: "6.7521" }, error: "缺少港币汇率" }} loading={false} refreshing={false} error={null} onRefresh={vi.fn()} />);

    expect(screen.getByText("已有 USD 汇率，缺少 HKD 汇率。")).toBeVisible();
    expect(screen.queryByText(/沿用/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByText("查看来源与技术详情"));
    expect(screen.getByText("缺少港币汇率")).toBeVisible();
  });

  it("labels a failed refresh that is still using the last successful date", async () => {
    render(<FxPanel state={{ ...completeState, error: "更新失败：汇率源响应 502" }} loading={false} refreshing={false} error={null} onRefresh={vi.fn()} />);

    expect(screen.getByText("未能获取新汇率，仍用 2026/09/19 11:00 的汇率。原币金额不变，请稍后重试。")).toBeVisible();
    expect(screen.queryByText("更新失败：汇率源响应 502")).not.toBeVisible();
    await userEvent.setup().click(screen.getByText("查看来源与技术详情"));
    expect(screen.getByText("更新失败：汇率源响应 502")).toBeVisible();
  });

  it("keeps a long failure reason readable without dropping source or rate details", async () => {
    const reason = "更新失败：汇率源响应 502；本次请求未完成，沿用最近一次成功获取的汇率，请稍后重试并保留原币金额。";
    render(<FxPanel state={{ ...completeState, error: reason }} loading={false} refreshing={false} error={null} onRefresh={vi.fn()} />);

    await userEvent.setup().click(screen.getByText("查看来源与技术详情"));
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.getByText("中国银行 · 中行折算价（源报价每100单位外币，以下换算为1外币）")).toBeVisible();
    expect(screen.getByText("6.7521")).toBeVisible();
    expect(screen.getByText("0.8606")).toBeVisible();
    expect(screen.getAllByText(/源发布时间/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "刷新汇率" })).toBeVisible();
  });

  it("does not claim to retain a value when a refresh fails without a prior quote", () => {
    render(<FxPanel state={{ ...completeState, status: "missing", fetchedAt: null, publishedAt: null, rates: {}, publishedAtByCurrency: {}, error: "更新失败：fetch failed" }} loading={false} refreshing={false} error={null} onRefresh={vi.fn()} />);

    expect(screen.getByText("未能获取新汇率，暂无可用汇率。原币金额会继续保留，请稍后重试。")).toBeVisible();
    expect(screen.queryByText(/仍用/)).not.toBeInTheDocument();
  });

  it("keeps a failure message when a retained quote has no usable fetch time", () => {
    render(<FxPanel state={{ ...completeState, fetchedAt: "not-a-date", error: "更新失败：fetch failed" }} loading={false} refreshing={false} error={null} onRefresh={vi.fn()} />);

    expect(screen.getByText("未能获取新汇率，仍保留当前汇率。原币金额不变，请稍后重试。")).toBeVisible();
    expect(screen.queryByText(/not-a-date/)).not.toBeInTheDocument();
  });

  it("keeps the refresh action disabled while loading", () => {
    render(<FxPanel state={null} loading={true} refreshing={false} error={null} onRefresh={vi.fn()} />);

    expect(screen.getByText("正在读取汇率…")).toBeVisible();
    expect(screen.getByRole("button", { name: "刷新汇率" })).toBeDisabled();
  });

  it("keeps focus on the refresh button across an async failed refresh", async () => {
    let resolveRefresh!: () => void;
    const onRefresh = vi.fn(() => new Promise<void>(resolve => { resolveRefresh = resolve; }));
    const view = render(<FxPanel state={completeState} loading={false} refreshing={false} error={null} onRefresh={onRefresh} />);
    const button = screen.getByRole("button", { name: "刷新汇率" });

    button.focus();
    await userEvent.setup().click(button);
    view.rerender(<FxPanel state={completeState} loading={false} refreshing error={null} onRefresh={onRefresh} />);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    await userEvent.setup().click(button);
    fireEvent.keyDown(button, { key: "Enter", repeat: true });
    fireEvent.keyDown(button, { key: " ", repeat: false });
    expect(onRefresh).toHaveBeenCalledOnce();
    resolveRefresh();
    view.rerender(<FxPanel state={{ ...completeState, error: "更新失败：受控 503" }} loading={false} refreshing={false} error={null} onRefresh={onRefresh} />);

    await waitFor(() => expect(button).toHaveFocus());
  });

  it("does not reclaim focus after the user deliberately leaves during refresh", async () => {
    let resolveRefresh!: () => void;
    const onRefresh = vi.fn(() => new Promise<void>(resolve => { resolveRefresh = resolve; }));
    const view = render(
      <>
        <FxPanel state={completeState} loading={false} refreshing={false} error={null} onRefresh={onRefresh} />
        <button type="button">另一个控件</button>
      </>,
    );
    const button = screen.getByRole("button", { name: "刷新汇率" });
    const other = screen.getByRole("button", { name: "另一个控件" });

    button.focus();
    await userEvent.setup().click(button);
    view.rerender(
      <>
        <FxPanel state={completeState} loading={false} refreshing error={null} onRefresh={onRefresh} />
        <button type="button">另一个控件</button>
      </>,
    );
    fireEvent.keyDown(document, { key: "Tab" });
    other.focus();
    resolveRefresh();
    view.rerender(
      <>
        <FxPanel state={completeState} loading={false} refreshing={false} error={null} onRefresh={onRefresh} />
        <button type="button">另一个控件</button>
      </>,
    );

    await waitFor(() => expect(other).toHaveFocus());
    expect(button).not.toHaveFocus();
  });
});
