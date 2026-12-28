import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { builtInMethods, rulePackages } from "../../lib/strategy/catalog-packages";
import { allocation, newDraft, type Draft, type Preview } from "../../lib/contracts/strategy-experiments";
import { ExperimentSetup } from "./experiment-setup";
import { ExperimentPanel } from "./experiment-panel";

afterEach(cleanup);
const method = builtInMethods[0]!;
function show(
  seed: Partial<Draft>,
  preview?: Preview,
  addedMethod?: typeof method,
  methods = builtInMethods,
  confirm = vi.fn(),
  failSave?: () => void,
) {
  const preflight = vi.fn();
  const catalog = {
    revision: 1,
    methods,
    packages: rulePackages.map((pkg) => ({
      ...pkg,
      versions: [pkg],
      pinned: false,
      archived: false,
      order: 0,
      tags: [],
      note: "",
      references: { latest: 0, current: 0, historical: 0, experiments: 0 },
    })),
  };
  function Harness() {
    const [draft, change] = useState(() => ({ ...newDraft(), name: "月末验证", ...seed }));
    const [failed, setFailed] = useState(false);
    return (
      <ExperimentSetup
        draft={draft}
        addedMethod={addedMethod}
        preview={preview}
        catalog={catalog}
        change={(next) => {
          setFailed(false);
          change(next);
        }}
        busy={false}
        error={failed ? "未收到保存回执" : ""}
        retrySave={failed}
        save={() => {
          if (!failSave) return;
          failSave();
          setFailed(true);
        }}
        leave={vi.fn()}
        compose={vi.fn()}
        confirm={confirm}
        preflight={() => {
          preflight();
          if (preview) change({ ...draft, step: 3 });
        }}
      />
    );
  }
  render(<Harness />);
  return preflight;
}
it("checks a lost draft receipt before retrying and accepts the committed revision without another write", async () => {
  const user = userEvent.setup();
  const draft = { ...newDraft(), revision: 2, name: "月末验证" };
  const item = { draft, status: "草稿", runs: [], updatedAt: "2025-01-01T00:00:00Z" };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json([item]))
    .mockRejectedValueOnce(new Error("lost response"))
    .mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json([{ ...item, draft: { ...draft, revision: 3 } }]));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("scrollTo", vi.fn());
  try {
    const { container } = render(
      <ExperimentPanel active catalog={{ revision: 1, methods: [], packages: [] }}
        library={vi.fn()} demo={vi.fn()} compose={vi.fn()} reload={vi.fn()} />,
    );
    container.querySelector<HTMLDialogElement>("dialog.sc-exit")!.close = vi.fn();
    await user.click(await screen.findByRole("button", { name: "继续编辑" }));
    const save = screen.getByRole("button", { name: "保存草稿" });
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "核对并重试保存" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法核对草稿");
    await user.click(save);
    expect(await screen.findByText(/草稿已保存/)).toBeVisible();
    expect(fetch.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["GET", "POST", "GET", "GET"]);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("keeps a failed save by the edited fee across undo and never attaches it to the successor", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const groups = Array.from({ length: 4 }, (_, i) => ({ ...allocation(method), version: i + 1 }));
  show({ step: 2, groups }, undefined, undefined, undefined, undefined, save);
  const fee = screen.getAllByLabelText("费率（%）")[1]!;
  const remove = () => user.click(screen.getByRole("button", { name: "移除组合 2" }));
  const submit = screen.getByRole("button", { name: "保存草稿" });
  await user.type(fee, "0.07");
  await remove();
  await user.click(screen.getByRole("button", { name: "撤销移除" }));
  await user.click(submit);
  const notice = screen.getByRole("alert");
  expect(notice).toHaveFocus();
  expect(notice.closest(".ew-funds")).toHaveAccessibleName("组合 2");
  expect(notice).toHaveTextContent(/组合 2.*费率/);
  await user.tab();
  expect(screen.getByRole("button", { name: "核对并重试保存" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getAllByLabelText("费率（%）")[1]).toHaveFocus();
  expect(document.activeElement).toHaveValue("0.07");
  await user.tab();
  expect(screen.getByRole("button", { name: "核对并重试保存" })).toHaveFocus();
  await user.tab();
  expect(screen.getAllByLabelText("卖出税率（%）")[1]).toHaveFocus();
  await user.tab({ shift: true });
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "退出" })).toHaveFocus();
  expect(save).toHaveBeenCalledTimes(1);
  await remove();
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(submit);
  expect(screen.getByRole("alert").closest("footer")).toBeTruthy();
});
it("keeps the nominal month-end and requires explicit consent to partial coverage", () => {
  show({ date: "2025-05-31", term: "3m" });
  expect(screen.getByText("2025-08-31")).toBeTruthy();
  const next = screen.getByRole("button", { name: /下一步/ });
  expect(next.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText(/使用部分区间/));
  fireEvent.click(next);
  expect(screen.getByLabelText("搜索完整策略")).toBeTruthy();
});
it("preserves exact amounts and query on return and requires explicit zero fees", () => {
  const preflight = show({
    step: 2,
    query: method.name,
    groups: [{ ...allocation(method), cash: "12345678901234.12345678", tax: "0", slippage: "0" }],
  });
  fireEvent.click(screen.getByRole("button", { name: /上一步/ }));
  fireEvent.click(screen.getByRole("button", { name: /下一步/ }));
  expect(screen.getByDisplayValue(method.name)).toBeTruthy();
  const cash = screen.getByDisplayValue("12345678901234.12345678");
  expect(cash.nextElementSibling).toHaveAttribute("data-integer", "12,345,678,901,234");
  expect(cash.nextElementSibling).toHaveAttribute("data-fraction", ".12345678");
  const slippage = screen.getByLabelText("滑点（%）").nextElementSibling;
  expect(slippage).toHaveAttribute("data-integer", "0");
  expect(slippage).toHaveAttribute("data-fraction", "");
  expect(screen.getByLabelText("费率（%）").nextElementSibling).toBeNull();
  expect(screen.getByLabelText("费率（%）")).toHaveAttribute("placeholder", "未填");
  const next = screen.getByRole("button", { name: /下一步/ });
  fireEvent.click(next);
  expect(preflight).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("费率（%）"), { target: { value: "0" } });
  fireEvent.click(next);
  expect(preflight).toHaveBeenCalledOnce();
});
it("separates target and initial cash, then shows the same strategy and costs before confirmation", () => {
  const group = { ...allocation(method), cash: "100000", tax: "0.1", fee: "0.03", slippage: "0" };
  show(
    { step: 3, groups: [group] },
    {
      fingerprint: "签名-01",
      snapshot: "快照-01",
      window: {
        start: "2024-06-14",
        nominalEnd: "2024-09-14",
        actualEnd: "2024-09-13",
        partial: false,
        dates: ["2024-06-17"],
      },
      groups: [
        {
          method,
          rows: [
            {
              symbol: "A",
              quantity: 100,
              reason: "日涨幅 10%",
              close: "11",
              weight: "1.1000",
              publicAt: "2024-06-14T15:00:00+08:00",
            },
          ],
          cashWeight: "98.9000",
          message: "尚未成交",
        },
      ],
    },
  );
  expect(screen.getByText("98.9000%")).toBeTruthy();
  expect(screen.getByText("100%")).toBeTruthy();
  expect(screen.getByText("2024-06-14 15:00")).toBeTruthy();
  expect(screen.getByText(new RegExp(method.packages.screen.name))).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /下一步/ }));
  expect(screen.getByText(/签名-01/)).toBeTruthy();
  expect(screen.getByText("组合 1 · " + method.name + " v" + method.version)).toBeTruthy();
  expect(screen.getByText(/费率 0.03%/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "确认创建" })).toBeTruthy();
});
it("uses Shanghai by default and recomputes the complete daily bar when interpreting a UTC start", () => {
  show({ date: "2024-06-14", time: "08:00" });
  const zone = screen.getByRole("combobox", { name: "业务时区" });
  expect(zone).toHaveProperty("value", "Asia/Shanghai");
  expect(screen.getByText("2024-06-13 15:00")).toBeTruthy();
  fireEvent.change(zone, { target: { value: "UTC" } });
  expect(screen.getByText("2024-06-14 15:00")).toBeTruthy();
});
it("toggles a strategy with a checkbox independently of its detail button", () => {
  show({ step: 2, query: method.name });
  const choice = screen.getByRole("checkbox", { name: /选择 · / }) as HTMLInputElement;
  expect(choice.checked).toBe(false);
  expect(screen.getByRole("button", { name: /详情 · / })).toBeTruthy();
  fireEvent.click(choice);
  expect(choice.checked).toBe(true);
  expect(screen.getByLabelText("本金（元）")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /移除 · / }));
  expect(screen.queryByLabelText("本金（元）")).toBeNull();
});
it("moves from a funded group to the next available match and back without editing either group", async () => {
  const user = userEvent.setup();
  show({ step: 2, groups: [{ ...allocation(method), cash: "2500", slippage: "0" }] });
  const slippage = screen.getByLabelText("滑点（%）");
  await user.click(slippage);
  fireEvent.keyDown(slippage, { key: "Enter", keyCode: 229 });
  expect(slippage).toHaveFocus();
  await user.keyboard("{Enter}");
  const search = screen.getByLabelText("搜索完整策略");
  expect(search).toHaveFocus();
  await user.keyboard("无匹配{Enter}");
  expect(search).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "清空搜索" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "＋ 新建策略" })).toHaveFocus();
  await user.clear(search);
  fireEvent.keyDown(search, { key: "Enter", isComposing: true });
  expect(search).toHaveFocus();
  await user.keyboard("{Enter}");
  const choice = screen.getAllByRole("checkbox", { name: /选择 · / })[0]!;
  expect(choice).toHaveFocus();
  expect(choice).not.toBeChecked();
  await user.keyboard(" {Enter}");
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "退出" })).toHaveFocus();
  expect(screen.getByDisplayValue("2500")).toBeTruthy();
});

