import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { newDraft, type Experiment } from "../../lib/contracts/strategy-experiments";
import { initialBook } from "../../lib/strategy/research-execution";
import { buildStrategyResults } from "../../lib/strategy/strategy-results";
import { comparisonReport } from "./comparison";
import { exportReport } from "./report-data";
import { comparisonScope, comparisonUpdate, continueComparison } from "./comparison-preferences";
import { AnalysisWorkspace } from "./analysis-workspace";
import { Report } from "./report";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function reportFixture(names: string[], symbols: number, endCash: string[], failedIndex: number,
  identity = { id: crypto.randomUUID() as string, fingerprint: "locked", version: 1 }) {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const user = userEvent.setup();
  const dates = ["2024-06-14", "2024-06-17", "2024-06-18", "2024-06-19"].slice(0, symbols ? 4 : 2);
  const draft = newDraft();
  draft.id = identity.id;
  const date = dates.at(-1)!;
  draft.groups = names.map(id => ({ id, version: 1, cash: "100", fee: "0", tax: "0", slippage: "0" }));
  const item = {
    draft,
    preview: { fingerprint: identity.fingerprint, snapshot: "source", window: { dates, actualEnd: date, partial: false }, groups: names.map(() => ({ method: {} })) },
  } as Experiment;
  const snapshot = {
    id: draft.id, version: identity.version, seen: null, common: dates.length - 1,
    bars: Object.fromEntries(Array.from({ length: symbols }, (_, i) => [
      "S" + i, [{ date: dates[0], open: "1", high: "1", low: "1", close: "1", weekEnd: false }],
    ])),
    progress: names.map((_, index) => ({
      date, revision: dates.length - 1, view: dates.length - 1,
      failure: index === failedIndex ? { date, reason: "执行失败" } : undefined,
    })),
    groups: names.map((_, index) => dates.map((date, revision) => ({
      date, revision, at: date + "T15:00:00+08:00", executionThrough: date, book: initialBook(revision ? endCash[index] ?? "100" : "100"),
      plan: { targets: null, candidates: [], state: {} },
    }))),
  };
  return { item, snapshot, user };
}

function renderReport(comparison: boolean, names = ["甲", "乙"], symbols = 0, endCash: string[] = [], failedIndex = -1,
  identity?: { id: string; fingerprint: string; version: number }) {
  const { item, snapshot, user } = reportFixture(names, symbols, endCash, failedIndex, identity);
  function Workspace() {
    const [mode, setMode] = useState(comparison);
    return <Report item={item} snapshot={snapshot} names={names} initialGroup={0} comparison={mode}
      back={vi.fn()} switchMode={setMode} inspect={vi.fn()} copy={vi.fn()} duplicate={vi.fn()} refresh={vi.fn()} />;
  }
  render(<Workspace />);
  return user;
}

const button = (name: string) => screen.getByRole("button", { name });

it("omits interval drawdown only for single-day comparisons and keeps daily drawdown", () => {
  const { item, snapshot } = reportFixture(["甲", "乙"], 0, ["95", "100"], -1);
  const groups = (start: number) => snapshot.groups.map((days, index) => ({
    index, name: item.draft.groups[index].id, days: days.slice(start), reason: "",
    result: buildStrategyResults(days, start, snapshot.bars),
  }));
  const compare = (start: number) => comparisonReport(groups(start), snapshot, [true, true], false).aligned;
  const single = exportReport(item, compare(1), "2024-06-17", "", "组合对比");
  expect(single).toContain('"账本","","回撤","-5","%"');
  expect(single).toContain('"区间","","排名","","名次"');
  expect(single).toContain('"区间","","区间收益","","%"');
  expect(single.match(/"区间","","历史峰值最大回撤","","%"/g)).toHaveLength(2);
  const drawdown = '"区间","","历史峰值最大回撤","-5","%"';
  expect(exportReport(item, compare(0), "2024-06-17", "", "组合对比")).toContain(drawdown);
  expect(exportReport(item, groups(1), "2024-06-17", "", "阶段结果")).toContain(drawdown);
});

