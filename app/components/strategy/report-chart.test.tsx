import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComparisonSummary, comparisonValue, revealReportFocus } from "./comparison";
import type { ReportGroup } from "./report-data";
import { comparisonReadings, ReportChart } from "./report-chart";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function chart(values: (string | null)[], targets?: (string | null)[], extra: string[] = []) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const lines = [
    { name: "现金", values: ["100", "97.9", "98"] },
    { name: "B", values, targets },
    { name: "C", values: ["0", "0", "0.05"] },
    ...extra.map((name) => ({ name, values: ["0", "0", "0"] })),
  ];
  const { container } = render(
    <ReportChart
      lines={lines}
      dates={["2024-06-14", "2024-06-17", "2024-06-18"]}
      active={0}
      select={vi.fn()}
      unit="%"
    />,
  );
  return {
    slider: screen.getByRole("slider"),
    deltas: () => Array.from(container.querySelectorAll<HTMLElement>(".sr-position-delta")),
  };
}

it("keeps four symbols inline without additional keyboard stops", () => {
  chart(["0", "2.1", "1.95"], undefined, ["D", "E"]);
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.queryByText(/标的图例/)).toBeNull();
});

it("separates long holdings from cash and keeps the same reading list through date and focus changes", () => {
  const { slider, deltas } = chart(["0", "2.1", "1.95"], undefined, ["D", "E", "F"]);
  const legend = screen.getByText("标的图例（5）").closest("details");
  expect(legend).not.toHaveAttribute("open");
  expect(legend).toHaveTextContent("BCDEF");
  const list = screen.getByRole("region", { name: "标的仓位读数" });
  expect(list).toHaveAttribute("tabindex", "0");
  expect(Array.from(list.children, (row) => row.querySelector("b")?.textContent)).toEqual(["B", "C", "D", "E", "F"]);
  expect(list.nextElementSibling).toBe(deltas()[5]);
  expect(deltas()[5]).toHaveTextContent("现金 97.90% → 98.00%");
  fireEvent.keyDown(slider, { key: "Home" });
  fireEvent.click(screen.getByRole("button", { name: "聚焦持仓" }));
  expect(screen.getByRole("region")).toBe(list);
  expect(list).toHaveTextContent("区间首日");
  expect(deltas()[5]).toHaveTextContent("现金 100.00%");
});

it("handles paging and boundary keys inside the list without intercepting Tab or modified keys", () => {
  const { slider } = chart(["0", "2.1", "1.95"], undefined, ["D", "E", "F"]);
  const list = screen.getByRole("region", { name: "标的仓位读数" });
  Object.defineProperties(list, { clientHeight: { value: 200 }, scrollHeight: { value: 600 } });
  const press = (key: string) => fireEvent.keyDown(list, { key });
  expect(press("Home")).toBe(false);
  expect(list.scrollTop).toBe(0);
  expect(press("PageDown")).toBe(false);
  expect(list.scrollTop).toBe(200);
  expect(press("End")).toBe(false);
  expect(press("End")).toBe(false);
  expect(list.scrollTop).toBe(400);
  expect(press("PageUp")).toBe(false);
  expect(list.scrollTop).toBe(200);
  expect(press("Tab")).toBe(true);
  for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey"]) {
    expect(fireEvent.keyDown(list, { key: "Home", [modifier]: true })).toBe(true);
  }
  expect(list.scrollTop).toBe(200);
  expect(slider).toHaveAttribute("aria-valuenow", "3");
});

it("keeps a pinned date through stationary mouse events and resumes hover on movement", () => {
  const { slider } = chart(["0", "2.1", "2"]);
  vi.spyOn(slider, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 660, 300));
  const move = (clientX: number, movementX: number) =>
    fireEvent.pointerMove(slider, { pointerType: "mouse", clientX, movementX, movementY: 0 });
  move(350, 0);
  expect(slider).toHaveAttribute("aria-valuenow", "2");
  fireEvent.keyDown(slider, { key: "End" });
  move(350, 0);
  expect(slider).toHaveAttribute("aria-valuenow", "3");
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(slider).toHaveAttribute("aria-valuenow", "2");
  move(70, -280);
  expect(slider).toHaveAttribute("aria-valuenow", "1");
  fireEvent.pointerLeave(slider);
  expect(slider).toHaveAttribute("aria-valuenow", "2");
});