const funded = builtInMethods.slice(0, 3).map((m, i) => ({
  ...allocation(m),
  cash: String(1000 + i),
  fee: "0.0" + i,
  tax: "0." + i,
  slippage: "0.00" + i,
}));

it("uses Enter to select a candidate and focus its new or restored principal without submitting", async () => {
  const user = userEvent.setup();
  const preflight = show({ step: 2, groups: funded.slice(0, 1) });
  const choice = screen.getAllByRole("checkbox")[1]!;
  choice.focus();
  fireEvent.keyDown(choice, { key: "Enter", isComposing: true });
  fireEvent.keyDown(choice, { key: "Enter", repeat: true });
  expect(choice).not.toBeChecked();
  await user.keyboard("{Enter}");
  expect(choice).toBeChecked();
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  await user.keyboard("2500.00");
  await user.click(choice);
  await user.keyboard("{Enter}");
  expect(screen.getByDisplayValue("2500.00")).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
});

it("adds only the named candidate and restores its principal via the first tab stop", async () => {
  const user = userEvent.setup();
  const preflight = show({ step: 2, groups: funded.slice(0, 1) });
  const next = builtInMethods[1]!;
  const name = next.name + " v" + next.version;
  await user.click(screen.getByLabelText("滑点（%）"));
  await user.tab();
  const add = screen.getByRole("button", { name: "＋ 加入 " + name });
  expect(add).toHaveFocus();
  expect(fireEvent.keyDown(add, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(add, { key: "Enter", isComposing: true })).toBe(false);
  await user.keyboard("{Enter}");
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  await user.keyboard("2510.00");
  await user.click(screen.getByRole("button", { name: "移除组合 2" }));
  expect(screen.queryByRole("button", { name: "恢复 " + name })).toBeNull();
  const undo = screen.getByRole("button", { name: "撤销移除" });
  expect(undo).toHaveAccessibleDescription(expect.stringContaining("已移除原组合 2 · " + name));
  expect(undo).toHaveAccessibleDescription(expect.stringContaining("该位置暂无组合"));
  await user.tab();
  expect(screen.getByRole("button", { name: "退出" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(undo).toHaveFocus();
  await user.click(screen.getByLabelText("滑点（%）"));
  await user.tab();
  expect(undo).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "定位首个可选策略" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(undo).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByLabelText("滑点（%）")).toHaveFocus();
  await user.dblClick(undo);
  expect(screen.getAllByLabelText("本金（元）")).toHaveLength(2);
  expect(screen.getByDisplayValue("2510.00")).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
});

it("guards the second mouse press when reflow puts return to search under the pointer", () => {
  show({ step: 2, groups: funded.slice(0, 2) });
  const point = { clientX: 571, clientY: 790 };
  fireEvent.click(screen.getByRole("button", { name: /^＋ 加入/ }), { ...point, detail: 1 });
  const back = screen.getByRole("button", { name: "返回搜索策略" });
  expect(fireEvent.mouseDown(back, { ...point, detail: 2 })).toBe(false);
  fireEvent.click(back, { ...point, detail: 2 });
  expect(screen.getAllByLabelText("本金（元）")[2]).toHaveFocus();
  fireEvent.click(back, { ...point, detail: 1 });
  expect(screen.getByLabelText("搜索完整策略")).toHaveFocus();
});

it("keeps location only when the same strategy title identifies different methods", () => {
  const first = { ...method, name: "甲  乙" };
  const other = { ...method, name: "甲 乙", id: "other" };
  show({ step: 2, groups: funded.slice(0, 1) }, undefined, undefined, [first, other]);
  expect(screen.queryByRole("button", { name: /^＋ 加入/ })).toBeNull();
  expect(screen.getByRole("button", { name: "定位首个可选策略" })).toBeEnabled();
});

it("locates the first unselected strategy without choosing it, including while undo is available", async () => {
  const user = userEvent.setup();
  show({ step: 2, groups: funded.slice(0, 1) });
  const choice = screen.getAllByRole("checkbox")[1]!;
  for (const restoring of [false, true]) {
    if (restoring) await user.click(screen.getByRole("button", { name: "移除组合 2" }));
    await user.click(screen.getByLabelText("滑点（%）"));
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "定位首个可选策略" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(choice).toHaveFocus();
    expect(choice).not.toBeChecked();
    await user.keyboard("{Enter}");
    expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  }
  const search = screen.getByLabelText("搜索完整策略");
  await user.type(search, "没有匹配");
  await user.click(screen.getByRole("button", { name: "返回搜索策略" }));
  expect(search).toHaveFocus();
  expect(search).toHaveValue("没有匹配");
});

it("tabs from the final slippage through preview to search and the next candidate in the same step", async () => {
  const user = userEvent.setup();
  const preflight = show({ step: 2, groups: funded.slice(0, 1) });
  await user.click(screen.getByLabelText("滑点（%）"));
  for (let i = 0; i < 5; i++) await user.tab();
  expect(screen.getByLabelText("搜索完整策略")).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: /上一步/ })).toHaveFocus();
  await user.tab();
  for (let i = 0; i < 8; i++) await user.tab();
  const choice = screen.getAllByRole("checkbox")[1]!;
  expect(choice).toHaveFocus();
  await user.keyboard(" ");
  await user.tab();
  expect(screen.getByRole("button", { name: "跳至组合 2 资金" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
});

it("cycles funding groups and locates the first funding error or preview action without submitting", async () => {
  const user = userEvent.setup();
  const preflight = show({ step: 2, groups: funded.slice(0, 2) });
  const [first, second] = screen.getAllByLabelText("本金（元）");
  const linked = () => document.querySelector(".ew-row[data-linked] .ew-jump");
  await user.click(screen.getAllByLabelText("滑点（%）")[0]!);
  expect(linked()).toHaveAccessibleName("跳至组合 1 资金");
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  expect(second).toHaveFocus();
  expect(linked()).toHaveAccessibleName("跳至组合 2 资金");
  const identity = second!.closest("label")?.querySelector(".ew-edit-id");
  expect(identity).toHaveTextContent(builtInMethods[1]!.name);
  expect(identity).toHaveTextContent("v" + builtInMethods[1]!.version);
  fireEvent.keyDown(second!, { key: "Enter", shiftKey: true, repeat: true });
  fireEvent.keyDown(second!, { key: "Enter", ctrlKey: true, isComposing: true });
  expect(second).toHaveFocus();
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  expect(first).toHaveFocus();
  await user.clear(first!);
  expect(first!.closest("label")).toHaveAttribute("data-empty");
  const search = screen.getByLabelText("搜索完整策略");
  await user.click(search);
  expect(linked()).toBeNull();
  fireEvent.keyDown(search, { key: "Enter", ctrlKey: true, keyCode: 229 });
  expect(search).toHaveFocus();
  const scroll = vi.fn();
  first!.closest(".ew-funds")!.scrollIntoView = scroll;
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(first).toHaveFocus();
  expect(scroll).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
  await user.type(first!, "123");
  expect(first!.closest("label")).not.toHaveAttribute("data-empty");
  const choice = screen.getAllByRole("checkbox")[0]!;
  choice.focus();
  fireEvent.keyDown(choice, { key: "Enter", metaKey: true, isComposing: true });
  expect(choice).toHaveFocus();
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  expect(choice).toBeChecked();
  const next = screen.getByRole("button", { name: /下一步/ });
  expect(next).toHaveFocus();
  expect(fireEvent.keyDown(next, { key: "Enter", repeat: true })).toBe(false);
  await user.keyboard("{Control>}{Enter}{/Control}{Meta>}{Enter}{/Meta}");
  expect(preflight).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(preflight).toHaveBeenCalledOnce();
});

it("prioritizes an unavailable version over missing funds in the same and later groups", async () => {
  const user = userEvent.setup();
  show({ step: 2, groups: [{ ...allocation(method), id: "removed" }, allocation(builtInMethods[1]!)] });
  const [first, second] = screen.getAllByLabelText("本金（元）");
  await user.click(second!);
  await user.keyboard("{Control>}{Enter}{/Control}");
  const blocker = screen.getByRole("status");
  expect(blocker).toHaveTextContent("组合 1 · 策略版本不存在");
  expect(blocker).toHaveFocus();
  expect(first).not.toHaveAttribute("aria-invalid");
});

it("finds missing and invalid costs across groups and only fills blank costs on request", async () => {
  const user = userEvent.setup();
  const preflight = show({
    step: 2,
    groups: [{ ...funded[0]!, fee: "0.0300", tax: "" }, { ...funded[1]!, cash: "", fee: "", slippage: "100" }],
  });
  await user.click(screen.getByDisplayValue("100"));
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(screen.getAllByLabelText("卖出税率（%）")[0]).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "所有组合空白费税和滑点填 0" }));
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveValue("");
  expect(screen.queryByRole("button", { name: "所有组合空白费税和滑点填 0" })).toBeNull();
  expect(screen.getByDisplayValue("0.0300")).toBeTruthy();
  expect(screen.getAllByDisplayValue("0")).toHaveLength(2);
  await user.keyboard("2000{Meta>}{Enter}{/Meta}");
  expect(screen.getByDisplayValue("100")).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
});