it("distinguishes close drawdowns in comparison cards only", async () => {
  const cash = ["99.8998", "99.8999"];
  const card = () => button("最大回撤说明").closest(".st-metric");
  const user = renderReport(true, ["甲", "乙"], 0, cash);
  expect(card()).toHaveTextContent("-0.10020%");
  expect(screen.getByRole("row", { name: /最大回撤/ })).toHaveTextContent("-0.10020%-0.10010%");
  await user.selectOptions(screen.getByLabelText("起始收盘"), "1");
  expect(screen.getByText(/区间收益与最大回撤不计算，不排名。回撤图显示末日回撤。/)).toHaveRole("status");
  expect(screen.getByRole("row", { name: /最大回撤/ })).toHaveTextContent("最大回撤——");
  const unavailable = card()?.querySelector("strong");
  expect(unavailable).toHaveTextContent("—");
  expect(unavailable).not.toHaveClass("down");
  await user.click(button("最大回撤说明"));
  expect(screen.getByRole("dialog", { name: "最大回撤说明" })).toHaveTextContent("回撤图显示末日回撤");
  cleanup();
  const stage = renderReport(false, ["甲", "乙"], 0, cash);
  expect(card()).toHaveTextContent("-0.10%");
  expect(screen.queryByText(/起止为同一收盘/)).toBeNull();
  await stage.selectOptions(screen.getByLabelText("起始收盘"), "1");
  expect(screen.getByText(/起止为同一收盘，区间收益0.00%，当日回撤按历史峰值计算/)).toBeVisible();
  expect(card()).toHaveTextContent("-0.10%");
});

it("keeps single-day stage returns unavailable without a closing valuation", async () => {
  const { item, snapshot, user } = reportFixture(["甲"], 0, [], -1);
  snapshot.groups[0][1].book.holdings.S0 = { quantity: 1, cost: "1" };
  render(<Report item={item} snapshot={snapshot} names={["甲"]} initialGroup={0} comparison={false}
    back={vi.fn()} switchMode={vi.fn()} inspect={vi.fn()} copy={vi.fn()} duplicate={vi.fn()} refresh={vi.fn()} />);
  await user.selectOptions(screen.getByLabelText("起始收盘"), "1");
  expect(screen.getByText(/起止为同一收盘，区间收益不可计算/)).toBeVisible();
  expect(button("区间收益说明").closest(".st-metric")).toHaveTextContent("—");
});

it("opens the local pair directly after export and refocuses it without resetting the selection", async () => {
  const user = renderReport(true, ["甲", "乙", "丙"]);
  await user.selectOptions(screen.getByLabelText("结果组合"), "1");
  button("导出 CSV").focus();
  await user.tab();
  const jump = button("直达两组核对");
  expect(jump).toHaveFocus();
  await user.keyboard("{Enter}");
  const left = screen.getByLabelText("核对左组");
  expect(left).toHaveFocus();
  await user.selectOptions(left, "2");
  const context = screen.getByLabelText("图表与明细范围");
  expect(context).toHaveTextContent("突出 第 2 组");
  expect(context).toHaveTextContent("两组核对 3 减 2");
  expect(context).toHaveTextContent("排名与导出 第 1、2、3 组");
  expect(button("导出 CSV")).toHaveAccessibleDescription(/导出 3 组 · 3 组排名 · 突出与核对不改范围/);
  await user.click(jump);
  expect(left).toHaveFocus();
  expect(left).toHaveValue("2");
  expect(screen.getByLabelText("核对右组")).toHaveValue("1");
  await user.click(button("调整范围"));
  const third = screen.getByLabelText("纳入第 3 组 丙");
  await user.click(third);
  expect(third).toHaveFocus();
  expect(screen.queryByLabelText("核对左组")).toBeNull();
  expect(context).not.toHaveTextContent("3 减 2");
  expect(document.querySelector(".sr-headline")).toBeNull();
  expect(context).toHaveTextContent("排名与导出 第 1、2 组");
  expect(button("全部组合")).toHaveAttribute("aria-pressed", "true");
  expect(button("直达两组核对")).toBeVisible();
  expect(button("导出 CSV")).toHaveAccessibleDescription(/导出 2 组 · 2 组排名/);
  await user.click(screen.getByLabelText("参与比较 2 乙"));
  expect(screen.queryByText("直达两组核对")).toBeNull();
});