it("magnifies the selected interval on one shared scale, keeping cash when focused", () => {
  const { slider, deltas } = chart(["0", "2.1", "2"]);
  const [b, c, cash] = deltas();
  const rise = (row: HTMLElement) => {
    const line = row.querySelector("line")!;
    return Number(line.getAttribute("y1")) - Number(line.getAttribute("y2"));
  };
  expect(b).toHaveTextContent("B 2.10% → 2.00%");
  expect(b).toHaveTextContent("-0.10 个百分点");
  expect(cash).toHaveTextContent("现金 97.90% → 98.00%");
  expect(rise(b)).toBe(-32);
  expect(rise(cash)).toBe(-rise(b));
  expect(rise(c)).toBe(rise(cash) / 2);
  fireEvent.click(screen.getByRole("button", { name: "聚焦持仓" }));
  expect(slider).toHaveAttribute(
    "aria-valuetext",
    expect.stringContaining("现金 97.90% → 98.00%，变化 +0.10 个百分点"),
  );
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(deltas()[0]).toHaveTextContent("+2.10 个百分点");
  expect(deltas()[1]).toHaveTextContent("持平");
  fireEvent.keyDown(slider, { key: "Home" });
  expect(deltas()[0]).toHaveTextContent("B 0.00%");
  expect(deltas()[0].querySelector("line")).toBeNull();
});

it("shows distinct endpoints when two-decimal rounding hides a weight change", () => {
  const { deltas } = chart(["0", "2.001", "2"]);
  expect(deltas()[0].querySelector(".sr-position-pair")).toHaveTextContent("2.001000% → 2.000000%");
  expect(deltas()[0]).toHaveTextContent("-0.001000 个百分点");
});

it.each([
  ["2.0000001", "2.0000002", "2.0000001% → 2.0000002%"],
  ["2.0049", "2.0051", "2.004900% → 2.005100%"],
])("preserves endpoint precision between %s and %s", (a, b, pair) => {
  const { deltas, slider } = chart(["0", a, b]);
  expect(deltas()[0].querySelector(".sr-position-pair")).toHaveTextContent(pair);
  expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining(pair));
});

it("distinguishes missing values from zero and tiny movements from flat positions", () => {
  const { slider, deltas } = chart([null, "0", "0.00000001"]);
  expect(deltas()[0]).toHaveAttribute("data-direction", "up");
  expect(deltas()[0]).toHaveTextContent("<0.000001 个百分点");
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(deltas()[0]).toHaveTextContent("B — → 0.00%");
  expect(deltas()[0]).toHaveAttribute("data-direction", "unknown");
  expect(deltas()[0].querySelector("line")).toBeNull();
});

it("separates the same-day target gap from the daily change without inventing missing values", () => {
  const { slider, deltas } = chart(["0", "2.1", "2"], [null, "0", "1.99999999"]);
  const gap = () => deltas()[0].querySelector(".sr-position-gap");
  expect(gap()).toHaveTextContent("高于 <0.000001 个百分点");
  expect(deltas()[0]).toHaveTextContent("-0.10 个百分点");
  expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("目标 2.00%"));
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(gap()).toHaveTextContent("+2.10 个百分点");
  fireEvent.keyDown(slider, { key: "Home" });
  expect(gap()).toHaveTextContent("—");
});

it("keeps a known target on a valuation gap and distinguishes matching zero weights", () => {
  const { slider, deltas } = chart(["0", "0", null], [null, "0", "10"]);
  expect(deltas()[0].querySelector(".sr-position-target")).toHaveTextContent("10.00%");
  expect(deltas()[0].querySelector(".sr-position-gap")).toHaveTextContent("—");
  expect(deltas()[0].querySelector("line")).toBeNull();
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(deltas()[0].querySelector(".sr-position-gap")).toHaveTextContent("一致");
  expect(deltas()[0]).toHaveTextContent("持平");
});

it("keeps sub-millionth comparison moves in scale and exposes exact net values", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const raw = "0.999999999999999999996";
  const { container } = render(
    <ReportChart
      lines={[{ name: "极值", group: 1, values: ["1", "1.0000000000001", raw] }]}
      dates={["2024-06-14", "2024-06-17", "2024-06-18"]}
      active={1}
      select={vi.fn()}
      unit=""
    />,
  );
  const ticks = Array.from(container.querySelectorAll(".sr-chart g text"), (el) => el.textContent);
  expect(new Set(ticks.slice(0, 6)).size).toBe(6);
  expect(container.querySelector(".sr-values")).toHaveTextContent(raw);
  expect(screen.getByText(/净值波动不足/)).toBeVisible();
});