it("explains package and strategy ID matches in search results", () => {
  show({ step: 2, query: method.id.toUpperCase() });
  const choice = screen.getByRole("checkbox", { name: /选择 · / });
  expect(choice).toHaveAccessibleDescription("策略 ID · " + method.id);
  fireEvent.change(screen.getByLabelText("搜索完整策略"), { target: { value: method.name } });
  expect(choice).not.toHaveAttribute("aria-describedby");
  fireEvent.change(screen.getByLabelText("搜索完整策略"), { target: { value: method.packages.entry.name } });
  expect(screen.getAllByText(new RegExp(" · " + method.packages.entry.name)).length).toBeGreaterThan(0);
});

it("tabs from the last allocation directly to search and preview without activating either", async () => {
  const user = userEvent.setup();
  const preflight = show({ step: 2, groups: funded }, undefined, builtInMethods[2]);
  expect(screen.getByText("已保存并加入").closest(".ew-funds")).toHaveAccessibleName("组合 3");
  expect(screen.getAllByLabelText("费率（%）")[2]).toHaveAccessibleDescription(/组合 3 · /);
  await user.click(screen.getByRole("button", { name: "跳至组合 3 资金" }));
  expect(screen.getAllByLabelText("本金（元）")[2]).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "移除组合 3" })).toHaveFocus();
  await user.tab();
  expect(screen.getAllByLabelText("本金（元）")[2]).toHaveFocus();
  await user.keyboard("{Enter}");
  for (const label of ["费率（%）", "卖出税率（%）", "滑点（%）"]) {
    await user.tab();
    const field = screen.getAllByLabelText(label)[2]!;
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleName(label);
    expect(field.closest("label")?.querySelector(".ew-field-group")).toHaveTextContent("3组");
  }
  await user.tab();
  expect(screen.getByRole("button", { name: "返回搜索策略" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: /下一步/ })).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
  await user.tab({ shift: true });
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText("搜索完整策略")).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "跳至草稿保存" }));
  expect(screen.getByRole("button", { name: "保存草稿" })).toHaveFocus();
});