it("reads a pair apart from the highlighted group and keeps the summary on the last day", async () => {
  const user = renderReport(true, ["甲", "乙", "丙", "丁", "戊"], 0, ["95", "100", "98", "97", "94"]);
  await user.click(button("回撤"));
  await user.click(button("直达两组核对"));
  await user.selectOptions(screen.getByLabelText("核对左组"), "4");
  const row = document.querySelector(".sr-pair-delta")!;
  const headline = document.querySelector(".st-heading .sr-headline")!;
  expect(headline).toHaveTextContent(/回撤 · 共同末日.*2024-06-17.*第 5 组 · 图外.*-6.00%.*第 2 组.*0.00%.*5 减 2.*-6.00 个百分点/);
  expect(row).toHaveTextContent("共同末日 2024-06-17 · 回撤 差值（5 减 2） -6.00 个百分点");
  expect(row).toHaveTextContent("图中各组减去组合 2");
  const bar = (group: number) => row.querySelector(`.sr-series-difference[data-group="${group}"]`)!;
  expect(bar(1)).toHaveTextContent("-5.00");
  expect(bar(2)).toHaveTextContent("相同");
  expect(row.querySelector('[data-side="left"]')).toHaveTextContent("图外 · 第 5 组");
  expect(row.querySelector('[data-side="left"] b')).toHaveTextContent("-6.00%");
  expect(row.querySelector('.sr-pair-operands [data-side="right"]')).toHaveAttribute("data-group", "2");
  expect(document.querySelectorAll(".sr-series-reading")).toHaveLength(4);
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "Home" });
  expect(headline).toHaveTextContent(/回撤 · 查阅日.*2024-06-14.*0.00%.*0.00%.*5 减 2.*相同/);
  const header = headline.closest("header")!;
  expect(header.querySelector(".sr-metrics-heading")).toHaveTextContent(/共同区间收益.*收益 5 减 2/);
  expect(header).toHaveTextContent(/共同区间 2024-06-14 至 2024-06-17/);
  expect(header.querySelector(".sr-reading-scope")).toHaveTextContent(/突出 第 1 组.*导出 全部 5 组/);
  expect(row).toHaveTextContent("查阅日 2024-06-14 · 回撤 差值（5 减 2） 相同");
  expect(row.querySelector('[data-side="left"] b')).toHaveTextContent("0.00%");
  expect(document.querySelector(".sr-summary-guide")).toHaveTextContent("共同末日 2024-06-17");
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "End" });
  await user.selectOptions(screen.getByLabelText("核对左组"), "1");
  expect(headline).toHaveTextContent(/2024-06-17.*2 减 5.*\+6.00 个百分点/);
  expect(row).toHaveTextContent("图中各组减去组合 5");
  expect(row.querySelector('[data-side="right"]')).toHaveTextContent("参照组 图外 · 第 5 组");
  expect(bar(2)).toHaveTextContent("+6.00");
  expect(bar(2).querySelector("i")).toHaveStyle({ left: "50%", width: "50%" });
  await user.selectOptions(screen.getByLabelText("核对右组"), "3");
  expect(document.querySelector(".sr-ranking")).toHaveTextContent(/第 2 组最高.*第 5 组最低.*收益 2 减 4 \+3.00 个百分点/);
  expect(bar(2)).toHaveTextContent("+3.00");
  await user.selectOptions(screen.getByLabelText("核对左组"), "3");
  expect(document.querySelector(".sr-ranking")).toHaveTextContent("收益 4 减 2 -3.00 个百分点");
  expect(bar(4)).toHaveTextContent("-3.00");
  expect(row.querySelector('[data-side="left"]')).toHaveTextContent("被比较组");
});