it("keeps the pair in experiment order as the highlight and inspected day change", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const draw = (active: number, unit = "%") => (
    <ReportChart
      comparisonMetric={unit ? "回撤" : "净值"}
      lines={[
        { name: "甲", group: 1, values: [null, "0", "1", "-0.1"] },
        { name: "乙", group: 31, values: ["0", "0.0", "1.00000001", "-0.4976123456789012345678"] },
      ]}
      dates={["2024-06-13", "2024-06-14", "2024-06-17", "2024-06-18"]}
      active={active}
      select={vi.fn()}
      unit={unit}
    />
  );
  const { container, rerender } = render(draw(1));
  const row = container.querySelector(".sr-comparison-deltas")!;
  const svg = screen.getByRole("button", { name: /左右键查看日期/ });
  expect(svg).toHaveAttribute("aria-describedby", row.id);
  const exact = "+0.3976123456789012345678 个百分点";
  expect(row).toHaveTextContent("共同末日 2024-06-18 · 回撤 差值（2 减 32） ≈+0.397612 个百分点");
  expect(row.querySelector("[title]")).toHaveAttribute("title", exact);
  expect(row.querySelector(".sr-only")).toHaveTextContent(exact);
  rerender(draw(31));
  expect(row.querySelector("[title]")).toHaveAttribute("title", exact);
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  rerender(draw(1, ""));
  expect(row).toHaveTextContent("查阅日 2024-06-17 · 净值 差值（2 减 32） -0.00000001");
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  expect(row).toHaveTextContent("06-14 · 净值 差值（2 减 32） 相同");
  fireEvent.keyDown(svg, { key: "Home" });
  expect(row).toHaveTextContent("06-13 · 净值 差值（2 减 32） —");
  expect(screen.getByRole("button", { name: "2 · 甲" })).toHaveAccessibleDescription("被比较组 —");
  expect(screen.getByRole("button", { name: "32 · 乙" })).toHaveAccessibleDescription(/^参照组 0\.0+$/);
});

it("labels each operand once beside its own reading as subtraction reverses", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const lines = ["甲", "乙", "丙", "丁"].map((name, group) => ({
    group, name, values: ["0", String(-group)],
  }));
  const draw = (...groups: number[]) => (
    <ReportChart
      comparisonMetric="回撤"
      lines={lines}
      readingPair={groups.map(group => ({ ...lines[group], valueAt: (i) => lines[group].values[i] }))}
      dates={["2024-06-17", "2024-06-18"]}
      active={0}
      select={vi.fn()}
      unit="%"
    />
  );
  const { container, rerender } = render(draw(3, 1));
  const reading = container.querySelector(".sr-reading-pair")!;
  const operands = () => ["left", "right"].map(side =>
    container.querySelector(`.sr-pair-operands [data-side="${side}"] b`)?.textContent,
  );
  expect(reading).toHaveTextContent("回撤 差值（4 减 2） -2.00 个百分点");
  expect(reading.querySelectorAll(".sr-pair-operands .sr-pair-value")).toHaveLength(2);
  expect(Array.from(container.querySelectorAll(".sr-series-reading .sr-nav-value"), node => node.textContent))
    .toEqual(["0.00%", "-1.00%", "-2.00%", "-3.00%"]);
  const role = (group: number) => container.querySelector(`[data-group="${group}"] .sr-reading-role`);
  expect(role(4)).toHaveTextContent("被比较组");
  expect(role(2)).toHaveTextContent("参照组");
  expect(operands()).toEqual(["-3.00%", "-1.00%"]);
  rerender(draw(1, 3));
  expect(role(4)).toHaveTextContent("参照组");
  expect(role(2)).toHaveTextContent("被比较组");
  expect(reading).toHaveTextContent("差值（2 减 4） +2.00 个百分点");
  expect(operands()).toEqual(["-1.00%", "-3.00%"]);
  expect(screen.getByRole("button", { name: "1 · 甲" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "Home" });
  expect(reading).toHaveTextContent("查阅日 2024-06-17 · 回撤 差值（2 减 4） 相同");
  expect(operands()).toEqual(["0.00%", "0.00%"]);
});