it("continues each version's last edit across successive removals and keyboard traversal", async () => {
  const user = userEvent.setup();
  const methods = [1, 2, 3].map((version) => ({ ...method, version }));
  show({ step: 2, groups: methods.map((m) => allocation(m)) }, undefined, undefined, methods);
  const tax = screen.getAllByLabelText<HTMLInputElement>("卖出税率（%）")[1]!;
  await user.type(tax, "0.17");
  tax.setSelectionRange(3, 4);
  await user.keyboard("{Shift>}{Tab}{Tab}{Tab}{/Shift}");
  expect(screen.getByRole("button", { name: "移除组合 2" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.type(screen.getAllByLabelText("滑点（%）")[1]!, "0.21");
  await user.click(screen.getByRole("button", { name: "移除组合 2" }));
  await user.keyboard("{Enter}");
  expect(screen.getAllByLabelText("滑点（%）")[1]).toHaveFocus();
  await user.keyboard("5");
  await user.click(screen.getByRole("button", { name: "撤销移除" }));
  expect(screen.getAllByLabelText("卖出税率（%）")[1]).toHaveFocus();
  await user.keyboard("9");
  expect(document.activeElement).toHaveValue("0.19");
  expect(screen.getAllByLabelText("滑点（%）")[2]).toHaveValue("0.215");
});

it("restores a removed or unchecked allocation in order without overwriting later edits", async () => {
  const user = userEvent.setup();
  show({ step: 2, groups: funded });
  const values = () =>
    Array.from(document.querySelectorAll<HTMLInputElement>(".ew-funds input"), (el) => el.value);
  const expected = values();
  await user.click(screen.getByRole("button", { name: "移除组合 2" }));
  const undo = screen.getByRole("button", { name: "撤销移除" });
  expect(undo).toHaveFocus();
  expect(undo.closest(".ew-undo")?.nextElementSibling).toContainElement(screen.getByDisplayValue("1002"));
  await user.tab();
  expect(screen.getByDisplayValue("1002")).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "退出" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(undo).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "跳至草稿保存" })).toHaveFocus();
  await user.tab();
  fireEvent.change(screen.getByDisplayValue("1002"), { target: { value: "2300" } });
  expected[8] = "2300";
  await user.keyboard("{Enter}");
  expect(values()).toEqual(expected);
  expect(screen.getByDisplayValue("1001")).toHaveFocus();
  const choice = screen.getAllByRole("checkbox", { name: /移除 · / })[0]!;
  await user.click(choice);
  expect(choice).toHaveFocus();
  await user.keyboard(" ");
  expect(values()).toEqual(expected);
  expect(screen.queryByRole("button", { name: "撤销移除" })).toBeNull();
});

it("distinguishes the visible number at removal from the restore slot and tracks its live occupant", async () => {
  const user = userEvent.setup();
  show({ step: 2, groups: funded });
  const name = (i: number) => builtInMethods[i]!.name + " v" + builtInMethods[i]!.version;
  const removeFirst = () => user.click(screen.getByRole("button", { name: "移除组合 1" }));
  await removeFirst();
  await removeFirst();
  const undo = screen.getByRole("button", { name: "撤销移除" });
  expect(undo).toHaveAccessibleDescription(expect.stringContaining("已移除原组合 1 · " + name(1)));
  expect(undo).toHaveAccessibleDescription(expect.stringContaining("现组合 1 · " + name(2)));
  await user.click(screen.getByRole("button", { name: "恢复 " + name(0) }));
  expect(screen.getByDisplayValue("1000")).toHaveFocus();
  expect(undo).toHaveAccessibleDescription(expect.stringContaining("现组合 1 · " + name(0)));
  await user.click(undo);
  expect(screen.getByDisplayValue("1001")).toHaveFocus();
  for (let i = 0; i < funded.length; i++) await removeFirst();
  expect(screen.getByText("当前未选择策略")).toBeVisible();
  await user.keyboard(" ");
  expect(screen.getByDisplayValue("1002")).toHaveFocus();
});

it("follows the selected search result until a destination is chosen explicitly", async () => {
  const user = userEvent.setup();
  const methods = [1, 2, 3, 4, 5].map((version) => ({ ...method, version }));
  const groups = methods.map((m) => ({ ...funded[0]!, version: m.version }));
  show({ step: 2, groups }, undefined, undefined, methods);
  const locator = screen.getByLabelText("定位组合");
  await user.type(screen.getByLabelText("搜索完整策略"), "v2");
  await user.click(screen.getByRole("button", { name: "跳至组合 2 资金" }));
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveFocus();
  expect(locator).toHaveDisplayValue("2 · " + method.name + " v2");
  await user.selectOptions(locator, "5 · " + method.name + " v5");
  await user.click(screen.getAllByLabelText("滑点（%）")[2]!);
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  expect(locator).toHaveAccessibleDescription(/编辑第 3 组\s*预选/);
  await user.click(screen.getByRole("button", { name: "编辑第 3 组" }));
  expect(screen.getAllByLabelText("滑点（%）")[2]).toHaveFocus();
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  await user.click(screen.getByRole("button", { name: "移除组合 5" }));
  expect(locator).toHaveDisplayValue("1 · " + method.name + " v1");
  await user.click(screen.getByRole("button", { name: "撤销移除" }));
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  expect(screen.getAllByLabelText("本金（元）")[4]).toHaveFocus();
});