it("follows the detail pair for two eligible groups without reordering the legend", async () => {
  const user = renderReport(true, ["甲", "乙", "丙"], 0, ["95", "100", "98"], 1);
  await user.click(button("回撤"));
  const context = screen.getByLabelText("图表与明细范围");
  const check = (order: string, delta: string) => {
    expect(context).toHaveTextContent("排名与导出 第 1、3 组");
    expect(context).toHaveTextContent("仅导出失败原因 第 2 组");
    expect(context).not.toHaveTextContent("仅明细核对");
    const detail = screen.getByLabelText("当前比较明细范围");
    expect(detail).toHaveTextContent("排名与导出 第 1、3 组");
    expect(detail).toHaveTextContent("仅导出失败原因 第 2 组");
    expect(detail).toHaveTextContent("突出 第 1 组");
    if (screen.queryByLabelText("核对左组")) {
      expect(context).toHaveTextContent("差值方向 " + order);
      expect(document.querySelector(".sr-pair-scope")).toHaveTextContent("排名与导出 第 1、3 组");
      expect(document.querySelector(".sr-pair-scope")).toHaveTextContent("差值方向 " + order);
    } else {
      expect(context).not.toHaveTextContent("差值方向");
      expect(context).toHaveTextContent("明细差值 " + order);
      expect(detail).toHaveTextContent("明细差值 " + order);
    }
    expect(screen.getByText(/^收益 \d 减/)).toHaveTextContent(`收益 ${order} ${delta} 个百分点`);
    expect(document.querySelector(".sr-pair-delta")).toHaveTextContent(`回撤 差值（${order}） ${delta} 个百分点`);
    const readings = document.querySelectorAll(".sr-pair-delta .sr-series-reading .sr-nav-value");
    expect(Array.from(readings, node => node.textContent)).toEqual(["-5.00%", "-2.00%"]);
    const operands = ["left", "right"].map(side =>
      document.querySelector(`.sr-pair-operands [data-side="${side}"] b`)?.textContent,
    );
    expect(operands).toEqual(order === "1 减 3" ? ["-5.00%", "-2.00%"] : ["-2.00%", "-5.00%"]);
    expect(screen.getByText(/^末日差值/)).toHaveTextContent(`末日差值（${order}） ${delta} 个百分点`);
    expect(document.querySelector(".sr-lines")).toHaveTextContent(/甲.*丙/);
  };
  check("1 减 3", "-3.00");
  await user.click(button("直达两组核对"));
  const left = screen.getByLabelText("核对左组");
  await user.selectOptions(left, "2");
  check("3 减 1", "+3.00");
  await user.selectOptions(left, "0");
  check("1 减 3", "-3.00");
  await user.selectOptions(left, "2");
  await user.keyboard("{Escape}");
  check("1 减 3", "-3.00");
});

it("separates failed reasons from exported groups and never promises a single-day ranking", async () => {
  const user = renderReport(true, ["甲", "乙", "丙"], 0, [], 2);
  const csv = button("导出 CSV");
  expect(csv).toHaveAccessibleDescription(/导出 2 组，另含 1 组失败原因 · 2 组排名/);
  await user.click(screen.getByLabelText("导出失败原因 3 丙"));
  await user.selectOptions(screen.getByLabelText("起始收盘"), "1");
  expect(csv).toHaveAccessibleDescription(/导出 2 组 · 单日不排名/);
  expect(csv).toHaveAccessibleDescription(/按勾选导出 第 1、2 组/);
  expect(csv).not.toHaveAccessibleDescription(/失败原因/);
  expect(csv).toBeEnabled();
  await user.click(screen.getByLabelText("参与比较 2 乙"));
  await user.click(screen.getByLabelText("参与比较 1 甲"));
  expect(csv).toBeDisabled();
  expect(csv).toHaveAccessibleDescription(/未选组合，无法导出/);
});

