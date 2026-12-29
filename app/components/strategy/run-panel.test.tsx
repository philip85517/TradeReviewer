import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StrategyDefinition, StrategyRun } from "../../lib/contracts/strategy";
import { RunPanel } from "./run-panel";

vi.mock("./run-chart", () => ({ RunChart: () => <div data-testid="run-chart" /> }));

const definition: StrategyDefinition = {
  id: "strategy-1", name: "测试策略", market: "CN", currency: "CNY",
  kind: "daily-relative-strength-demo", description: "",
  rules: { entry: [], risk: [], exit: [] },
  input: { kind: "isolated-demo", provider: "test", version: "1", calendar: "CN", universe: ["CN:DEMO-A"], currency: "CNY", explicitFixture: true },
  version: 1, versionId: "version-1", archived: false,
  createdAt: "2024-06-14T00:00:00.000Z", updatedAt: "2024-06-14T00:00:00.000Z",
};

function run(id: string, date = "2024-06-14"): StrategyRun {
  const checkpoint = { date, cash: "100000.00", marketValue: "0.00", netAsset: "100000.00", cumulativeReturn: "0.00000000", maxDrawdown: "0.00000000", holdings: [] };
  return {
    id, strategyId: definition.id, strategyVersionId: definition.versionId, status: "running",
    source: definition.input as StrategyRun["source"],
    execution: { timing: "next-open", quantity: 100, fees: "0", slippage: "0", initialCapital: "100000.00", currency: "CNY" },
    startDate: date, viewDate: date, latestDate: date, revision: 0, bars: [], checkpoints: [checkpoint], checkpoint,
    decisions: [], createdAt: "2024-06-14T00:00:00.000Z", updatedAt: "2024-06-14T00:00:00.000Z",
  };
}

function panel(activeRun: StrategyRun) {
  return <RunPanel definition={definition} run={activeRun} busy={false} suspended={false}
    advance={vi.fn(async () => true)} view={vi.fn(async () => true)} />;
}

describe("strategy inspector tab session state", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); });

  it("keeps the selected tab across a run update and remount", async () => {
    const user = userEvent.setup();
    const view = render(panel(run("run-1")));
    await user.click(screen.getByRole("button", { name: "调仓记录" }));
    expect(screen.getByRole("heading", { name: "调仓记录" })).toBeInTheDocument();
    expect(screen.getByText("截至 2024-06-14，尚无调仓记录。")).toBeInTheDocument();
    view.rerender(panel(run("run-1", "2024-06-15")));
    expect(screen.getByRole("heading", { name: "调仓记录" })).toBeInTheDocument();
    view.unmount();
    render(panel(run("run-1")));
    expect(screen.getByRole("heading", { name: "调仓记录" })).toBeInTheDocument();
  });

  it("does not carry a tab selection into another run", async () => {
    const user = userEvent.setup();
    const view = render(panel(run("run-1")));
    await user.click(screen.getByRole("button", { name: "统计指标" }));
    expect(screen.getByRole("heading", { name: "统计指标" })).toBeInTheDocument();
    view.unmount();
    render(panel(run("run-2")));
    expect(screen.getByRole("heading", { name: "持仓概览" })).toBeInTheDocument();
    expect(sessionStorage.getItem("strategy:run:run-1:inspector-tab")).toBe("统计指标");
    expect(sessionStorage.getItem("strategy:run:run-2:inspector-tab")).toBeNull();
  });
});