it("locates a filtered allocation by version only on request and follows its identity across undo", async () => {
  const user = userEvent.setup();
  const methods = Array.from({ length: 5 }, (_, i) => ({ ...method, version: i + 1 }));
  const groups = methods.map((m) => ({ ...funded[0]!, version: m.version, cash: String(600 + m.version) }));
  const preflight = show({ step: 2, groups, query: "无匹配" }, undefined, undefined, methods);
  const locator = screen.getByLabelText("定位组合");
  const target = screen.getByDisplayValue("605");
  await user.selectOptions(locator, "5 · " + method.name + " v5");
  for (const key of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
    expect(fireEvent.keyDown(locator, { key: "Home", [key]: true })).toBe(true);
  }
  expect(fireEvent.keyDown(locator, { key: "1", isComposing: true })).toBe(true);
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  await user.keyboard("12");
  expect(locator).toHaveDisplayValue("2 · " + method.name + " v2");
  await user.keyboard("{Home}");
  expect(locator).toHaveDisplayValue("1 · " + method.name + " v1");
  await user.keyboard("{End}");
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  expect(locator).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "定位本金" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(target).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "移除组合 2" }));
  expect(locator).toHaveDisplayValue("4 · " + method.name + " v5");
  await user.click(screen.getByRole("button", { name: "撤销移除" }));
  expect(locator).toHaveDisplayValue("5 · " + method.name + " v5");
  await user.click(screen.getByDisplayValue("603"));
  await user.keyboard("{Alt>}{Enter}{/Alt}");
  expect(locator).toHaveFocus();
  expect(locator).toHaveDisplayValue("3 · " + method.name + " v3");
  await user.click(screen.getByRole("button", { name: "组合 5" }));
  expect(locator).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "定位本金" }));
  expect(target).toHaveFocus();
  expect(preflight).not.toHaveBeenCalled();
  for (const n of [5, 4]) await user.click(screen.getByRole("button", { name: "移除组合 " + n }));
  expect(screen.queryByLabelText("定位组合")).toBeNull();
});

it("returns to the focused version and field until an explicit preview switch chooses another principal", async () => {
  const user = userEvent.setup();
  const methods = Array.from({ length: 4 }, (_, i) => ({ ...method, version: i + 1 }));
  const groups = methods.map((m) => ({ ...funded[0]!, version: m.version, cash: String(600 + m.version) }));
  const start = "2024-06-14";
  show({ step: 2, groups, query: "无匹配" }, {
    fingerprint: "preview",
    snapshot: "sample",
    window: { start, dates: [start], nominalEnd: start, actualEnd: start, partial: false },
    groups: methods.map((m) => ({ method: m, rows: [], cashWeight: "100", message: "保留现金" })),
  }, undefined, methods);
  const next = () => user.click(screen.getByRole("button", { name: /下一步/ }));
  const back = () => user.click(screen.getByRole("button", { name: /上一步/ }));
  await user.click(screen.getAllByLabelText("卖出税率（%）")[3]!);
  await user.keyboard("{Meta>}{Enter}{/Meta}{Enter}");
  expect(screen.getByRole("button", { name: /组合 4 ·/, pressed: true })).toBeTruthy();
  await back();
  expect(screen.getAllByLabelText("卖出税率（%）")[3]).toHaveFocus();
  expect(screen.getByLabelText("定位组合")).toHaveDisplayValue("4 · " + method.name + " v4");
  await next();
  await user.click(screen.getByRole("button", { name: /组合 2 ·/ }));
  await next();
  await back();
  expect(screen.getByRole("button", { name: /组合 2 ·/, pressed: true })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /选择策略.*已完成/ }));
  expect(screen.getByDisplayValue("602")).toHaveFocus();
  expect(screen.getByLabelText("定位组合")).toHaveDisplayValue("2 · " + method.name + " v2");
  expect(screen.getByLabelText("搜索完整策略")).toHaveValue("无匹配");
});

it("keeps the original field on repeated preview numbers and resets the category on a switch", async () => {
  const user = userEvent.setup();
  const methods = Array.from({ length: 12 }, (_, i) => ({ ...method, version: i + 1 }));
  const groups = methods.map((m) => ({ ...funded[0]!, version: m.version }));
  const start = "2024-06-14";
  show({ step: 2, groups }, {
    fingerprint: "many",
    snapshot: "sample",
    window: { start, dates: [start], nominalEnd: start, actualEnd: start, partial: false },
    groups: methods.map((m) => ({ method: m, rows: [], cashWeight: "100", message: "保留现金" })),
  }, undefined, methods);
  const next = () => user.click(screen.getByRole("button", { name: /下一步/ }));
  const back = () => user.click(screen.getByRole("button", { name: /上一步/ }));
  await user.click(screen.getAllByLabelText("滑点（%）")[10]!);
  await next();
  const picker = screen.getByLabelText("切换预览组合");
  expect(picker).toHaveFocus();
  expect(picker).toHaveDisplayValue("组合 11 · " + method.name + " v11 · 入选 0/0");
  await user.click(screen.getByRole("button", { name: "未入选 0" }));
  picker.focus();
  await user.keyboard("11");
  expect(screen.getByRole("region", { name: "未入选明细" })).toBeTruthy();
  await back();
  expect(screen.getAllByLabelText("滑点（%）")[10]).toHaveFocus();
  await next();
  await user.click(screen.getByRole("button", { name: "未入选 0" }));
  screen.getByLabelText("切换预览组合").focus();
  await user.keyboard("{End}");
  expect(screen.getByRole("region", { name: "入选明细" })).toBeTruthy();
  await back();
  expect(screen.getAllByLabelText("本金（元）")[11]).toHaveFocus();
});

