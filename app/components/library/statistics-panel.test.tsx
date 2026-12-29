import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { StatisticsReport } from "../../lib/library-statistics";
import { StatisticsPanel } from "./statistics-panel";

function report(overrides: Partial<StatisticsReport> = {}): StatisticsReport {
  return {
    mode: "live", currency: "CNY", total: 5, open: 1, computed: 5, rated: 5, wins: 3,
    net: "747.14", fees: "22.86", averageWin: "351.88", averageLoss: "-154.25", drawdown: null, riskCount: 0,
    grain: "日", trend: [
      { date: "2026-10-03", value: "48", unknown: 0 },
      { date: "2026-10-05", value: "-4", unknown: 0 },
      { date: "2026-10-07", value: "905.64", unknown: 0 },
    ], selection: { metric: "rate", bucket: null, page: 1 }, counts: [1, 1, 0, 2, 1], members: [], pageCount: 1,
    ...overrides,
  };
}

describe("StatisticsPanel", () => {
  afterEach(() => cleanup());
  it("keeps sub-cent totals, points, and axis labels neutral without moving the trend", () => {
    render(<StatisticsPanel report={report({net: "-0.0037", trend: [{date: "2026-10-03", value: "-0.0037", unknown: 0}]})}
      onSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("¥0.00").className).not.toMatch(/positive|negative/);
    const point = screen.getByTitle("2026-10-03 · 0.00");
    expect(point.className).not.toMatch(/positive|negative/);
    expect(parseFloat(point.style.top)).toBeGreaterThan(50);
    expect(screen.getAllByTitle("0.00")).toHaveLength(1);
    expect(screen.queryByTitle("-0.00")).toBeNull();
    expect(screen.queryByText("-0.00")).toBeNull();
  });
  it.each([
    ["0.0047", ["0.00", "0.01"]],
    ["-0.0047", ["-0.01", "0.00"]],
    ["0", ["-0.15", "0.00", "0.15"]],
    ["100", ["-15.00", "0.00", "115.00"]],
  ] as const)("keeps only the real zero tick and distinct bounds for %s", (value, labels) => {
    render(<StatisticsPanel report={report({trend: [{date: "2026-10-03", value, unknown: 0}]})}
      onSelect={vi.fn()} onOpen={vi.fn()} />);
    const chart = screen.getByRole("img");
    const ticks = chart.querySelectorAll<HTMLElement>(":scope > span[title]");
    expect(Array.from(ticks, tick => tick.textContent)).toEqual(labels);
    const zeroLine = chart.querySelector("line")!;
    expect(parseFloat(screen.getByTitle("0.00").style.top)).toBeCloseTo(Number(zeroLine.getAttribute("y1")) / 1.5);
  });
  it("renders percentage-derived win rate and signed currency", () => {
    render(<StatisticsPanel report={report()} onSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("60.00%")).toBeInTheDocument();
    expect(screen.getByText("+¥747.14")).toBeInTheDocument();
    expect(screen.queryByText(/最差练习回撤/)).toBeNull();
    expect(screen.getByRole("button", { name: /盈利 0–5%/ })).toHaveAttribute("data-stat-bucket", "3");
  });

  it("explains known and pending trend values in the legend", () => {
    render(<StatisticsPanel report={report({trend: [
      {date: "2026-10-03", value: "48", unknown: 2},
      {date: "2026-10-05", value: null, unknown: 1},
    ]})} onSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", expect.stringContaining("1 个可计算点"));
    expect(screen.getByLabelText("趋势图例")).toHaveTextContent("已知净额");
    expect(screen.getByLabelText("趋势图例")).toHaveTextContent("待确认数量（净额未知）");
  });

  it("shows practice-level denominators and no fake bars when capital is missing", () => {
    render(<StatisticsPanel report={report({mode: "simulation", total: 6, rated: 0, counts: [0,0,0,0,0]})}
      onSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText(/可计算样本（未知 1）/)).toBeInTheDocument();
    expect(screen.getByText(/暂不可计算 · 可计算 0\/6 练习/)).toBeInTheDocument();
    expect(screen.getByText(/按练习日期/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /盈利 0–5%/ })).toBeNull();
  });

  it("clears the bucket and resets the page when switching units", () => {
    const onSelect = vi.fn();
    render(<StatisticsPanel report={report({ selection: { metric: "rate", bucket: 3, page: 4 }})} onSelect={onSelect} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "金额", pressed: false }));
    expect(onSelect).toHaveBeenCalledWith({ metric: "amount", bucket: null, page: 1 });
  });

  it("keeps mixed-currency totals explicit and opens a member from a selected bucket", () => {
    const onOpen = vi.fn();
    const member = { id: "m1", name: "贵州茅台", symbol: "600519", date: "2026-10-07", net: "909.64", currency: "CNY", rate: "6" };
    render(<StatisticsPanel report={report({ currency: null, net: null, selection: { metric: "amount", bucket: 3, page: 1 }, members: [member], counts: [0, 0, 0, 1, 0] })} onSelect={vi.fn()} onOpen={onOpen} />);
    expect(screen.getAllByText(/混币种/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /进入复盘/ }));
    expect(onOpen).toHaveBeenCalledWith(member, expect.any(HTMLButtonElement));
    expect(screen.getByRole("button", { name: /进入复盘/ })).toHaveAttribute("data-stat-member", "m1");
  });
});