it("subtracts the highlighted group on the inspected day without shifting the chart", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const draw = (active: number) => (
    <ReportChart
      comparisonMetric="仓位"
      lines={[
        { name: "甲", group: 0, values: ["0", "-0.099904"] },
        { name: "乙", group: 1, values: ["0.00", "-0.0999000058"] },
        { name: "丙", group: 31, values: ["0", "-0.099902"] },
      ]}
      dates={["2024-06-17", "2024-06-18"]}
      active={active}
      select={vi.fn()}
      unit="%"
    />
  );
  const { container, rerender } = render(draw(0));
  const row = container.querySelector(".sr-comparison-deltas")!;
  const svg = screen.getByRole("button", { name: /左右键查看日期/ });
  expect(row).toHaveTextContent("共同末日 2024-06-18 · 仓位 各组减去组合 1（个百分点）");
  expect(row.querySelector('[data-group="1"]')).toHaveTextContent("参照组");
  expect(svg).toHaveAttribute("aria-describedby", row.id);
  expect(row.querySelector('[data-group="2"]')).toHaveTextContent("≈+0.000004");
  expect(row.querySelector('[data-group="2"] [title]')).toHaveAttribute("title", "+0.0000039942");
  expect(row.querySelector('[data-group="2"] .sr-only')).toHaveTextContent("+0.0000039942");
  expect(row.querySelector('[data-group="32"]')).toHaveTextContent("+0.000002");
  const second = row.querySelector('[data-group="2"]')!;
  expect(second.parentElement?.querySelector("button")).toHaveTextContent("2 · 乙");
  expect(second.parentElement?.querySelector(".sr-nav-value")).toHaveTextContent("-0.099900%");
  expect(second.querySelector("i")).toHaveStyle({ left: "50%", width: "50%" });
  const bar = row.querySelector<HTMLElement>('[data-group="32"] i')!;
  expect(parseFloat(bar.style.width)).toBeCloseTo(50 * 2 / 3.9942);
  svg.focus();
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  expect(row).toHaveTextContent("06-17 · 仓位 各组减去组合 1（个百分点）");
  for (const group of [2, 32]) {
    const difference = row.querySelector(`[data-group="${group}"]`)!;
    expect(difference).toHaveTextContent("相同");
    expect(difference.querySelector("i")).toHaveStyle({ width: "0%" });
  }
  rerender(draw(1));
  expect(row).toHaveTextContent("查阅日 2024-06-17 · 仓位 各组减去组合 2");
  expect(row.querySelector('[data-group="2"]')).toHaveTextContent("参照组");
  expect(svg).toHaveFocus();
  fireEvent.keyDown(svg, { key: "End" });
  expect(row.querySelector('[data-group="1"]')).toHaveTextContent("≈-0.000004");
  expect(row.querySelector('[data-group="1"] i')).toHaveStyle({ left: "0%", width: "50%" });
});

it("expands only ambiguous comparison values on the inspected date in both readouts", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const a = "0.9999999999959999999998";
  const b = "0.999999999999999999996";
  const { container } = render(
    <ReportChart
      lines={[
        { name: "甲", group: 0, values: ["1", "1e-25", a] },
        { name: "乙", group: 1, values: ["1.00", "-1e-25", b] },
        { name: "丙", group: 2, values: ["1", "0", a] },
        { name: "丁", group: 3, values: ["1", null, "1.123456789"] },
      ]}
      dates={["2024-06-14", "2024-06-17", "2024-06-18"]}
      active={0}
      select={vi.fn()}
      unit=""
    />,
  );
  function check(expected: string[]) {
    const rows = container.querySelectorAll(".sr-values > span .sr-nav-value");
    expected.forEach((value, i) => expect(rows[i].textContent).toBe(value));
    expect(Array.from(container.querySelectorAll("dialog strong"), (el) => el.textContent)).toEqual(expected);
  }
  const svg = screen.getByRole("button", { name: /左右键查看日期/ });
  const row = container.querySelector(".sr-comparison-deltas")!;
  expect(row).not.toHaveTextContent("百分点");
  expect(row.querySelector('[data-group="2"] [title]')).toHaveAttribute("title", "+0.0000000000039999999962");
  expect(row.querySelector('[data-group="2"]')).toHaveTextContent("≈+4e-12");
  check([a, b, a, "1.12"]);
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  expect(row.querySelector('[data-group="2"]')).toHaveTextContent("-2e-25");
  expect(row.querySelector('[data-group="4"]')).toHaveTextContent("—");
  expect(row.querySelector('[data-group="4"] i')).toBeNull();
  check(["1e-25", "-1e-25", "0", "—"]);
  fireEvent.keyDown(svg, { key: "Home" });
  check(["1.00", "1.00", "1.00", "1.00"]);
});