it("locates the preview version without creating and returns to the chosen group", async () => {
  const user = userEvent.setup();
  const methods = Array.from({ length: 32 }, (_, i) => ({ ...method, version: i + 1 }));
  const groups = methods.map((m) => ({
    ...funded[0]!, version: m.version, cash: m.version === 22 ? "67891.23" : String(20000 + m.version),
    fee: "0." + m.version, tax: "0.0" + m.version, slippage: "0.00" + m.version,
  }));
  const start = "2024-06-14";
  const confirm = vi.fn();
  show({ step: 3, groups }, {
    fingerprint: "many",
    snapshot: "sample",
    window: { start, dates: [start], nominalEnd: start, actualEnd: start, partial: false },
    groups: methods.map((m) => ({ method: m, rows: [], cashWeight: "100", message: "保留现金" })),
  }, undefined, methods, confirm);
  await user.keyboard("22");
  expect(screen.getByText(/本金 67,891.23 元/)).toBeTruthy();
  const point = { clientX: 305, clientY: 654 };
  fireEvent.click(screen.getByRole("button", { name: /下一步/ }), { ...point, detail: 1 });
  const create = screen.getByRole("button", { name: "确认创建" });
  fireEvent.click(create, { ...point, detail: 2 });
  expect(confirm).not.toHaveBeenCalled();
  const picker = screen.getByLabelText("定位锁定组合");
  expect(picker).toHaveDisplayValue("22 · " + method.name + " v22");
  const current = screen.getByRole("status", { name: "当前核对组合" });
  expect(current).toHaveTextContent("组合 22 · " + method.name + " v22");
  expect(current).toHaveTextContent("本金 67,891.23 元 · 费率 0.22% · 卖出税率 0.022% · 滑点 0.0022%");
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  for (const name of ["前往确认区", "跳至确认操作"]) {
    fireEvent.click(screen.getByRole("button", { name }), { ...point, detail: 1 });
    expect(fireEvent.mouseDown(create, { ...point, detail: 2 })).toBe(false);
    fireEvent.click(create, { ...point, detail: 2 });
    fireEvent.click(screen.getByRole("button", { name: /上一步/ }), { ...point, detail: 3 });
    expect(confirm).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).toBe("FOOTER");
  }
  picker.focus();
  await user.keyboard("{Tab}{Tab}");
  expect(screen.getByRole("button", { name: "前往确认区" })).toHaveFocus();
  await user.keyboard("{Enter}{Enter}");
  expect(document.activeElement?.tagName).toBe("FOOTER");
  expect(document.activeElement).toHaveAccessibleDescription(
    "确认将创建全部 32 组 当前核对 · 组合 22 · " + method.name + " v22 本金 67,891.23 元 · 费率 0.22% · 卖出税率 0.022% · 滑点 0.0022%",
  );
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "返回定位组合" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(picker).toHaveFocus();
  expect(confirm).not.toHaveBeenCalled();
  await user.keyboard("32");
  expect(current).toHaveTextContent("组合 32 · " + method.name + " v32");
  expect(current).toHaveTextContent("本金 20,032 元 · 费率 0.32% · 卖出税率 0.032% · 滑点 0.0032%");
  await user.keyboard("{Tab}{Enter}");
  expect(screen.getByRole("button", { name: "查看锁定版本 · " + method.name + " v32" })).toHaveFocus();
  expect(document.activeElement?.closest(".ew-funds")).toHaveTextContent("本金 20,032 元");
  await user.keyboard("{Tab}{Enter}");
  expect(document.activeElement?.tagName).toBe("FOOTER");
  expect(document.activeElement).toHaveAccessibleDescription(/组合 32 · .* v32 本金 20,032 元/);
  await user.keyboard("{Tab}{Enter}");
  expect(screen.getByLabelText("切换预览组合")).toHaveValue("31");
  await user.click(screen.getByRole("button", { name: /下一步/ }));
  await user.click(screen.getByRole("button", { name: "确认创建" }));
  expect(confirm).toHaveBeenCalledWith(groups[31]);
});

it("keeps a visible second-digit choice until the user changes input mode or leaves", () => {
  const groups = Array.from({ length: 32 }, (_, i) => ({ ...funded[0]!, id: "group-" + i }));
  show({ step: 2, groups });
  const locator = screen.getByLabelText("定位组合");
  let time = 100;
  const digit = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    Object.defineProperty(event, "timeStamp", { value: time += 2500 });
    fireEvent(locator, event);
  };
  digit("2");
  expect(locator).toHaveDisplayValue(/^2 · /);
  expect(locator).toHaveAccessibleDescription(/可继续输个位/);
  digit("2");
  expect(locator).toHaveDisplayValue(/^22 · /);
  digit("3");
  digit("9");
  expect(locator).toHaveDisplayValue(/^22 · /);
  expect(locator).toHaveAccessibleDescription(/无第 39 组/);
  for (const reset of [
    () => fireEvent.blur(locator),
    () => fireEvent.compositionStart(locator),
    () => fireEvent.pointerDown(locator),
    () => fireEvent.keyDown(locator, { key: "ArrowDown" }),
  ]) {
    digit("2");
    reset();
    expect(locator).not.toHaveAccessibleDescription(/可继续输个位/);
    digit("5");
    expect(locator).toHaveDisplayValue(/^5 · /);
  }
});

it("keeps undo within the 32-group limit and restores earlier slots after another removal", () => {
  const groups = Array.from({ length: 32 }, (_, i) => ({
    ...funded[0]!,
    id: "prior-" + i,
    cash: String(500 + i),
  }));
  show({ step: 2, groups });
  const locator = screen.getByLabelText("定位组合");
  for (const number of [11, 22, 10, 32]) {
    for (const key of String(number)) fireEvent.keyDown(locator, { key });
    expect(locator).toHaveDisplayValue(new RegExp("^" + number + " · "));
  }
  const create = screen.getByRole("button", { name: "＋ 新建策略" });
  const choice = screen.getAllByRole("checkbox")[0]!;
  expect(create).toBeDisabled();
  expect(create).toHaveAccessibleDescription("已达 32 组上限，请先移除一组。");
  expect(choice).toHaveAccessibleDescription("已达 32 组上限，请先移除一组。");
  const point = { clientX: 540, clientY: 383 };
  fireEvent.click(screen.getByRole("button", { name: "移除组合 2" }), { ...point, detail: 1 });
  const undo = screen.getByRole("button", { name: "撤销移除" });
  expect(fireEvent.mouseDown(undo, { ...point, detail: 2 })).toBe(false);
  fireEvent.click(undo, { ...point, detail: 2 });
  expect(undo).toHaveFocus();
  expect(create).toBeEnabled();
  expect(choice).toBeEnabled();
  expect(choice).not.toHaveAccessibleDescription();
  fireEvent.click(screen.getAllByRole("checkbox", { name: /选择 · / })[0]!);
  expect(screen.getByRole("button", { name: "撤销移除" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "移除组合 1" }));
  fireEvent.click(screen.getByRole("button", { name: "撤销移除" }));
  expect(screen.getAllByLabelText("本金（元）")).toHaveLength(32);
  expect(screen.getAllByLabelText("本金（元）")[0]).toHaveValue("500");
  expect(screen.getAllByLabelText("本金（元）")[1]).toHaveValue("502");
  expect(screen.getByRole("button", { name: "撤销移除" })).toBeDisabled();
});