it.each([false, true])("tabs from the metric through the range to export and events (comparison %s)", async comparison => {
  const user = renderReport(comparison);
  await user.click(button(comparison ? "回撤" : "仓位"));
  const skip = button("跳到标的筛选与导出");
  const filter = screen.getByLabelText("标的筛选");
  const path = [
    ...(comparison ? [button("仓位")] : []), skip, screen.getByLabelText("起始收盘"),
    screen.getByLabelText("结果截止"), filter, button("导出 CSV"), button("从图表跳到事件摘要"),
  ];
  for (const control of path) {
    await user.tab();
    expect(control).toHaveFocus();
  }
  await user.tab({ shift: true });
  expect(button("导出 CSV")).toHaveFocus();
  await user.click(skip);
  expect(filter).toHaveFocus();
  await user.tab();
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("region", { name: "事件摘要" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(button("从事件返回标的筛选")).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(filter).toHaveFocus();
});

it("moves to eligible range boundaries without losing a valid instrument", async () => {
  const user = renderReport(true, ["甲", "乙"], 1);
  const start = screen.getByLabelText("起始收盘");
  const end = screen.getByLabelText("结果截止");
  const filter = screen.getByLabelText("标的筛选");
  await user.selectOptions(start, "1");
  await user.selectOptions(filter, "S0");
  end.focus();
  expect(fireEvent.keyDown(end, { key: "End" })).toBe(false);
  expect(filter).toHaveValue("S0");
  await user.keyboard("{Home}");
  expect(end).toHaveFocus();
  expect(end).toHaveValue("1");
  expect(filter).toHaveValue("S0");
  expect(button("导出 CSV")).toHaveAccessibleDescription(/单日不排名/);
  start.focus();
  await user.keyboard("{Home}");
  expect(start).toHaveValue("0");
  await user.keyboard("{End}");
  expect(start).toHaveFocus();
  expect(start).toHaveValue("1");
  end.focus();
  await user.keyboard("{End}");
  expect(end).toHaveValue("3");
  expect(filter).toHaveValue("S0");
});

it("keeps a valid stage filter but never reactivates an unavailable or explicitly cleared instrument", async () => {
  const names = ["甲", "乙"];
  const { item, snapshot, user } = reportFixture(names, 2, [], -1);
  snapshot.bars.S1[0].date = "2024-06-18";
  render(<Report item={item} snapshot={snapshot} names={names} initialGroup={0} comparison={false}
    back={vi.fn()} switchMode={vi.fn()} inspect={vi.fn()} copy={vi.fn()} duplicate={vi.fn()} refresh={vi.fn()} />);
  const end = screen.getByLabelText("结果截止");
  const filter = screen.getByLabelText("标的筛选");
  await user.selectOptions(filter, "S1");
  await user.selectOptions(end, "2");
  expect(filter).toHaveValue("S1");
  await user.selectOptions(end, "1");
  expect(filter).toHaveValue("");
  await user.selectOptions(end, "3");
  expect(filter).toHaveValue("");
  await user.selectOptions(filter, "S1");
  await user.selectOptions(filter, "");
  await user.selectOptions(end, "2");
  expect(filter).toHaveValue("");
});

it("leaves date type-ahead, modified keys, composition and open menus to the browser", () => {
  renderReport(false);
  const start = screen.getByLabelText("起始收盘");
  for (const event of [{ key: "2" }, { key: "ArrowDown" }, { key: "End", shiftKey: true }, { key: "End", isComposing: true }]) {
    expect(fireEvent.keyDown(start, event)).toBe(true);
  }
  vi.stubGlobal("CSS", { supports: () => true });
  vi.spyOn(start, "matches").mockImplementation(selector => selector === ":open");
  expect(fireEvent.keyDown(start, { key: "End" })).toBe(true);
  expect(start).toHaveValue("0");
});

it("pages complete trading days and keeps the filter and range independent of the page", async () => {
  const user = renderReport(false, ["甲"], 100);
  const dates = () => screen.queryByLabelText("持仓日期段");
  const rows = () => document.querySelectorAll(".sr-weights tbody tr");
  expect(rows()).toHaveLength(300);
  expect(rows()[299].firstChild?.textContent).toContain("2024-06-17");
  const next = button("下一页");
  next.focus();
  await user.keyboard("{Enter}{Enter}");
  expect(next).toHaveFocus();
  expect(next).toHaveAttribute("aria-disabled", "true");
  expect(rows()).toHaveLength(100);
  expect(rows()[0].firstChild?.textContent).toContain("2024-06-14");
  expect(rows()[0].lastChild).toHaveTextContent("—");
  await user.selectOptions(screen.getByLabelText("标的筛选"), "S3");
  expect(dates()).toBeNull();
  expect(rows()).toHaveLength(4);
  await user.selectOptions(screen.getByLabelText("标的筛选"), "");
  expect(dates()).toHaveValue("0");
  await user.selectOptions(dates()!, "1");
  expect(rows()).toHaveLength(100);
  await user.selectOptions(screen.getByLabelText("起始收盘"), "1");
  expect(dates()).toBeNull();
  expect(rows()).toHaveLength(300);
});

it("restores comparison only on entry, preserving pair order across cursor changes and explicit result edits", async () => {
  const mount = () => renderReport(false, ["甲", "乙", "丙"], 2, [], -1, identity);
  const identity = { id: "saved", fingerprint: "locked", version: 1 };
  const user = mount();
  await user.click(button("组合对比"));
  await user.selectOptions(screen.getByLabelText("结果组合"), "1");
  await user.selectOptions(screen.getByLabelText("起始收盘"), "1");
  await user.selectOptions(screen.getByLabelText("结果截止"), "2");
  await user.selectOptions(screen.getByLabelText("标的筛选"), "S1");
  await user.click(button("回撤"));
  await user.click(button("直达两组核对"));
  await user.selectOptions(screen.getByLabelText("核对左组"), "2");
  cleanup();
  identity.version++;
  mount();
  expect(screen.getByLabelText("结果组合")).toHaveValue("0");
  expect(screen.getByLabelText("结果截止")).toHaveValue("3");
  expect(screen.getByLabelText("标的筛选")).toHaveValue("");
  await user.click(button("组合对比"));
  expect(screen.getByLabelText("结果组合")).toHaveValue("1");
  expect(screen.getByLabelText("起始收盘")).toHaveValue("1");
  expect(screen.getByLabelText("结果截止")).toHaveValue("2");
  expect(screen.getByLabelText("标的筛选")).toHaveValue("S1");
  expect(button("回撤")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("核对左组")).toHaveValue("2");
  expect(screen.getByLabelText("核对右组")).toHaveValue("1");
  cleanup();
  mount();
  await user.selectOptions(screen.getByLabelText("结果组合"), "2");
  await user.selectOptions(screen.getByLabelText("结果截止"), "1");
  await user.click(button("组合对比"));
  expect(screen.getByLabelText("结果组合")).toHaveValue("2");
  expect(screen.getByLabelText("结果截止")).toHaveValue("1");
  expect(screen.getByLabelText("标的筛选")).toHaveValue("");
  expect(button("导出 CSV")).toHaveAccessibleDescription(/单日不排名/);
});

it("restores an explicit comparison reading and forgets it once outside the common range", async () => {
  const identity = { id: "reading", fingerprint: "locked", version: 1 };
  const mount = (compare: boolean) => renderReport(compare, ["甲", "乙"], 1, [], -1, identity);
  const chart = () => screen.getByRole("button", { name: /左右键查看日期/ });
  const user = mount(true);
  fireEvent.keyDown(chart(), { key: "ArrowLeft" });
  expect(chart()).toHaveAccessibleName(/^2024-06-18/);
  vi.spyOn(chart(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 660, 300));
  fireEvent.pointerMove(chart(), { pointerType: "mouse", clientX: 70, movementX: -300 });
  expect(chart()).toHaveAccessibleName(/^2024-06-14/);
  cleanup();
  mount(false);
  expect(document.querySelector(".sr-values time")).toHaveTextContent("2024-06-19");
  await user.click(button("组合对比"));
  expect(chart()).toHaveAccessibleName(/^2024-06-18/);
  await user.selectOptions(screen.getByLabelText("起始收盘"), "3");
  await user.selectOptions(screen.getByLabelText("起始收盘"), "0");
  expect(chart()).toHaveAccessibleName(/^2024-06-19/);
  await user.selectOptions(screen.getByLabelText("结果截止"), "1");
  fireEvent.keyDown(chart(), { key: "End" });
  cleanup();
  mount(true);
  await user.selectOptions(screen.getByLabelText("结果截止"), "3");
  expect(chart()).toHaveAccessibleName(/^2024-06-19/);
});

it("retains empty selections only for the same experiment, locked data and failures", async () => {
  const mount = (id = "a", fingerprint = "locked", failure = -1) =>
    renderReport(true, ["甲", "乙"], 0, [], failure, { id, fingerprint, version: 1 });
  const user = mount();
  await user.click(screen.getByLabelText("参与比较 2 乙"));
  await user.click(screen.getByLabelText("参与比较 1 甲"));
  cleanup();
  mount("b");
  expect(button("导出 CSV")).toBeEnabled();
  cleanup();
  mount();
  expect(button("导出 CSV")).toBeDisabled();
  cleanup();
  mount("a", "new");
  expect(button("导出 CSV")).toBeEnabled();
  await user.click(screen.getByLabelText("参与比较 1 甲"));
  cleanup();
  mount("a", "new", 1);
  expect(button("导出 CSV")).toBeEnabled();
});

it("drops stale instruments and pairs and tolerates malformed or blocked storage", () => {
  const mount = () => renderReport(true, ["甲", "乙", "丙"], 1, [], -1,
    { id: "stale", fingerprint: "locked", version: 1 });
  mount();
  cleanup();
  const key = "strategy:comparison:stale";
  const saved = JSON.parse(sessionStorage.getItem(key)!);
  sessionStorage.setItem(key, JSON.stringify({
    ...saved, selected: [true, false, true], filter: "missing", pair: [0, 1],
  }));
  mount();
  expect(screen.queryByLabelText("核对左组")).toBeNull();
  expect(screen.getByLabelText("标的筛选")).toHaveValue("");
  expect(button("导出 CSV")).toHaveAccessibleDescription(/导出 2 组/);
  cleanup();
  sessionStorage.setItem(key, "{");
  mount();
  expect(button("导出 CSV")).toHaveAccessibleDescription(/导出 3 组/);
  cleanup();
  vi.stubGlobal("sessionStorage", undefined);
  mount();
  expect(button("导出 CSV")).toBeEnabled();
});

it("keeps initial result requests undated and clears the prior error when changing experiments", async () => {
  const names = ["甲", "乙"];
  const workspace = (name: string) => {
    const { item } = reportFixture(names, 2, [], -1);
    item.draft.name = name;
    item.status = "完成";
    item.runs = names.map(id => ({ id, revision: 3, date: "2024-06-19", cash: "100", netAsset: "100", holdings: 0 }));
    return <AnalysisWorkspace active item={item} names={names} catalog={{ revision: 1, methods: [], packages: [] }}
      back={vi.fn()} copy={vi.fn()} />;
  };
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(Error("实验甲故障")).mockReturnValueOnce(new Promise(() => {})));
  const { rerender } = render(workspace("第一实验"));
  expect(await screen.findByRole("alert")).toHaveTextContent("实验甲故障");
  expect(screen.getByText("第一实验")).toBeVisible();
  expect(document.body).not.toHaveTextContent("2024-06");
  rerender(workspace("第二实验"));
  expect(screen.getByRole("status")).toHaveTextContent("正在读取已提交账本");
  expect(screen.getByText("第二实验")).toBeVisible();
  expect(document.body).not.toHaveTextContent(/第一实验|实验甲故障|2024-06/);
});

it.each([true, false])("carries a live comparison through an explicit append (at latest %s)", async latest => {
  const names = ["甲", "乙", "丙", "丁"];
  const { item, snapshot, user } = reportFixture(names, 2, [], -1);
  item.status = "完成";
  item.runs = names.map(id => ({ id, revision: 3, date: "2024-06-19", cash: "100", netAsset: "100", holdings: 0 }));
  const previous = {
    ...snapshot, common: 2, version: 0,
    groups: snapshot.groups.map(days => days.slice(0, 3)),
    progress: snapshot.progress.map(g => ({ ...g, revision: 2, date: "2024-06-18", view: 2 })),
  };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(previous));
  if (!latest) fetch.mockRejectedValueOnce(Error("读取中断"));
  vi.stubGlobal("fetch", fetch.mockResolvedValueOnce(Response.json(snapshot)));
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("sessionStorage", undefined);
  render(<AnalysisWorkspace active item={item} names={names} catalog={{ revision: 1, methods: [], packages: [] }} back={vi.fn()} copy={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name: "组合对比" }));
  await user.click(screen.getByLabelText("参与比较 4 丁"));
  await user.selectOptions(screen.getByLabelText("结果组合"), "1");
  await user.selectOptions(screen.getByLabelText("起始收盘"), latest ? "1" : "0");
  if (!latest) await user.selectOptions(screen.getByLabelText("结果截止"), "1");
  await user.selectOptions(screen.getByLabelText("标的筛选"), "S1");
  await user.click(button("回撤"));
  await user.click(button("直达两组核对"));
  await user.selectOptions(screen.getByLabelText("核对左组"), "2");
  await user.click(button("更新结果"));
  if (!latest) {
    const retry = await screen.findByRole("button", { name: "重试" });
    expect(screen.getByRole("alert")).toHaveTextContent("读取中断 · 比较结果尚未更新");
    expect(screen.getByText("原比较条件 · 回撤").parentElement).toHaveTextContent("起始收盘 2024-06-14 · 原结果截止 2024-06-17");
    expect(screen.getByText(/纳入 3 组/)).toHaveTextContent("（1、2、3） · 突出第 2 组");
    expect(screen.getByText(/标的筛选/)).toHaveTextContent("S1 · 核对第 3 组减第 2 组");
    expect(document.body).not.toHaveTextContent(/2024-06-1[89]/);
    await user.click(retry);
  }
  expect(await screen.findByLabelText("起始收盘")).toHaveValue(latest ? "1" : "0");
  expect(screen.getByLabelText("结果截止")).toHaveValue(latest ? "3" : "1");
  expect(screen.getByText(latest ? /已延续比较条件/ : /已更新至 2024-06-19，保留原截止/)).toBeVisible();
  expect(screen.getByLabelText("标的筛选")).toHaveValue("S1");
  expect(screen.getByLabelText("结果组合")).toHaveValue("1");
  expect(screen.getByLabelText("参与比较 4 丁")).not.toBeChecked();
  expect(button("回撤")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("核对左组")).toHaveValue("2");
  expect(screen.getByLabelText("核对右组")).toHaveValue("1");
});