it("reveals a reflowed event inside its list before checking the viewport on return", () => {
  const scroll = vi.fn();
  vi.stubGlobal("scrollBy", scroll);
  const { getByRole } = render(<div className="sr-events"><button>成交</button></div>);
  const button = getByRole("button");
  const list = button.parentElement!;
  list.scrollTop = 196;
  let top = window.innerHeight - 244;
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 244));
  vi.spyOn(button, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, top + 396 - list.scrollTop, 300, 58),
  );

  revealReportFocus(button);
  expect(list.scrollTop).toBe(210);
  expect(scroll).not.toHaveBeenCalled();
  top += 12;
  revealReportFocus(button);
  expect(list.scrollTop).toBe(210);
  expect(scroll).toHaveBeenCalledWith({ top: 20, behavior: "instant" });
});

it("keeps the full accessible identity and only scrolls a clipped comparison legend", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const scroll = vi.fn();
  vi.stubGlobal("scrollBy", scroll);
  const name = "超长策略名称同前缀测试末三字 v123";
  const { container } = render(
    <ReportChart
      lines={[{ name, group: 31, values: ["1"] }]}
      dates={["2024-06-14"]}
      active={31}
      select={vi.fn()}
      unit=""
    />,
  );
  const button = screen.getByRole("button", { name: "32 · " + name });
  const rect = vi.spyOn(button, "getBoundingClientRect");
  rect.mockReturnValue(new DOMRect(0, 4, 200, 36));
  fireEvent.focus(button);
  expect(scroll).not.toHaveBeenCalled();
  rect.mockReturnValue(new DOMRect(0, 0, 200, 36));
  fireEvent.focus(button);
  expect(scroll).toHaveBeenCalledWith({ top: -8, behavior: "instant" });
  rect.mockReturnValue(new DOMRect(0, window.innerHeight - 20, 200, 36));
  fireEvent.focus(button);
  expect(scroll).toHaveBeenLastCalledWith({ top: 24, behavior: "instant" });
  expect(button).toHaveTextContent("32 · 超长策略名称…末三字 v123");
  expect(container.querySelector(".sr-values")).toHaveTextContent("32 · 超长策略名称…末三字 v123");
});

it("keeps each visible comparison stroke and legend together as groups leave and enter", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const draw = (...groups: number[]) => (
    <ReportChart
      lines={groups.map((group) => ({ group, name: "同名", values: ["1", "2"] }))}
      dates={["2024-06-14", "2024-06-17"]}
      active={groups[0]}
      select={vi.fn()}
      unit=""
    />
  );
  const { container, rerender } = render(draw(0, 1));
  function styles() {
    const read = (selector: string) =>
      Array.from(container.querySelectorAll(selector), (path) => [
        path.getAttribute("stroke"),
        path.getAttribute("stroke-dasharray"),
      ]);
    const strokes = read(".sr-chart g[data-active] > path:first-child");
    expect(read(".sr-lines button path")).toEqual(strokes);
    return strokes;
  }
  const pair = styles();
  expect(pair[1]).toEqual(["#ba9aff", "9 5"]);
  rerender(draw(1));
  expect(styles()).toEqual([pair[1]]);
  rerender(draw(0, 1));
  expect(styles()).toEqual(pair);
  rerender(draw(0, 4, 8, 12));
  const four = styles();
  expect(new Set(four.map(([color]) => color)).size).toBe(4);
  rerender(draw(4, 8, 12, 16));
  expect(styles()).toEqual([...four.slice(1), four[0]]);
});