it("requires separate consent for missing securities and resets it on range changes", async () => {
  const data = {
    token: "scope-1",
    eligible: ["A", "B"],
    gaps: [{ id: "C", reason: "缺少完整的两日预热日线" }],
    start: "2025-05-29",
    end: "2025-05-30",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(data)),
  );
  try {
    show({ date: "2025-05-31", term: "3m", universe: "sample-gaps" });
    const next = screen.getByRole("button", { name: /下一步/ });
    const consent = await screen.findByLabelText(/按剩余集合运行/);
    expect(consent).toHaveProperty("checked", false);
    fireEvent.click(screen.getByLabelText(/使用部分区间/));
    expect(next).toHaveProperty("disabled", true);
    fireEvent.click(consent);
    expect(next).toHaveProperty("disabled", false);
    fireEvent.click(consent);
    expect(next).toHaveProperty("disabled", true);
    fireEvent.click(consent);
    fireEvent.change(screen.getByLabelText("起点日期"), { target: { value: "2025-05-30" } });
    expect(await screen.findByLabelText(/按剩余集合运行/)).toHaveProperty("checked", false);
    expect(next).toHaveProperty("disabled", true);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("rechecks a saved consent and ignores a delayed response for the previous date", async () => {
  const pending = Promise.withResolvers<Response>();
  const data = {
    token: "saved",
    eligible: ["A", "B"],
    gaps: [{ id: "C", reason: "缺少完整的两日预热日线" }],
    start: "2024-06-13",
    end: "2024-06-14",
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(
      Response.json({ ...data, token: "latest", start: "2024-06-17", end: "2024-06-18" }),
    );
  vi.stubGlobal("fetch", fetch);
  try {
    show({ universe: "sample-gaps", coverageToken: "saved" });
    const next = screen.getByRole("button", { name: /下一步/ });
    expect(next).toHaveProperty("disabled", true);
    expect(await screen.findByLabelText(/按剩余集合运行/)).toHaveProperty("checked", true);
    const date = screen.getByLabelText("起点日期");
    fireEvent.change(date, { target: { value: "2024-06-17" } });
    fireEvent.change(date, { target: { value: "2024-06-18" } });
    fireEvent.click(await screen.findByLabelText(/按剩余集合运行/));
    await act(async () => pending.resolve(Response.json(data)));
    expect(screen.getByText(/2024-06-17 至 2024-06-18/)).toBeTruthy();
    expect(next).toHaveProperty("disabled", false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps ranked exclusions, coverage gaps and independent balances distinct through preview and confirmation", async () => {
  const user = userEvent.setup();
  const groups = builtInMethods.slice(0, 2).map((m, i) => ({
    ...allocation(m),
    cash: i ? "5000" : "12345678901234.12345678",
    fee: "0",
    tax: "0",
    slippage: "0",
  }));
  const start = "2024-06-14";
  const row = {
    symbol: "X",
    close: "12.34",
    publicAt: start + "T15:00:00+08:00",
    reason: "入选 · 前收 12",
    quantity: 100,
    weight: "0.0000",
  };
  const ranked = { ...row, symbol: "Y", quantity: 0, reason: "通过筛选，排名未入选 · 第 2 名" };
  show(
    { step: 3, groups },
    {
      fingerprint: "preview",
      snapshot: "sample",
      window: { start, dates: [start], nominalEnd: start, actualEnd: start, partial: false },
      coverage: {
        token: "gap",
        eligible: ["X", "Y"],
        gaps: [{ id: "Z", reason: "缺少预热" }],
        start,
        end: start,
      },
      groups: [
        { method, rows: [row, ranked], cashWeight: "100.0000", message: "尚未成交" },
        {
          method: builtInMethods[1]!,
          rows: [row, ranked].map((r) => ({ ...r, reason: "买入未触发", quantity: 0 })),
          cashWeight: "100.0000",
          message: "无买入信号，保留现金",
        },
      ],
    },
  );
  expect(screen.getByText(/本金 12,345,678,901,234\.12345678 元/)).toBeTruthy();
  expect(screen.getByText(/12345678900000\.12345678 元/)).toBeTruthy();
  expect(screen.getByText("1234 元")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "未入选 1" }));
  await user.click(screen.getByText(/排名未入选/));
  expect(screen.getByText("第 2 名").closest("details")?.open).toBe(true);
  await user.click(screen.getByRole("button", { name: "数据不足 1" }));
  expect(screen.getByText(/缺少预热/)).toBeTruthy();
  screen.getByRole("button", { name: /组合 2/ }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "入选 0", pressed: true })).toBeTruthy();
  expect(screen.getByText("5000 元")).toBeTruthy();
  expect(screen.getByText(/本金 5,000 元/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /下一步/ }));
  expect(screen.getByText(/本金 12,345,678,901,234\.12345678 元/)).toBeTruthy();
  expect(screen.getByText(/本金 5,000 元/)).toBeTruthy();
  expect(screen.getByText(/上海市场 · 合成演示样本 3 只（X、Y、Z） · 可评估 2 只/)).toBeTruthy();
});

it.each(["current", "missing", "stale"])("reopens a saved allocation by version with a collapsed caret (%s)", async (mode) => {
  const user = userEvent.setup();
  const methods = [4, 3, 2, 1].map((version) => ({ ...method, version }));
  const groups = methods.map((m) => ({ ...funded[0]!, version: m.version }));
  if (mode === "missing") groups[1]!.fee = " ";
  const draft = { ...newDraft(), step: 2, revision: 2, name: "月末验证", groups };
  const key = "tradereview:experiment-field:" + draft.id;
  sessionStorage.setItem(key, JSON.stringify({
    revision: mode === "stale" ? 1 : 2, id: method.id, version: 2, field: "tax",
  }));
  const item = { draft, status: "草稿", runs: [], updatedAt: "2025-01-01T00:00:00Z" };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json([item])));
  vi.stubGlobal("scrollTo", vi.fn());
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    render(<ExperimentPanel active catalog={{ revision: 1, methods, packages: [] }}
      library={vi.fn()} demo={vi.fn()} compose={vi.fn()} reload={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "继续编辑" }));
    if (mode === "missing") {
      const fee = screen.getAllByLabelText("费率（%）")[1]!;
      const locator = screen.getByLabelText("定位组合");
      expect(fee).toHaveFocus();
      expect(locator).toHaveDisplayValue("2 · " + method.name + " v3");
      await user.selectOptions(locator, "4 · " + method.name + " v1");
      expect(locator).toHaveFocus();
      await user.type(fee, "0.01");
      expect(locator).toHaveDisplayValue("4 · " + method.name + " v1");
      await user.click(screen.getByRole("button", { name: "定位本金" }));
      expect(screen.getAllByLabelText("本金（元）")[3]).toHaveFocus();
      await user.click(screen.getByRole("button", { name: "上次修改 · 3 组卖出税率" }));
      expect(screen.getAllByLabelText("卖出税率（%）")[2]).toHaveFocus();
      expect(locator).toHaveDisplayValue("3 · " + method.name + " v2");
    } else if (mode === "stale") expect(screen.getAllByLabelText("本金（元）")[0]).toHaveFocus();
    else {
      const input = screen.getAllByLabelText<HTMLInputElement>("卖出税率（%）")[2]!;
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(input.value.length);
      expect(screen.getByLabelText("定位组合")).toHaveDisplayValue("3 · " + method.name + " v2");
      await user.tab();
      expect(screen.getAllByLabelText("滑点（%）")[2]).toHaveFocus();
    }
  } finally {
    sessionStorage.removeItem(key);
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
  }
});

