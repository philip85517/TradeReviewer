import { act, fireEvent, render, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { comparisonRates, ComparisonMetricsHeading, ComparisonSummary, ComparisonTable } from "./comparison";
import type { ReportGroup } from "./report-data";

it("summarizes ranked returns in group order for two and by extremes for more", () => {
  const groups = ["1.00000000000000001", "99", "1.00000000000000003", "-2"].map((returnPct, index) => ({
    index, name: "策略", rank: [2, null, 1, 3][index], result: { returnPct }, days: [{}, {}],
  })) as ReportGroup[];
  const heading = (rows: ReportGroup[]) => <ComparisonMetricsHeading groups={rows} current={rows[0]} />;
  const { container, rerender } = render(heading(groups.slice(0, 3)));
  expect(container).toHaveTextContent(/共同区间收益.*第 3 组.*领先.*第 1 组/);
  expect(container).toHaveTextContent("收益 1 减 3 -2e-17 个百分点");
  expect(container).not.toHaveTextContent("99%");
  rerender(<ComparisonMetricsHeading groups={groups.slice(0, 3)} current={groups[2]} checkedPair={[2, 0]} />);
  expect(container).toHaveTextContent(/第 3 组.*领先.*第 1 组.*收益 3 减 1 \+2e-17 个百分点/);
  rerender(heading(groups));
  expect(container).toHaveTextContent(/第 3 组最高.*第 4 组最低.*收益 3 减 4 ≈\+3.00 个百分点/);
  rerender(heading([{ ...groups[0], rank: 1 }, { ...groups[2], rank: 1, result: groups[0].result }]));
  expect(container).toHaveTextContent("第 1、3 组并列");
  expect(container).toHaveTextContent("收益 1 减 3 0.00 个百分点");
  rerender(heading(groups.slice(0, 2)));
  expect(container).not.toHaveTextContent("百分点");
  rerender(heading(groups.map(group => ({ ...group, rank: null }))));
  expect(container).not.toHaveTextContent("百分点");
});

it("keeps the return column consistent across the half-basis-point rounding boundary", () => {
  const groups = ["0", "-0.002", "-0.004", "-0.006"].map((returnPct, index) => ({
    index, days: [{}, {}], result: { returnPct },
  })) as ReportGroup[];
  expect([...comparisonRates(groups).values()]).toEqual(["0.000%", "-0.002%", "-0.004%", "-0.006%"]);
});

it("keeps close returns comparable across rounding boundaries and pair swaps", () => {
  const groups = ["-0.1058943435480807", "-0.0999000999000999", "-0.1038966817713475"].map((returnPct, index) => ({
    index, days: [{}, {}], result: { returnPct },
  })) as ReportGroup[];
  const labels = ["-0.1058943%", "-0.0999001%", "-0.1038967%"];
  expect([...comparisonRates(groups).values()]).toEqual(labels);
  expect([...comparisonRates(groups.reverse()).values()]).toEqual(labels.reverse());
});

it("distinguishes tiny and close returns without breaking true ties or exposing excluded returns", () => {
  const groups = ["-4e-10", "-4e-19", "1.00000001", "1.00000002", "1.00000002", "99"].map(
    (returnPct, index) => ({
      name: "策略 v1",
      index,
      rank: [5, 4, 3, 1, 1, null][index],
      result: { returnPct },
      days: index === 5 ? [] : [{}],
      reason: index === 5 ? "未选择" : "",
    }),
  ) as ReportGroup[];
  const select = vi.fn();
  const { container, rerender } = render(
    <ComparisonSummary groups={groups} featured={[0, 1, 2, 3]} active={1} select={select} />,
  );
  const names = within(container)
    .getAllByRole("button")
    .map((button) => button.textContent);
  expect(names[0]).toContain("并列第 1 名");
  expect(names[1]).toContain("+1.00000002%");
  expect(names[2]).toContain("+1.00000001%");
  expect(names[3]).toContain("-4e-19%");
  expect(names[4]).toContain("-4e-10%");
  expect(names[5]).not.toContain("99");
  expect(container.textContent).toContain("共同首日净值 1.0000");
  const summary = within(container);
  expect(summary.getByRole("status")).toHaveTextContent("图上第 1、2、3、4 组 · 当前第 2 组");
  expect(names[0]).toContain("图上 · 并列第 1 名");
  expect(names[5]).not.toContain("换下");
  summary.getByRole("button", { name: /组合 5 .*换下第 4 组/ }).click();
  expect(select).toHaveBeenCalledWith(4);
  rerender(<ComparisonSummary groups={groups} featured={[0, 1, 2, 4]} active={4} select={select} />);
  expect(summary.getByRole("status")).toHaveTextContent("图上第 1、2、3、5 组 · 当前第 5 组");
  expect(summary.getByRole("button", { pressed: true })).toHaveTextContent("当前 · 并列第 1 名");
  expect(summary.getByRole("button", { name: /组合 4 .*换下第 5 组/ })).toBeEnabled();
  rerender(<ComparisonSummary groups={groups.slice(0, 2)} featured={[0, 1]} active={1} select={select} />);
  expect(summary.queryByRole("status")).toBeNull();
  rerender(<ComparisonSummary groups={[groups[5]]} featured={[]} active={5} select={select} />);
  expect(container.textContent).not.toContain("1.0000");
});

it("reveals the focused empty search and its feedback together on input and resize", () => {
  const groups = Array.from({ length: 5 }, (_, index) => ({
    index,
    name: "策略",
    rank: 1,
    days: [{}],
    result: { returnPct: "0" },
    reason: "",
  })) as ReportGroup[];
  const { container } = render(<ComparisonSummary groups={groups} featured={[]} active={0} select={vi.fn()} />);
  const input = within(container).getByRole("searchbox");
  const list = container.querySelector(".sr-summary")!;
  let top = window.innerHeight - 48;
  vi.spyOn(input, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 44));
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top + 56, 300, 20));
  const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  try {
    input.focus();
    fireEvent.change(input, { target: { value: "无命中" } });
    expect(scroll).toHaveBeenCalledWith({ top: 36, behavior: "instant" });
    top += 17;
    fireEvent.resize(window);
    expect(scroll).toHaveBeenLastCalledWith({ top: 53, behavior: "instant" });
    top = 510;
    fireEvent.resize(window);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveFocus();
    input.blur();
    top = -180;
    fireEvent.resize(window);
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    scroll.mockRestore();
  }
});