it("preserves close percentages and nonzero signs in both comparison readings", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const select = vi.fn();
  const { container } = render(
    <ReportChart
      lines={[
        { name: "甲", group: 0, values: ["0", "50", "50.001"] },
        { name: "乙", group: 1, values: ["0", "0.001", "50.002"] },
        { name: "丙", group: 2, values: ["0", "-0.001", "-0.002"] },
        { name: "丁", group: 3, values: ["0", null, "-0.003"] },
      ]}
      dates={["2024-06-14", "2024-06-17", "2024-06-18"]}
      active={0}
      select={select}
      unit="%"
    />,
  );
  function check(expected: string[]) {
    const rows = container.querySelectorAll(".sr-values > span .sr-nav-value");
    expected.forEach((value, i) => expect(rows[i]).toHaveTextContent(value));
    expect(Array.from(container.querySelectorAll("dialog strong"), (el) => el.textContent)).toEqual(expected);
  }
  const svg = screen.getByRole("button", { name: /左右键查看日期/ });
  check(["50.001%", "50.002%", "-0.002%", "-0.003%"]);
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  check(["50.0%", "0.001%", "-0.001%", "—"]);
  fireEvent.keyDown(svg, { key: "Home" });
  check(["0.0%", "0.0%", "0.0%", "0.0%"]);
  expect(select).not.toHaveBeenCalled();
});

it("uses distinguishable compact percentages in the legend and picker across dates", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const near = "0." + "1".repeat(42);
  const drawdowns = [
    "-0.0999040940677768156125482659156862595046",
    "-0.0999000999000999000999000999000999000999",
    "-0.09990209644499438772500143721653498180051",
  ];
  const weights = ["2.000080043203328997226469003289511646256", "2", "2.0000400108004160623233267781521969347"];
  const { container } = render(
    <ReportChart
      lines={[
        { name: "甲", group: 4, values: [weights[0], near + "1", "9.99999e-7", drawdowns[0]] },
        { name: "乙", group: 1, values: [weights[1], near + "2", "0.000001", drawdowns[1]] },
        { name: "丙", group: 2, values: [weights[2], near + "10", null, drawdowns[2]] },
      ]}
      dates={["2024-06-13", "2024-06-14", "2024-06-17", "2024-06-18"]}
      active={4}
      select={vi.fn()}
      unit="%"
    />,
  );
  function check(expected: string[]) {
    const rows = container.querySelectorAll(".sr-values > span .sr-nav-value");
    expect(Array.from(rows, (el) => el.textContent?.split(" ").at(-1))).toEqual(expected);
    expect(Array.from(container.querySelectorAll("dialog strong"), (el) => el.textContent)).toEqual(expected);
  }
  const svg = screen.getByRole("button", { name: /左右键查看日期/ });
  check(["-0.099904%", "-0.099900%", "-0.099902%"]);
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  check(["9.99999e-7%", "0.000001%", "—"]);
  fireEvent.keyDown(svg, { key: "ArrowLeft" });
  check([near + "1%", near + "2%", near + "1%"]);
  fireEvent.keyDown(svg, { key: "Home" });
  check(["2.0001%", "2.00000%", "2.00004%"]);
});

it("retains daily changes already visible at the percentage axis precision", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const { container } = render(
    <ReportChart
      lines={[
        { name: "甲", group: 0, values: ["50.005101", "50.005201"] },
        { name: "乙", group: 1, values: ["50.004901", "50.004801"] },
      ]}
      dates={["2024-06-17", "2024-06-18"]}
      active={0}
      select={vi.fn()}
      unit="%"
    />,
  );
  const labels = () => Array.from(container.querySelectorAll("dialog strong"), (el) => el.textContent);
  expect(labels()).toEqual(["50.005201%", "50.004801%"]);
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "Home" });
  expect(labels()).toEqual(["50.005101%", "50.004901%"]);
});

it("shows the scale of close drawdown differences even across a rounding boundary", () => {
  const groups = ["-0.4975124378", "-0.4974975100", "-0.4974825799", "-0.4974676401"].map((drawdownPct, index) => ({
    index, name: "组合", days: [{}, {}], rebased: ["1", "1"],
    result: { returnPct: "0", maxDrawdownPct: drawdownPct, days: [{ drawdownPct: "0" }, { drawdownPct }] },
  })) as ReportGroup[];
  const lines = groups.map((g) => ({
    name: g.name, group: g.index, values: ["0", g.result.maxDrawdownPct],
  }));
  const { endingLabels, drawdowns } = comparisonReadings(groups, lines, "回撤", "");
  expect([...endingLabels.values()]).toEqual(["-0.497512%", "-0.497498%", "-0.497483%", "-0.497468%"]);
  expect(drawdowns).toEqual(endingLabels);
});