it.each(["conflict", "lost receipt", "save copy"])("checks the exact saved strategy version before discarding edits (%s)", async (mode) => {
  const user = userEvent.setup();
  const first = { ...funded[0]!, fee: "0.01" };
  const second = { ...first, version: first.version + 1, fee: "0.02" };
  const draft: Draft = { ...newDraft(), step: 2, revision: 2, name: "月末验证", groups: [first, second] };
  const item = { draft, status: "草稿", runs: [], updatedAt: "2025-01-01T00:00:00Z" };
  const latest = { ...draft, revision: 3, step: 1, groups: [{ ...second, fee: "0.08" }, first] };
  const list = () => Response.json([{ ...item, draft: latest }]);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([item]));
  if (mode === "lost receipt") fetch.mockRejectedValueOnce(new Error("lost"));
  else fetch.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  fetch.mockImplementationOnce(list);
  if (mode === "conflict") {
    fetch.mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(list)
      .mockResolvedValueOnce(Response.json([{ ...item, draft: { ...latest, revision: 4, groups: [first] } }]));
  } else if (mode === "save copy") {
    fetch.mockResolvedValueOnce(Response.json({}, { status: 409 }))
      .mockResolvedValueOnce(Response.json([{ ...item, draft: { ...latest, groups: [first] } }]))
      .mockResolvedValueOnce(Response.json({ error: { message: "暂不允许保存" } }, { status: 400 }))
      .mockRejectedValueOnce(new Error("lost copy receipt"));
  } else fetch.mockImplementationOnce(list);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("scrollTo", vi.fn());
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    const { container } = render(
      <ExperimentPanel active catalog={{ revision: 1, methods: [], packages: [] }}
        library={vi.fn()} demo={vi.fn()} compose={vi.fn()} reload={vi.fn()} />,
    );
    container.querySelector<HTMLDialogElement>("dialog.sc-exit")!.close = vi.fn();
    await user.click(await screen.findByRole("button", { name: "继续编辑" }));
    const fees = () => screen.getAllByLabelText("费率（%）");
    fireEvent.change(fees()[1]!, { target: { value: "0.07" } });
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    if (mode === "lost receipt") await user.click(await screen.findByText("核对并重试保存"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/本地 0.07.*已保存 0.08/);
    if (mode === "save copy") {
      await user.click(screen.getByText("保留本地输入"));
      await user.click(screen.getByRole("button", { name: "保存草稿" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("已保存草稿中无此策略版本");
      await user.click(screen.getByText("另存为新草稿"));
      expect(await screen.findByRole("alert")).toHaveTextContent("另存失败");
      expect(screen.getByText("重载已保存版本")).toBeEnabled();
      expect(fees()[1]).toHaveValue("0.07");
      await user.dblClick(screen.getByText("另存为新草稿"));
      const retry = await screen.findByText("核对并重试保存");
      expect(retry.closest(".ew-funds")).toContainElement(fees()[1]!);
      const copy = JSON.parse(fetch.mock.calls[6]![1].body).draft;
      const copyKey = "tradereview:experiment-field:" + copy.id;
      expect(sessionStorage.getItem(copyKey)).toBeNull();
      expect(copy.id).not.toBe(draft.id);
      expect(copy).toEqual({
        ...draft, id: copy.id, revision: 0, copiedFrom: draft.id, name: "副本 · 月末验证",
        groups: [first, { ...second, fee: "0.07" }],
      });
      fetch.mockResolvedValueOnce(Response.json([{ ...item, draft: { ...copy, revision: 1 } }, { ...item, draft: latest }]));
      retry.focus();
      await user.keyboard("{Enter}");
      expect(await screen.findByText("副本 · 月末验证")).toBeTruthy();
      expect(screen.getByText("月末验证")).toBeTruthy();
      expect(sessionStorage.getItem("tradereview:experiment-field:" + draft.id)).toBeNull();
      expect(JSON.parse(sessionStorage.getItem(copyKey)!)).toEqual({
        revision: 1, id: second.id, version: second.version, field: "fee",
      });
      expect(document.activeElement?.closest("[data-experiment]")).toHaveAttribute("data-experiment", copy.id);
      await user.keyboard("{Enter}");
      expect(fees()[1]).toHaveFocus();
      const resume = screen.getByRole("button", { name: "上次修改 · 2 组费率" });
      resume.focus();
      await user.keyboard("{Enter}");
      expect(fees()[1]).toHaveFocus();
      expect(fees()[1]).toHaveValue("0.07");
      await user.click(screen.getByRole("button", { name: "移除组合 2" }));
      expect(screen.queryByRole("button", { name: /上次修改/ })).toBeNull();
      sessionStorage.removeItem(copyKey);
      expect(fetch.mock.calls.map(([, init]) => init.method ?? "GET"))
        .toEqual(["GET", "POST", "GET", "POST", "GET", "POST", "POST", "GET"]);
      return;
    }
    const mockDialog = () => {
      const dialog = container.querySelector<HTMLDialogElement>("dialog.ew-reload")!;
      dialog.showModal = () => { dialog.open = true; };
      dialog.close = () => { dialog.open = false; };
    };
    mockDialog();
    await user.click(screen.getByText("重载已保存版本"));
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(fees()[1]).toHaveValue("0.07");
    await user.click(screen.getByText("重载已保存版本"));
    await user.click(screen.getByText("放弃并重载"));
    if (mode === "conflict") {
      expect(fees()[1]).toHaveValue("0.07");
      await user.click(screen.getByText("重新读取草稿"));
      mockDialog();
      await user.click(screen.getByText("重载已保存版本"));
      await user.click(screen.getByText("放弃并重载"));
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("已保存草稿中无此策略版本");
      expect(alert).not.toHaveTextContent("0.01");
      await user.click(screen.getByText("保留本地输入"));
      expect(fees()[1]).toHaveFocus();
      expect(fees()[1]).toHaveValue("0.07");
      expect(fetch.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
      return;
    }
    expect(fees()[0]).toHaveValue("0.08");
    expect(fees()[0]).toHaveFocus();
    expect(fees()[1]).toHaveValue("0.01");
    expect(fetch.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["GET", "POST", "GET", "GET"]);
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
  }
});