it("locates exact groups without changing scope and keeps focus while editing a reordered comparison", () => {
  const groups = Array.from({ length: 32 }, (_, index) => ({
    index,
    name: index < 30 ? "策略 v1" : "同名",
    rank: index === 30 ? null : 32 - index,
    result: { returnPct: "1" },
    days: index === 30 ? [] : [{}],
    reason: index === 30 ? "缺行情" : "",
  })) as ReportGroup[];
  const select = vi.fn();
  const scope = { selected: groups.map(() => true), failed: groups.map((g) => !!g.reason), toggle: vi.fn() };
  const view = () => <ComparisonSummary groups={groups} featured={[0]} active={0} select={select} scope={scope} />;
  const { container, rerender } = render(view());
  const summary = within(container);
  const search = summary.getByRole("searchbox");
  const find = (value: string) => fireEvent.change(search, { target: { value } });
  const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(summary.queryByRole("checkbox")).toBeNull();
  search.focus();
  find("33");
  expect(summary.getByText(/没有匹配/)).toBeVisible();
  find("同名");
  expect(summary.getAllByRole("button", { name: /同名/ })).toHaveLength(2);
  find("");
  fireEvent.keyDown(search, { key: "Enter" });
  const first = summary.getByRole("button", { name: /组合 32 / });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: "End" });
  const last = summary.getByRole("button", { name: /组合 1 / });
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, { key: "Home" });
  expect(first).toHaveFocus();
  expect(select).not.toHaveBeenCalled();
  search.focus();
  find("3");
  expect(summary.getAllByRole("button", { name: /组合/ })).toHaveLength(1);
  find("32");
  fireEvent.keyDown(search, { key: "Enter", isComposing: true });
  expect(search).toHaveFocus();
  fireEvent.keyDown(search, { key: "Enter" });
  expect(summary.getByRole("button", { name: /组合 32/ })).toHaveFocus();
  expect(select).not.toHaveBeenCalled();
  escape();
  expect(search).toHaveValue("");
  find("31");
  fireEvent.keyDown(search, { key: "Enter" });
  const reason = summary.getByRole("checkbox", { name: "附上第 31 组失败原因 同名" });
  expect(reason).toHaveFocus();
  expect(reason.closest("label")).toHaveTextContent("仅导出");
  expect(summary.getByRole("button", { name: /组合 31.*失败/ })).toBeDisabled();
  expect(scope.toggle).not.toHaveBeenCalled();
  fireEvent.click(reason);
  expect(scope.toggle).toHaveBeenCalledWith(30);
  escape();
  const choice = summary.getByRole("checkbox", { name: "纳入第 32 组 同名" });
  expect(choice.closest("label")).toHaveTextContent("参与");
  choice.focus();
  fireEvent.click(choice);
  expect(scope.toggle).toHaveBeenLastCalledWith(31);
  scope.selected = scope.selected.map((_, index) => index !== 31);
  groups[31] = { ...groups[31], days: [], rank: null, reason: "未选择" };
  rerender(view());
  expect(choice).toHaveFocus();
  expect(summary.getAllByRole("checkbox")[0]).toBe(choice);
  expect(summary.getByRole("button", { name: /组合 32.*未参与/ })).toBeDisabled();
  escape();
  expect(summary.getByRole("button", { name: "调整范围", expanded: false })).toHaveFocus();
  expect(summary.getAllByRole("button", { name: /组合/ }).at(-1)).toHaveTextContent("组合 32");
  scope.failed.fill(true);
  rerender(view());
  expect(summary.getByRole("button", { name: "调整范围" })).toBeDisabled();
});

