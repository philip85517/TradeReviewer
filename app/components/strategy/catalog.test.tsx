import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Catalog, ManagedPackage, Method } from "../../lib/contracts/strategy-catalog";
import { CatalogPanel } from "./catalog";

const pkg = (kind: ManagedPackage["kind"], id: string, name: string, version = "1.1"): ManagedPackage => ({
  kind,
  id,
  version,
  name,
  description: `${name} 说明`,
  source: "内置",
  publishedAt: "2024-06-01",
  firstDevelopedAt: "2024-01-01",
  importedAt: null,
  input: "日线",
  output: "规则意图",
  market: "A股",
  warmup: "60周",
  semantics: "确定性",
  compatibility: "v1",
  parameter: "阈值",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 20 },
  pinned: false,
  archived: false,
  order: 0,
  tags: ["示例"],
  note: "",
  versions: [
    {
      kind,
      id,
      version,
      name,
      description: `${name} 说明`,
      source: "内置",
      publishedAt: "2024-06-01",
      firstDevelopedAt: "2024-01-01",
      importedAt: null,
      input: "日线",
      output: "规则意图",
      market: "A股",
      warmup: "60周",
      semantics: "确定性",
      compatibility: "v1",
      parameter: "阈值",
      unit: "%",
      min: 0,
      max: 100,
      presets: { 默认: 20 },
    },
  ],
  references: { latest: 2, current: 1, historical: 1, experiments: 1 },
});

const method: Method = {
  id: "ema",
  version: 4,
  name: "EMA20 趋势质量",
  description: "完整策略·可加入实验",
  publishedAt: "2024-06-01",
  source: "内置",
  quantity: 100,
  rebalance: "daily",
  experiments: 2,
  slots: {
    screen: { id: "screen", version: "1.1", preset: "默认", value: 20 },
    entry: { id: "entry", version: "1.1", preset: "默认", value: 20 },
    exit: { id: "exit", version: "1.1", preset: "默认", value: 20 },
  },
  packages: {
    screen: pkg("screen", "screen", "趋势筛选"),
    entry: pkg("entry", "entry", "买入信号"),
    exit: pkg("exit", "exit", "止盈止损"),
  },
};
const catalog: Catalog = {
  revision: 7,
  packages: [
    pkg("screen", "screen", "趋势筛选"),
    pkg("entry", "entry", "买入信号"),
    pkg("exit", "exit", "止盈止损"),
  ],
  methods: [method],
};

describe("CatalogPanel", () => {
  afterEach(cleanup);
  it("renders searchable method and package directories", () => {
    render(
      <CatalogPanel
        catalog={catalog}
        manage={vi.fn(async () => {})}
        reload={vi.fn(async () => {})}
        edit={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "完整策略" })).toBeInTheDocument();
    expect(screen.getByText("EMA20 趋势质量")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "不会命中" } });
    expect(screen.getByText("没有符合条件的策略")).toBeInTheDocument();
  });

  it("keeps package filter edits local until applied and restores the active values on cancellation", () => {
    render(<CatalogPanel catalog={catalog} manage={vi.fn()} reload={vi.fn()} edit={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "标的筛选" }));
    const trigger = screen.getByRole("button", { name: "策略库筛选" });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("标签筛选"), { target: { value: "示例" } });
    fireEvent.change(screen.getByLabelText("来源筛选"), { target: { value: "内置" } });
    fireEvent.change(screen.getByLabelText("生命周期筛选"), { target: { value: "archived" } });
    expect(screen.getByText("趋势筛选")).toBeInTheDocument();
    fireEvent.click(screen.getByText("应用"));
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent("已归档");
    expect(screen.queryByText("趋势筛选")).toBeNull();
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("标签筛选"), { target: { value: "未提交" } });
    fireEvent.keyDown(screen.getByLabelText("标签筛选"), { key: "Escape" });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    expect(screen.getByLabelText("标签筛选")).toHaveValue("示例");
    expect(screen.getByLabelText("来源筛选")).toHaveValue("内置");
    expect(screen.getByLabelText("生命周期筛选")).toHaveValue("archived");
  });

  it("reads the historical package snapshot and returns one level at a time", async () => {
    const manage = vi.fn(), edit = vi.fn();
    const older = {
      ...method,
      version: 3,
      slots: { ...method.slots, screen: { ...method.slots.screen, version: "0.9", value: 17 } },
      packages: { ...method.packages, screen: pkg("screen", "screen", "原筛选", "0.9") },
    };
    render(
      <CatalogPanel catalog={{ ...catalog, methods: [method, older] }} manage={manage} reload={vi.fn()} edit={edit} />,
    );
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "EMA" } });
    fireEvent.click(screen.getByRole("button", { name: "查看EMA20 趋势质量" }));
    fireEvent.click(screen.getByRole("button", { name: "v3" }));
    const trigger = screen.getByRole("button", { name: "查看原筛选包详情" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "原筛选" });
    expect(dialog).toHaveTextContent("screen · v0.9");
    expect(dialog).toHaveTextContent("17%");
    fireEvent.keyDown(screen.getByRole("button", { name: "关闭包详情" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("button", { name: "v3" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.getByRole("searchbox")).toHaveValue("EMA");
    await waitFor(() => expect(screen.getByRole("button", { name: "查看EMA20 趋势质量" })).toHaveFocus());
    expect(manage).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it("opens details and manages a package without changing its execution version", async () => {
    const manage = vi.fn(async () => {});
    render(<CatalogPanel catalog={catalog} manage={manage} reload={vi.fn(async () => {})} edit={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "标的筛选" }));
    fireEvent.click(screen.getByRole("button", { name: /查看趋势筛选/ }));
    expect(screen.getByRole("heading", { name: "趋势筛选" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "置顶" }).at(-1)!);
    await waitFor(() =>
      expect(manage).toHaveBeenCalledWith({ type: "manage", id: "screen", changes: { pinned: true } }),
    );
  });
});
