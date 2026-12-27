import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { LiveIndexStatus } from "../../lib/storage/live-index-contract";
import { EMPTY_GLOBAL_MARKET_REFRESH } from "../global-market-refresh";
import { DataManagement } from "./data-management";

function page(active = true, executions: unknown[] = [], history: unknown[] = []) {
  return <DataManagement
    liveIndex={{ active, executions, history }}
    importActions={{ disabled: false, onFile: vi.fn(), onScreenshot: vi.fn(), onTradingView: vi.fn() }}
    marketRefresh={{
      instrumentCount: 1, state: EMPTY_GLOBAL_MARKET_REFRESH, onRefresh: vi.fn(),
      onCancel: vi.fn(), onRetryFailed: vi.fn(), onRecoverUnfinished: vi.fn(),
    }}
  />;
}

const card = () => within(screen.getByRole("region", { name: "交易库索引" }));
const response = (state: LiveIndexStatus["state"], values?: Partial<LiveIndexStatus>) =>
  Response.json({ state, revision: "v1", ...values });
const previous = { updatedAt: "2026-12-13T02:30:00Z" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("only reads in the active workspace and rejects an older read after a statement-only change", async () => {
  const late = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockResolvedValueOnce(response("empty")).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(response("dirty", previous));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(page(false));
  await userEvent.click(screen.getByRole("tab", { name: "交易库索引" }));
  expect(fetch).not.toHaveBeenCalled();
  const executions = [{}], history: unknown[] = [];
  rerender(page(true, [], history));
  await card().findByText("暂无实盘成交");
  expect(card().getByRole("button")).toBeDisabled();
  rerender(page(true, executions, history));
  rerender(page(true, executions, [{}]));
  await card().findByText("当前索引需要更新。更新后可加快下次打开。");
  await act(async () => late.resolve(response("ready")));
  expect(card().getByText("当前索引需要更新。更新后可加快下次打开。")).toBeVisible();
  expect(card().getByText(/10:30/)).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("submits once by keyboard, leaves the job running, reads on return and polls to completion", async () => {
  const user = userEvent.setup();
  const post = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockResolvedValueOnce(response("missing")).mockReturnValueOnce(post.promise)
    .mockResolvedValueOnce(response("running", { phase: "validating" }))
    .mockResolvedValueOnce(response("ready", { ...previous, counts: {
      executionCount: 42, instrumentCount: 7, episodeCount: 18, holdingCount: 3,
    } }));
  vi.stubGlobal("fetch", fetch);
  render(page());
  await userEvent.click(screen.getByRole("tab", { name: "交易库索引" }));
  await card().findByText(/尚未生成索引/);
  const button = card().getByRole("button", { name: "更新交易库索引" });
  button.focus();
  await user.keyboard("{Enter}{Enter}");
  expect(button).toBeDisabled();
  expect(fetch).toHaveBeenNthCalledWith(2, "/api/storage/live-index", expect.objectContaining({
    method: "POST", body: "{}", headers: { "Content-Type": "application/json" },
  }));
  await act(async () => post.resolve(response("running", { phase: "calculating" })));
  expect(card().getByText(/正在计算交易回合/)).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "数据健康" }));
  expect(fetch).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole("tab", { name: "交易库索引" }));
  await card().findByText(/正在校验结果/);
  await card().findByText(/已是最新 · 7 个标的 · 18 个回合 · 3 个持仓标的/, {}, { timeout: 2200 });
  expect(card().getByRole("button")).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("keeps the trade index timestamp through market summary submission, polling, failure and retry", async () => {
  const user = userEvent.setup();
  const post = Promise.withResolvers<Response>();
  const partial = { ...previous, marketBadgesOnly: true } as const;
  const fetch = vi.fn().mockResolvedValueOnce(response("dirty", partial))
    .mockReturnValueOnce(post.promise)
    .mockResolvedValueOnce(response("running", previous))
    .mockResolvedValueOnce(response("failed", partial))
    .mockResolvedValueOnce(response("ready", previous));
  vi.stubGlobal("fetch", fetch);
  render(page());
  await userEvent.click(screen.getByRole("tab", { name: "交易库索引" }));
  await card().findByText("行情状态摘要待更新。");
  const status = card().getByRole("status");
  const checkTime = () => expect(card().getByText(/交易索引上次成功更新于 .*10:30/))
    .toHaveAttribute("datetime", previous.updatedAt);
  expect(status).not.toHaveTextContent("当前索引需要更新。更新后可加快下次打开。");
  checkTime();
  await user.click(card().getByRole("button", { name: "更新交易库索引" }));
  expect(status).toHaveTextContent("正在提交更新…");
  checkTime();
  await act(async () => post.resolve(response("running", partial)));
  await card().findByText("正在更新行情状态摘要…");
  checkTime();
  expect(card().getByRole("button")).toBeDisabled();
  await card().findByText("正在更新交易库索引…", {}, { timeout: 2200 });
  checkTime();
  await card().findByText(/行情状态摘要更新未完成/, {}, { timeout: 2200 });
  expect(status).not.toHaveTextContent(/正常查看/);
  checkTime();
  await user.click(card().getByRole("button", { name: "重试" }));
  await card().findByText("已是最新");
  checkTime();
});

it("rechecks an uncertain submission before retrying a failed job and allows a stale result to be rebuilt", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn().mockResolvedValueOnce(response("dirty")).mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(response("failed", previous)).mockResolvedValueOnce(response("stale"));
  vi.stubGlobal("fetch", fetch);
  render(page());
  await userEvent.click(screen.getByRole("tab", { name: "交易库索引" }));
  await card().findByText("当前索引需要更新。更新后可加快下次打开。");
  await user.click(card().getByRole("button"));
  await user.click(card().getByRole("button", { name: "重试读取" }));
  expect(fetch.mock.calls[2][1].method).toBe("GET");
  expect(card().getByText(/更新未完成/)).toBeVisible();
  expect(card().getByText(/10:30/)).toBeVisible();
  await user.click(card().getByRole("button", { name: "重试" }));
  expect(card().getByText("上次更新未生效，请再次更新索引。")).toBeVisible();
  expect(card().getByRole("button", { name: "再次更新" })).toBeEnabled();
});

it("renders the compact index strip in proposal order and keeps failed and empty states readable", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn()
    .mockResolvedValueOnce(response("failed", previous))
    .mockResolvedValueOnce(response("empty"));
  vi.stubGlobal("fetch", fetch);
  render(page());

  await user.click(screen.getByRole("tab", { name: "行情维护" }));
  const strip = card();
  expect(strip.getByRole("status")).toHaveTextContent("更新未完成");
  expect(strip.getByText("实盘 · 全部账户")).toBeVisible();
  expect(strip.getByText(/交易索引上次成功更新于 .*10:30/)).toBeVisible();
  expect(strip.getByRole("button", { name: "管理索引 ›" })).toBeVisible();
  const stripText = screen.getByRole("region", { name: "交易库索引" }).textContent ?? "";
  expect(stripText.indexOf("更新未完成")).toBeLessThan(stripText.indexOf("实盘 · 全部账户"));

  cleanup();
  render(page());
  await user.click(screen.getByRole("tab", { name: "交易库索引" }));
  await card().findByText("暂无实盘成交");
  expect(card().getByRole("status")).toHaveTextContent("暂无实盘成交");
});