it("shares drawdown precision across tabs without conflating a recovery or counting a single day", () => {
  const groups = ["-0.1", "-0.4976123456789"].map((drawdownPct, index) => ({
    index,
    name: "组合",
    days: [{}, {}],
    rebased: ["1", "1"],
    result: {
      returnPct: "0",
      maxDrawdownPct: drawdownPct,
      days: [{ drawdownPct: "0" }, { drawdownPct }],
    },
  })) as ReportGroup[];
  const readings = (mode: string) => comparisonReadings(groups, groups.map((g) => ({
    name: g.name, group: g.index, values: g.days.map((_, j) => comparisonValue(g, j, mode, "")),
  })), mode, "");
  const { endingLabels, drawdowns } = readings("回撤");
  expect([...drawdowns.values()]).toEqual(["-0.100%", "-0.498%"]);
  expect(endingLabels).toEqual(drawdowns);
  expect(readings("净值").drawdowns).toEqual(drawdowns);
  groups[0].result.maxDrawdownPct = "-0.10001";
  groups[0].result.days[0].drawdownPct = "-0.10001";
  const recovery = readings("回撤");
  expect(recovery.endingLabels.get(0)).toBe("-0.100000%");
  expect(recovery.drawdowns.get(0)).toBe("-0.100010%");
  for (const g of groups) {
    g.days.shift();
    g.result.days.shift();
    g.result.returnPct = null;
  }
  const single = readings("回撤");
  expect(single.drawdowns.size).toBe(0);
  expect(single.endingLabels.size).toBe(2);
});

it("matches chart and summary endpoints, resolving close readings beyond the visible four", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const dates = ["2024-06-17", "2024-06-18"];
  const groups = ["-0.498471", "-0.1", "0", "-0.2", "-0.10001"].map((drawdownPct, index) => ({
    index,
    name: "组合",
    days: dates.map((date) => ({ date })),
    rebased: ["1", index ? "1.00002" : "1.00001"],
    result: {
      returnPct: null,
      days: [
        { drawdownPct: "0", weights: [] },
        { drawdownPct, weights: index === 3 ? [] : [{ instrumentId: "B", actualPct: index ? "0" : "0.003" }] },
      ],
    },
  })) as ReportGroup[];
  const view = (mode: string) => {
    const lines = groups.slice(0, 4).map((group) => ({
      name: group.name,
      group: group.index,
      values: dates.map((_, i) => comparisonValue(group, i, mode, "B")),
    }));
    const { endingLabels } = comparisonReadings(groups, lines, mode, "B");
    const props = { endingLabels, active: 0, select: vi.fn() };
    return (
      <>
        <ReportChart {...props} lines={lines} dates={dates} unit={mode === "净值" ? "" : "%"} />
        <ComparisonSummary {...props} groups={groups} featured={[0, 1, 2, 3]} mode={mode} filter="B" />
      </>
    );
  };
  const { container, rerender } = render(view("回撤"));
  const labels = (selector: string) => Array.from(container.querySelectorAll(selector), (el) => el.textContent);
  function check(expected: string[]) {
    expect(labels(".sr-ending-value")).toEqual(expected);
    expect(labels("dialog strong")).toEqual(expected.slice(0, 4));
    expect(labels(".sr-values > span .sr-nav-value").map((text) => text?.split(" ").at(-1))).toEqual(expected.slice(0, 4));
  }
  check(["-0.498471%", "-0.100000%", "0.000000%", "-0.200000%", "-0.100010%"]);
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "Home" });
  expect(labels("dialog strong")).toEqual(Array(4).fill("0.000%"));
  expect(labels(".sr-ending-value")[0]).toBe("-0.498471%");
  fireEvent.keyDown(screen.getByRole("button", { name: /左右键查看日期/ }), { key: "End" });
  rerender(view("净值"));
  check(["1.0000100", ...Array(4).fill("1.0000200")]);
  groups[0].rebased = ["1", "1e-25"];
  groups[1].rebased = ["1", "0"];
  rerender(view("净值"));
  check(["1e-25", "0.0000", "1.0000", "1.0000", "1.0000"]);
  rerender(view("仓位"));
  check(["0.00300%", "0.00000%", "0.00000%", "—", "0.00000%"]);
});
