import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { StrategyDefinition, StrategyRun } from "../../lib/contracts/strategy";
import type { StrategyDemoPreview } from "../../lib/strategy/strategy-demo-preview";
import { RunPanel } from "./run-panel";

vi.mock("./run-chart", () => ({ RunChart: () => <div data-testid="run-chart" /> }));

const definition: StrategyDefinition = {
  id: "s-1", name: "日涨幅轮动", market: "CN", currency: "CNY", kind: "daily-relative-strength-demo",
  description: "演示", rules: { entry: [{ id: "entry", label: "领先", enabled: true }], risk: [{ id: "risk", label: "100股", enabled: true }], exit: [{ id: "exit", label: "非正空仓", enabled: true }] },
  input: { kind: "isolated-demo", provider: "fixture", version: "v1", calendar: "CN", universe: ["CN:DEMO-A", "CN:DEMO-B"], currency: "CNY", explicitFixture: true },
  version: 1, versionId: "v1", archived: false, createdAt: "2024-01-01", updatedAt: "2024-01-01",
};

const run: StrategyRun = {
  id: "r-1", strategyId: "s-1", strategyVersionId: "v1", status: "running", source: definition.input,
  execution: { timing: "next-open", quantity: 100, fees: "0", slippage: "0", initialCapital: "100000", currency: "CNY" },
  startDate: "2024-06-14", viewDate: "2024-06-14", latestDate: "2024-06-14", revision: 0,
  bars: [], checkpoints: [{ date: "2024-06-14", cash: "100000.00", marketValue: "0.00", netAsset: "100000.00", cumulativeReturn: "0", maxDrawdown: "0", holdings: [] }],
  checkpoint: { date: "2024-06-14", cash: "100000.00", marketValue: "0.00", netAsset: "100000.00", cumulativeReturn: "0", maxDrawdown: "0", holdings: [] },
  decisions: [], createdAt: "2024-01-01", updatedAt: "2024-01-01",
};

const preview: StrategyDemoPreview = {
  asOf: "2024-06-14", nextDate: "2024-06-17", initialCapital: "100000.00", cash: "100000.00", holdings: "无持仓",
  comparison: "截至 2024-06-14 收盘", orders: [{ side: "buy", instrumentId: "CN:DEMO-A", quantity: 100, timing: "2024-06-17 开盘" }],
};

afterEach(() => { cleanup(); sessionStorage.clear(); });

describe("RunPanel T0 and read-only controls", () => {
  it("shows the T0 plan without advancing", () => {
    const advance = vi.fn(async () => true);
    const view = vi.fn(async () => true);
    render(<RunPanel definition={definition} run={run} preview={preview} busy={false} suspended={false} advance={advance} view={view} />);

    expect(screen.getByText(/当前现金 100%/)).toBeInTheDocument();
    expect(screen.getByText(/计划在 2024-06-17 开盘 买入 CN:DEMO-A 100 股/)).toBeInTheDocument();
    expect(screen.getByText(/正在查看 2024-06-14/)).toBeInTheDocument();
    expect(advance).not.toHaveBeenCalled();
  });

  it("opens and closes metric explanation with the keyboard", () => {
    render(<RunPanel definition={definition} run={run} busy={false} suspended={false}
      preview={preview}
      advance={vi.fn(async () => true)} view={vi.fn(async () => true)} />);
    const info = screen.getByRole("button", { name: "净资产 (CNY)说明" });
    fireEvent.click(info);
    expect(screen.getByRole("dialog", { name: "净资产 (CNY)说明" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "净资产 (CNY)说明" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(info);
  });

  it("uses an em dash for empty, invalid, non-finite, and zero-denominator values", () => {
    const invalidRun: StrategyRun = {
      ...run,
      execution: { ...run.execution, initialCapital: "" },
      checkpoint: {
        ...run.checkpoint!,
        cash: "NaN",
        marketValue: "bad",
        netAsset: "0",
        cumulativeReturn: "0",
        maxDrawdown: "Infinity",
        holdings: [{
          date: "2024-06-14", instrumentId: "CN:DEMO-A", quantity: "100", averagePrice: "",
          marketPrice: "bad", marketValue: "NaN",
        }],
      },
    };
    render(<RunPanel definition={definition} run={invalidRun} preview={preview} busy={false} suspended={false}
      advance={vi.fn(async () => true)} view={vi.fn(async () => true)} />);

    expect(screen.getByText("0.00%")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
    expect(screen.queryByText("¥—")).not.toBeInTheDocument();
  });
});