it("keeps excluded ledgers and compares only the two eligible columns on each metric row", () => {
  let measure!: () => void;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private resize: () => void) {}
      observe(element: HTMLElement) {
        if (element.matches(".sr-comparison")) measure = this.resize;
      }
      disconnect() {}
    },
  );
  const groups = ["2.54", "99", "1.84"].map((returnPct, index) => ({
    index,
    name: "策略 v" + (index + 1),
    days: index === 1 ? [] : [{ date: "2024-06-14" }, { date: "2024-09-13" }],
    reason: index === 1 ? "未选择" : "",
    result: {
      returnPct,
      maxDrawdownPct: index ? "-2.17" : "-3.20",
      fees: index ? "96.20" : "128.40",
      slippage: index ? "0.0000002" : "0",
      principal: "100000",
    },
  })) as ReportGroup[];
  const item = {
    draft: { groups: groups.map(() => ({ fee: "0.1", tax: "0", slippage: "0" })) },
    preview: { groups: groups.map(() => ({ method: { rebalance: "daily", quantity: 100 } })) },
  } as React.ComponentProps<typeof ComparisonTable>["item"];
  try {
    const { container, rerender } = render(
      <ComparisonTable
        groups={groups}
        active={0}
        item={item}
        selected={[true, false, true]}
        select={() => {}}
        toggle={() => {}}
      />,
    );
    const table = within(container);
    expect(table.getByRole("rowheader", { name: "共同区间收益排名" })).toBeVisible();
    expect(table.getByRole("checkbox", { name: "参与比较 3 策略 v3" })).toBeChecked();
    expect(table.getByRole("button", { name: "3 · 策略 v3", pressed: false })).toHaveAccessibleDescription(
      "突出曲线",
    );
    expect(table.getByRole("columnheader", { name: /差值.*1 减 3/ })).toBeVisible();
    expect(table.getByRole("button", { name: /2 · 策略 v2/ })).toBeDisabled();
    expect(table.getByRole("row", { name: /状态/ })).toHaveTextContent("未选择");
    const cells = (name: string) =>
      within(table.getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("区间收益")).toEqual(["+2.54%", "—", "+1.84%", "+0.70 百分点"]);
    expect(cells("最大回撤").at(-1)).toBe("-1.03 百分点");
    expect(cells("费用").at(-1)).toBe("+32.20 元");
    expect(cells("滑点")).toEqual(["¥0.00", "—", "¥0.0000002", "-0.0000002 元"]);
    const select = vi.fn();
    const toggle = vi.fn();
    const view = (rows = groups) => (
      <ComparisonTable
        groups={rows}
        active={0}
        item={item}
        selected={rows.map((g) => !!g.days.length)}
        select={select}
        toggle={toggle}
      />
    );
    const singleDay = groups.map((group) => ({
      ...group, days: group.days.slice(0, 1), rank: null,
      result: { ...group.result, returnPct: null },
    }));
    rerender(view(singleDay));
    expect(cells("费用")).toEqual(["¥128.40", "—", "¥96.20"]);
    expect(cells("滑点")).toEqual(["¥0.00", "—", "¥0.0000002"]);
    for (const name of ["区间收益", "共同区间收益排名", "最大回撤"])
      expect(cells(name)).toEqual(["—", "—", "—"]);
    groups[0].result.maxDrawdownPct = "-0.1";
    groups[2].result.maxDrawdownPct = "-0.4976123456789012345678";
    rerender(view());
    const delta = container.querySelector('[data-label="最大回撤"] .sr-delta')!;
    expect(delta).toHaveTextContent("≈+0.397612 百分点");
    expect(delta.querySelector("[title]")).toHaveAttribute("title", "+0.3976123456789012345678 百分点");
    Object.assign(groups[0].result, { maxDrawdownPct: "-0.1000001998", fees: "1234.501", slippage: "1.101" });
    Object.assign(groups[2].result, { maxDrawdownPct: "-0.1", fees: "1234.502", slippage: "1.102" });
    rerender(view());
    expect(cells("最大回撤")).toEqual(["-0.1000002%", "—", "-0.1000000%", "-1.998e-7 百分点"]);
    expect(cells("费用")).toEqual(["¥1,234.501", "—", "¥1,234.502", "-0.001 元"]);
    expect(cells("滑点")).toEqual(["¥1.101", "—", "¥1.102", "-0.001 元"]);
    const frame = table.getByRole("region", { name: "比较明细" });
    Object.defineProperty(frame, "clientWidth", { value: 230 });
    act(() => measure());
    const reveal = vi.fn();
    frame.scrollIntoView = reveal;
    Object.defineProperty(frame, "scrollHeight", { value: 640 });
    frame.scrollLeft = 230;
    const last = within(frame).getByRole("button", { name: "末行" });
    last.focus();
    fireEvent.click(last);
    expect(frame.scrollLeft).toBe(230);
    expect(frame.scrollTop).toBe(640);
    expect(reveal).toHaveBeenLastCalledWith({ block: "end", inline: "nearest" });
    fireEvent.click(within(frame).getByRole("button", { name: "首行" }));
    expect(frame.scrollTop).toBe(0);
    expect(reveal).toHaveBeenLastCalledWith({ block: "start", inline: "nearest" });
    for (const metric of ["区间收益", "最大回撤", "费用", "滑点"]) {
      const [first, , third] = cells(metric);
      const readings = frame.querySelectorAll(`[data-label="${metric}"] .sr-delta-values > span`);
      expect(Array.from(readings, (node) => node.textContent)).toEqual([`1组 ${first}`, `3组 ${third}`]);
    }
    expect(cells("状态").at(-1)).toBe("—");
    rerender(view(groups.map((g) => g.index === 2 ? { ...g, result: { ...g.result, maxDrawdownPct: null } } : g)));
    expect(cells("最大回撤").at(-1)).toBe("—");
    rerender(view());
    const open = table.getByRole("button", { name: "两组核对" });
    fireEvent.click(open);
    expect(cells("费用").at(-1)).toBe("-0.001 元");
    const check = within(table.getByRole("region", { name: "两组核对" }));
    const right = check.getByRole("combobox", { name: "核对右组" });
    expect(within(right).getAllByRole("option")).toHaveLength(2);
    expect(right).toHaveValue("2");
    const left = check.getByRole("combobox", { name: "核对左组" });
    expect(fireEvent.keyDown(right, { key: "Home" })).toBe(false);
    expect(right).toHaveValue("0");
    expect(left).toHaveValue("2");
    expect(fireEvent.keyDown(left, { key: "End" })).toBe(false);
    expect(fireEvent.keyDown(right, { key: "End" })).toBe(false);
    expect(right).toHaveValue("2");
    expect(left).toHaveValue("0");
    expect(table.getAllByRole("table")).toHaveLength(1);
    expect(table.queryByRole("checkbox")).toBeNull();
    const all = table.getByRole("button", { name: "全部组合" });
    fireEvent.click(all);
    expect(table.getByRole("row", { name: /状态/ })).toHaveTextContent("未选择");
    fireEvent.click(open);
    fireEvent.keyDown(table.getByRole("combobox", { name: "核对右组" }), { key: "Escape" });
    expect(all).toHaveFocus();
    expect(all).toHaveAttribute("aria-pressed", "true");
    groups[1] = { ...groups[1], days: groups[0].days, reason: "", rank: 1 };
    groups[0].rank = 2;
    groups[2].rank = 3;
    rerender(view());
    fireEvent.click(open);
    const local = within(table.getByRole("region", { name: "两组核对" }));
    fireEvent.change(local.getByRole("combobox", { name: "核对右组" }), { target: { value: "2" } });
    expect(local.getByRole("row", { name: /区间收益 .*%/ })).toHaveTextContent("+2.54%+1.84%+0.70 百分点");
    expect(local.getByRole("row", { name: /共同区间收益排名/ })).toHaveTextContent("第 2 名第 3 名");
    fireEvent.change(local.getByRole("combobox", { name: "核对左组" }), { target: { value: "2" } });
    expect(local.getByText("差值（3 减 1）")).toBeVisible();
    expect(local.getByText("-0.70 百分点")).toBeVisible();
    expect(local.getByRole("row", { name: /最大回撤/ })).toHaveTextContent("-0.1000000%-0.1000002%+1.998e-7 百分点");
    expect(local.getByRole("row", { name: /费用/ })).toHaveTextContent("¥1,234.502¥1,234.501+0.001 元");
    expect(local.getByRole("row", { name: /^滑点/ })).toHaveTextContent("¥1.102¥1.101+0.001 元");
    Object.assign(groups[2].result, { maxDrawdownPct: "-0.1000001998", fees: null, slippage: "1.1010" });
    rerender(view());
    expect(local.getByRole("row", { name: /最大回撤/ })).toHaveTextContent("-0.10%-0.10%0.00 百分点");
    expect(local.getByRole("row", { name: /费用/ })).toHaveTextContent("—¥1,234.50—");
    expect(local.getByRole("row", { name: /^滑点/ })).toHaveTextContent("¥1.10¥1.100.00 元");
    expect(toggle).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    groups[1].days = [];
    groups[2].days = [];
    rerender(view());
    expect(table.queryByRole("region", { name: "两组核对" })).toBeNull();
    const pair = groups.slice(0, 2);
    pair[1].name = "相同前缀".repeat(6) + "尾标 v2";
    pair[1].result.principal = "99999999999999.99999999";
    rerender(
      <ComparisonTable
        groups={pair}
        active={0}
        item={item}
        selected={[true, false]}
        select={() => {}}
        toggle={() => {}}
      />,
    );
    expect(table.queryByRole("button", { name: "两组核对" })).toBeNull();
    expect(cells("初始本金")).toEqual(["¥100,000.00", "¥99,999,999,999,999.99999999", "—"]);
    expect(table.getByRole("columnheader", { name: "两组可比时显示差值" })).toBeVisible();
    expect(table.getByRole("button", { name: "2 · " + pair[1].name })).toHaveTextContent("相同前缀相同…缀尾标 v2");
    expect(table.getByText("核对完整名称").closest("details")).toHaveTextContent(pair[1].name);

    checkContinuedMetric(container.querySelector("table")!);

    groups[1].days = groups[0].days;
    groups[2].days = groups[0].days;
    for (let index = 3; index < 32; index++) {
      groups.push({ ...groups[0], index, days: index === 30 ? [] : groups[0].days });
      item.draft.groups.push(item.draft.groups[0]);
      item.preview!.groups.push(item.preview!.groups[0]);
    }
    rerender(view());
    fireEvent.click(table.getByRole("button", { name: "两组核对" }));
    const [first, second] = table.getAllByRole("combobox");
    const checkPair = (picker: HTMLElement, digits: string, leftGroup: number, rightGroup: number) => {
      for (const key of digits) fireEvent.keyDown(picker, { key });
      expect(first).toHaveValue(String(leftGroup - 1));
      expect(second).toHaveValue(String(rightGroup - 1));
    };
    checkPair(first, "2", 2, 1);
    checkPair(first, "2", 22, 2);
    checkPair(second, "22", 2, 22);
    checkPair(second, "31", 2, 22);
    checkPair(first, "32", 32, 22);
    expect(toggle).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("pairs the last chart reading with the common return even when positions are filtered", () => {
  const groups = ["1.00000001", "1.00000002"].map((nav, index) => ({
    index,
    name: "同名",
    rank: 2 - index,
    days: [{ date: "2024-01-02" }, { date: "2024-01-03" }],
    rebased: ["1", nav],
    result: {
      returnPct: index ? "0.000002" : "0.000001",
      days: [{}, { drawdownPct: "-3", positionPct: index ? "79.999" : "80", weights: index ? [] : [{ instrumentId: "A", actualPct: "0" }] }],
    },
  })) as ReportGroup[];
  const view = (mode: string, filter = "", active = 0) => (
    <ComparisonSummary groups={groups} featured={[0, 1]} active={active} select={vi.fn()} mode={mode} filter={filter} />
  );
  const { container, rerender } = render(view("净值"));
  const current = within(container).getByRole("button", { pressed: true });
  expect(current).toHaveTextContent("1.00000001");
  expect(current).toHaveTextContent("+0.000001%");
  const guide = container.querySelector(".sr-summary-guide")!;
  expect(guide).toHaveTextContent("末日差值（1 减 2） -0.00000001");
  rerender(view("净值", "", 1));
  expect(guide).toHaveTextContent("末日差值（1 减 2） -0.00000001");
  rerender(view("回撤"));
  expect(guide).toHaveTextContent("末日差值（1 减 2） 相同");
  expect(current).toHaveTextContent("-3.00%");
  rerender(view("仓位"));
  expect(current).toHaveTextContent("末日总仓位");
  expect(current).toHaveTextContent("80.000%");
  expect(guide).toHaveTextContent("末日差值（1 减 2） +0.001 个百分点");
  rerender(view("仓位", "A"));
  expect(guide).toHaveTextContent("末日差值（1 减 2） —");
  expect(current).toHaveTextContent("末日 A 仓位");
  expect(current).toHaveTextContent("0.00%");
  expect(within(container).getByRole("button", { pressed: false })).toHaveTextContent("—");
  expect(current).toHaveTextContent("当前 · 第 2 名");
  expect(current).toHaveTextContent("+0.000001%");

  groups[0].rebased = ["1", "1.1234567890123456789012345678901"];
  rerender(view("净值"));
  expect(guide.querySelector("[aria-hidden]")).toHaveTextContent("≈+0.123457");
  expect(guide.querySelector("[title]")).toHaveAttribute("title", "+0.1234567690123456789012345678901");
  groups[1].days = [];
  groups[0].days = groups[0].days.slice(0, 1);
  groups[0].rank = null;
  groups[0].result.returnPct = null;
  rerender(view("净值"));
  expect(guide).toHaveTextContent("仅一个共同交易日，区间收益与最大回撤不计算，不排名");
  expect(guide).not.toHaveTextContent("收益降序");
  expect(guide).not.toHaveTextContent("末日差值");
});

function checkContinuedMetric(table: HTMLTableElement) {
  const slot = table.querySelector(".sr-continued-metric")!;
  const body = table.tBodies[0];
  const row = body.querySelector<HTMLTableRowElement>('[data-label="初始本金"]')!;
  const range = document.createRange();
  const originalHeight = window.innerHeight;
  let edge = 128;
  let wrapped = false;
  let nameVisible = false;
  let visible = 0;
  const clipped = () => new DOMRect(0, edge + visible - 18, 80, 18);
  Object.assign(range, {
    getClientRects: () => {
      if (slotHeight && range.startContainer === row.cells[0]) {
        return [new DOMRect(0, edge + (nameVisible ? 2 : -24), 80, 18)];
      }
      if (nameVisible) return [new DOMRect(0, edge + 34, 80, 18)];
      // A screen-reader exact value can end 1px above the visible approximation.
      return wrapped && range.startContainer === row.cells[2]
        ? [clipped(), new DOMRect(0, clipped().top - 1, 80, 18), new DOMRect(0, edge + 12, 80, 16)]
        : [clipped()];
    },
  });
  const createRange = vi.spyOn(document, "createRange").mockReturnValue(range);
  let slotHeight = 18;
  Object.defineProperty(slot, "offsetHeight", { get: () => slotHeight });
  table.tHead!.getBoundingClientRect = () => new DOMRect(0, 0, 300, 128);
  body.getBoundingClientRect = () => new DOMRect(0, -200, 300, 450);
  for (const cell of row.cells) {
    cell.getBoundingClientRect = () => new DOMRect(0, edge + visible - 22, 80, 29);
  }
  row.getBoundingClientRect = () => new DOMRect(0, edge - 47, 300, wrapped ? 74 : 47 + visible + 7);
  body.rows[body.rows.length - 1].getBoundingClientRect = () => new DOMRect(0, 110, 300, 74);
  try {
    for (edge of [128, 34]) {
      vi.stubGlobal("innerHeight", edge === 128 ? 480 : 479);
      visible = 18 * 0.52;
      wrapped = true;
      fireEvent.scroll(window);
      expect(edge === 128 ? slot.textContent : body.dataset.continued).toBe("初始本金");
      expect(row.cells[2].style.clipPath).toBe("inset(22px 0 0)");
      wrapped = false;
      fireEvent.scroll(window);
      expect(row.cells[1].style.clipPath).toBe("inset(22px 0 0)");
      expect(slot.textContent).toBe("");
      expect(body.dataset.continued).toBe("");
      // 359×480 after scrolling back one step has room to move the entire line below the header.
      visible = 12.796875;
      fireEvent.scroll(window);
      expect(edge === 128 ? slot.textContent : body.dataset.continued).toBe("初始本金");
      expect(row.cells[1].style.clipPath).toBe("");
      expect(row.cells[2].style.clipPath).toBe("");
      expect(row.cells[1].style.getPropertyValue("--sr-value-offset")).toBe("5.203125px");
      expect(row.cells[2].style.getPropertyValue("--sr-value-offset")).toBe("5.203125px");
      // One more step clips padding alone. The visible name is sufficient.
      nameVisible = true;
      fireEvent.scroll(window);
      expect(slot.textContent).toBe("");
      expect(body.dataset.continued).toBe("");
      expect(row.cells[0].style.clipPath).toBe("");
      expect(row.cells[1].style.getPropertyValue("--sr-value-offset")).toBe("");
      nameVisible = false;
    }
    // 760×375: the metric name and values cross the sticky edge together.
    slotHeight = 0;
    edge = 89;
    vi.stubGlobal("innerHeight", 375);
    table.tHead!.getBoundingClientRect = () => new DOMRect(0, 0, 680, edge);
    visible = 11.3984375;
    fireEvent.scroll(window);
    expect(row.cells[0].style.clipPath).toBe("inset(22px 0 0)");
    expect(row.cells[1].style.clipPath).toBe("inset(22px 0 0)");
    expect(slot.textContent).toBe("");
    visible = 18;
    fireEvent.scroll(window);
    expect(row.cells[1].style.clipPath).toBe("");
  } finally {
    createRange.mockRestore();
    vi.stubGlobal("innerHeight", originalHeight);
  }
}
