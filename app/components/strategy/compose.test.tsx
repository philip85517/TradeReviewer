import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Catalog, ManagedPackage, Method } from "../../lib/contracts/strategy-catalog";
import { Composer } from "./compose";

const pkg = (kind: ManagedPackage["kind"], id: string, name: string, archived = false): ManagedPackage => ({
  kind,
  id,
  version: "1.0",
  name,
  description: `${name}说明`,
  source: "内置样本",
  publishedAt: "2026-12-26",
  firstDevelopedAt: "2026-12-26",
  importedAt: null,
  input: "日线 close",
  output: "规则意图",
  market: "CN-SH",
  warmup: "一根日线",
  semantics: "收盘后判断",
  compatibility: "sample-v1",
  parameter: "阈值",
  unit: "%",
  min: 0,
  max: 100,
  presets: { 默认: 10, 严格: 20 },
  pinned: false,
  archived,
  order: 0,
  tags: [],
  note: "",
  versions: [
    {
      kind,
      id,
      version: "1.0",
      name,
      description: `${name}说明`,
      source: "内置样本",
      publishedAt: "2026-12-26",
      firstDevelopedAt: "2026-12-26",
      importedAt: null,
      input: "日线 close",
      output: "规则意图",
      market: "CN-SH",
      warmup: "一根日线",
      semantics: "收盘后判断",
      compatibility: "sample-v1",
      parameter: "阈值",
      unit: "%",
      min: 0,
      max: 100,
      presets: { 默认: 10, 严格: 20 },
    },
  ],
  references: { latest: 0, current: 0, historical: 0, experiments: 0 },
});

const catalog: Catalog = {
  revision: 3,
  packages: [
    pkg("screen", "screen", "筛选包"),
    pkg("entry", "entry", "入场包"),
    pkg("exit", "exit", "退出包"),
  ],
  methods: [],
};

describe("Composer", () => {
  afterEach(cleanup);

  it("reaches save from the description without submitting on navigation or IME confirmation", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(
      <Composer inlineCreate catalog={catalog} copy={false} save={save} cancel={vi.fn()} reload={vi.fn()} />,
    );
    const submit = screen.getByRole("button", { name: "保存策略" });
    expect(submit).toBeDisabled();
    expect(screen.getByRole("heading", { level: 1, name: "组装完整策略" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText("策略名称")).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText("策略名称")).toHaveFocus();
    await user.keyboard("策略一");
    const description = screen.getByLabelText("策略说明");
    await user.type(description, "第一行{Enter}第二行");
    fireEvent.keyDown(description, { key: "Enter", ctrlKey: true, isComposing: true });
    expect(description).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "跳至策略保存" })).toHaveFocus();
    await user.tab();
    expect(submit).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "跳至策略保存" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(submit).toHaveFocus();
    await user.click(description);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(submit).toHaveFocus();
    await user.click(description);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(submit).toHaveFocus();
    expect(fireEvent.keyDown(submit, { key: "Enter", repeat: true })).toBe(false);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(save).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(save).toHaveBeenCalledOnce();
  });

  it("blocks saving until all three slots are selected", () => {
    const save = vi.fn(async () => {});
    render(
      <Composer
        catalog={{ ...catalog, packages: [] }}
        copy={false}
        save={save}
        cancel={vi.fn()}
        reload={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole("button", { name: "保存策略" })).toBeDisabled();
    expect(screen.getByText(/需要完成三类包/)).toBeInTheDocument();
  });

  it("opens read-only package details without changing the draft", () => {
    render(
      <Composer
        catalog={catalog}
        copy={false}
        save={vi.fn(async () => {})}
        cancel={vi.fn()}
        reload={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /查看详情/ })[0]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("输入与输出")).toBeInTheDocument();
    expect(screen.getByRole("dialog").querySelectorAll("input,select,textarea")).toHaveLength(0);
  });

  it("uses one request key for a retry and ignores double save", async () => {
    let release: (() => void) | undefined;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(
      <Composer catalog={catalog} copy={false} save={save} cancel={vi.fn()} reload={vi.fn(async () => {})} />,
    );
    fireEvent.change(screen.getByLabelText("策略名称"), { target: { value: "我的策略" } });
    fireEvent.change(screen.getByLabelText("策略说明"), { target: { value: "说明" } });
    fireEvent.click(screen.getByRole("button", { name: "保存策略" }));
    fireEvent.click(screen.getByRole("button", { name: /保存/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const calls = save.mock.calls as unknown as Array<[{ key?: string }]>;
    expect(calls[0]?.[0]?.key).toBeTruthy();
    release?.();
  });

  it("retries from the alert with the same key, without writing on catalog refresh", async () => {
    const save = vi
      .fn<(command: { key: string }) => Promise<void>>()
      .mockResolvedValue(undefined)
      .mockRejectedValueOnce(Object.assign(new Error("暂时不可用"), { status: 503 }));
    const reload = vi.fn(async () => {});
    render(<Composer catalog={catalog} copy={false} save={save} cancel={vi.fn()} reload={reload} />);
    fireEvent.change(screen.getByLabelText("策略名称"), { target: { value: "保留输入" } });
    fireEvent.click(screen.getByRole("button", { name: "保存策略" }));
    const retry = await screen.findByRole("button", { name: "重试保存" });
    fireEvent.click(screen.getByRole("button", { name: "重新读取并保留输入" }));
    await screen.findByText(/已重新读取目录/);
    expect(reload).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
    expect(screen.getByDisplayValue("保留输入")).toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].key).toBe(save.mock.calls[0][0].key);
  });

  it("keeps the draft when save reports a conflict and offers copy", async () => {
    const save = vi.fn(async () => {
      throw Object.assign(new Error("版本冲突，请重新读取后核对修改"), { status: 409 });
    });
    render(
      <Composer
        catalog={catalog}
        copy={false}
        method={
          {
            id: "m",
            version: 1,
            name: "旧策略",
            description: "旧说明",
            publishedAt: "2026-12-26",
            source: "内置样本",
            quantity: 100,
            rebalance: "daily",
            experiments: null,
            slots: {
              screen: { id: "screen", version: "1.0", preset: "默认", value: 10 },
              entry: { id: "entry", version: "1.0", preset: "默认", value: 10 },
              exit: { id: "exit", version: "1.0", preset: "默认", value: 10 },
            },
            packages: {
              screen: catalog.packages[0]!,
              entry: catalog.packages[1]!,
              exit: catalog.packages[2]!,
            },
          } satisfies Method
        }
        save={save}
        cancel={vi.fn()}
        reload={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "保存策略" }));
    await screen.findByText(/已重新读取目录/);
    expect(screen.getByRole("alert")).toHaveTextContent("版本冲突");
    expect(screen.getByRole("alert")).toHaveTextContent("源策略「旧策略」v1 · 当前目录版本 3");
    expect(screen.queryByRole("button", { name: "重试保存" })).toBeNull();
    expect(screen.getByRole("alert")).not.toHaveTextContent("请重新读取");
    expect(screen.getByDisplayValue("旧策略")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "另存当前草稿" }));
    expect(screen.getByText(/另存模式/)).toBeInTheDocument();
  });
});