it("rejects a changed lock, replaced history, failed group or regressing progress during refresh", () => {
  const { item, snapshot } = reportFixture(["甲", "乙"], 1, [], -1);
  const old = {
    ...snapshot, common: 2,
    groups: snapshot.groups.map(days => days.slice(0, 3)),
    progress: [{ revision: 2, view: 2, date: "2024-06-18" }, { revision: 4, view: 2, date: "2024-06-20" }],
  };
  const scope = comparisonScope(item, old);
  const update = comparisonUpdate(scope, old, {
    focus: 0, selected: [true, true], start: 1, end: 2, mode: "仓位", pair: null, filter: "",
  });
  expect(update).toBeDefined();
  expect(continueComparison(update, comparisonScope(item, snapshot), snapshot)).toBeUndefined();
  snapshot.progress[1] = { ...snapshot.progress[1], ...old.progress[1] };
  const next = comparisonScope(item, snapshot);
  expect(continueComparison(update, next, snapshot)?.end).toBe(3);
  item.preview!.fingerprint = "replaced";
  expect(continueComparison(update, comparisonScope(item, snapshot), snapshot)).toBeUndefined();
  snapshot.progress[1].failure = { date: "2024-06-21", reason: "失败" };
  expect(continueComparison(update, next, snapshot)).toBeUndefined();
  snapshot.progress[1].failure = undefined;
  for (const group of snapshot.groups) group[1].date = "2024-06-16";
  expect(continueComparison(update, next, snapshot)).toBeUndefined();
});
