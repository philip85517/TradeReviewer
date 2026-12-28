import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { newDraft, type Experiment } from "../../lib/contracts/strategy-experiments";
import userEvent from "@testing-library/user-event";
import { initialBook } from "../../lib/strategy/research-execution";
import { ExperimentPanel } from "./experiment-panel";
import { Experiments, type SaveReceipt } from "./experiments";

vi.mock("./replay-chart", () => ({ ReplayChart: () => null }));
vi.mock("./replay-config", () => ({ ReplayConfig: () => null }));
vi.mock("./replay-inspector", () => ({ ReplayInspector: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.restoreAllMocks();
});

function experiment(status: Experiment["status"], day: number): Experiment {
  return {
    status,
    draft: { ...newDraft(), name: "趋势 " + day, step: 3 },
    updatedAt: `2025-01-${String(day).padStart(2, "0")}T00:00:00Z`,
    runs: [],
  };
}

function props(items: Experiment[]) {
  return {
    items,
    active: true,
    catalog: { methods: [], packages: [], revision: 1 },
    create: vi.fn(),
    library: vi.fn(),
    demo: vi.fn(),
    open: vi.fn(),
    back: vi.fn(),
    copy: vi.fn(),
    result: vi.fn(),
  };
}

it("opens the matching draft and restores filters, page, focus and scroll after editing", () => {
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const p = props([
    ...Array.from({ length: 11 }, (_, i) => experiment("草稿", i + 1)),
    experiment("暂停", 12),
  ]);
  const { rerender } = render(<Experiments {...p} />);
  fireEvent.change(screen.getByLabelText("搜索实验"), { target: { value: "趋势" } });
  const filter = screen.getByRole("button", { name: "实验筛选" });
  fireEvent.click(screen.getByText("下一页"));
  fireEvent.click(filter);
  fireEvent.change(screen.getByLabelText("实验状态"), { target: { value: "暂停" } });
  expect(screen.getByText("2 / 2")).toBeInTheDocument();
  fireEvent.click(screen.getByText("取消"));
  expect(filter).toHaveFocus();
  expect(screen.getByText("2 / 2")).toBeInTheDocument();
  fireEvent.click(filter);
  expect(screen.getByLabelText("实验状态")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("实验状态"), { target: { value: "草稿" } });
  fireEvent.click(screen.getByText("应用"));
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  fireEvent.click(screen.getByText("下一页"));
  const source = screen.getByText("继续编辑");
  vi.spyOn(window, "scrollY", "get").mockReturnValue(123);
  fireEvent.click(source);
  expect(p.open).toHaveBeenCalledWith(p.items[0]);
  rerender(<Experiments {...p} active={false} />);
  rerender(<Experiments {...p} />);
  expect(screen.getByDisplayValue("趋势")).toBeTruthy();
  expect(filter).toHaveTextContent("草稿");
  expect(screen.getByText("继续编辑")).toBe(document.activeElement);
  expect(scroll).toHaveBeenLastCalledWith(0, 123);
});

it.each([true, false])("uses the saved copy ID once without changing the list filters (matches: %s)", (matches) => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const p = props(Array.from({ length: 11 }, (_, i) => experiment("草稿", i + 1)));
  const saveReceiptRef = { current: undefined as SaveReceipt | undefined };
  const { rerender } = render(<Experiments {...p} saveReceiptRef={saveReceiptRef} />);
  const search = screen.getByLabelText("搜索实验");
  fireEvent.change(search, { target: { value: "趋势" } });
  const sort = screen.getByLabelText("实验排序");
  fireEvent.change(sort, { target: { value: "起点最早" } });
  fireEvent.click(screen.getByText("下一页"));
  fireEvent.click(screen.getByText("继续编辑"));
  rerender(<Experiments {...p} saveReceiptRef={saveReceiptRef} active={false} />);
  const copy = experiment("草稿", 12);
  copy.draft.name = matches ? "副本 · 趋势" : "副本 · 新名称";
  saveReceiptRef.current = { id: copy.draft.id, copy: true };
  rerender(<Experiments {...p} saveReceiptRef={saveReceiptRef} items={[p.items[0]!, copy, ...p.items.slice(1)]} />);
  expect(search).toHaveValue("趋势");
  expect(sort).toHaveValue("起点最早");
  expect(screen.getByText(matches ? "1 / 2" : "2 / 2")).toBeInTheDocument();
  if (matches) {
    expect(document.activeElement?.closest("[data-experiment]")).toHaveAttribute("data-experiment", copy.draft.id);
    fireEvent.click(screen.getByText("下一页"));
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
  } else {
    expect(search).toHaveFocus();
    fireEvent.click(screen.getByText("清除筛选"));
    expect(search).toHaveFocus();
  }
  expect(saveReceiptRef.current).toBeUndefined();
  expect(screen.queryByText("回车编辑副本")).toBeNull();
});

it.each([true, false])("mirrors only an offscreen copy confirmation in the focused row (clipped: %s)", async (clipped) => {
  const user = userEvent.setup();
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const copy = experiment("草稿", 2);
  const original = experiment("草稿", 1);
  original.draft.name = copy.draft.name;
  const p = props([original, copy]);
  const saveReceiptRef = { current: { id: copy.draft.id, copy: true } };
  const noticeRef = { current: document.createElement("p") };
  vi.spyOn(noticeRef.current, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, clipped ? -window.innerHeight : 0, 300, 40),
  );
  const list = <Experiments {...p} saveReceiptRef={saveReceiptRef} noticeRef={noticeRef} />;
  const { rerender } = render(list);
  const receipt = screen.queryByText(/^已另存副本，原草稿未修改。 #/);
  if (clipped) {
    expect(receipt).toHaveAttribute("aria-hidden", "true");
    expect(receipt?.closest("article")).toBe(document.activeElement?.closest("article"));
  } else expect(receipt).toBeNull();
  const [target, other] = screen.getAllByRole("button", { name: "继续编辑" });
  expect(target).toHaveFocus();
  const codes = screen.getAllByText(/^#[A-F0-9]{6}$/);
  expect(target).toHaveAccessibleDescription(`刚另存的副本「${copy.draft.name}」 ${codes[0].textContent}`);
  expect(other).toHaveAccessibleDescription(`草稿「${original.draft.name}」 ${codes[1].textContent}`);
  expect(screen.getByText("回车编辑副本").closest("article")).toBe(target.closest("article"));
  expect(scroll).toHaveBeenCalledTimes(1);
  await user.keyboard("{Enter}");
  expect(p.open).toHaveBeenCalledWith(copy);
  fireEvent.change(screen.getByLabelText("搜索实验"), { target: { value: "趋势" } });
  expect(screen.queryByText("回车编辑副本")).toBeNull();
  expect(screen.queryByText(/^已另存副本，原草稿未修改。 #/)).toBeNull();
  rerender(<Experiments {...p} active={false} />);
  rerender(list);
  expect(screen.queryByText(/^已另存副本，原草稿未修改。 #/)).toBeNull();
});

it("shows the confirmed new draft beside its action even without an original list row", async () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(HTMLParagraphElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, -window.innerHeight, 300, 40),
  );
  const existing = experiment("草稿", 2);
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json([existing]))
    .mockImplementationOnce((_, init) => {
      const { draft } = JSON.parse(init.body);
      return Response.json({ ...experiment("草稿", 1), draft: { ...draft, revision: 1 } });
    });
  vi.stubGlobal("fetch", fetch);
  const { container } = render(<ExperimentPanel {...props([])} compose={vi.fn()} reload={vi.fn()} />);
  container.querySelector<HTMLDialogElement>("dialog.sc-exit")!.close = vi.fn();
  fireEvent.click(await screen.findByRole("button", { name: "新建实验" }));
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  const receipt = await screen.findByText(/^草稿已保存。 #/);
  expect(receipt).toHaveAttribute("aria-hidden", "true");
  const row = receipt.closest("article");
  expect(row).toHaveAttribute("data-experiment", JSON.parse(fetch.mock.calls[1]![1].body).draft.id);
  expect(row?.querySelector("button")).toHaveFocus();
  const status = screen.getByText(/草稿已保存，可从/);
  expect(status).toHaveAttribute("role", "status");
  const code = row!.querySelector(".ex-code")!.textContent!;
  expect(status).toHaveTextContent(code);
  expect(receipt).toHaveTextContent(code);
  fireEvent.click(row!.querySelector("button")!);
  expect(screen.queryByText(/^草稿已保存。 #/)).toBeNull();
});

it("keeps failed progress read-only, then returns to the same experiment", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const item = experiment("失败", 1);
  item.failure = "估值价格缺失";
  item.runs.push({
    id: "r1",
    date: "2024-06-17",
    revision: 2,
    cash: "20.55",
    netAsset: "110.99",
    holdings: 1,
  });
  const p = props([item]);
  const { rerender } = render(<Experiments {...p} />);
  fireEvent.click(screen.getByText("查看原因"));
  expect(p.open).toHaveBeenCalledWith(item);
  rerender(<Experiments {...p} current={item} />);
  expect(screen.getByText(/估值价格缺失/)).toBeTruthy();
  expect(screen.getByText(/110.99/)).toBeTruthy();
  expect(p.copy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("返回我的实验"));
  expect(p.back).toHaveBeenCalledOnce();
  rerender(<Experiments {...p} />);
  expect(document.activeElement).toBe(screen.getByText("查看原因"));
});

it("shows only saved balances for completed runs and blocks mismatched dates before copying", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const item = experiment("完成", 3);
  item.draft.groups = ["one", "two"].map((id) => ({
    id,
    version: 2,
    cash: "200",
    fee: "0",
    tax: "0",
    slippage: "0",
  }));
  item.runs = ["one", "two"].map((id, i) => ({
    id,
    date: "2024-06-17",
    revision: 2,
    cash: "20.55",
    netAsset: i ? "222.2222" : "111.1111",
    holdings: 1,
  }));
  const p = props([item]);
  const { rerender } = render(<Experiments {...p} current={item} />);
  expect(screen.getByText("111.1111")).toBeTruthy();
  fireEvent.click(screen.getByText("观察"));
  fireEvent.change(screen.getByLabelText("查看组合"), { target: { value: "1" } });
  expect(screen.getByText("222.2222")).toBeTruthy();
  fireEvent.click(screen.getByText("比较"));
  expect(screen.getByText(/111.1111/)).toBeTruthy();
  expect(screen.getByText(/222.2222/)).toBeTruthy();
  const changed = { ...item, runs: [item.runs[0], { ...item.runs[1], date: "2024-06-18" }] };
  rerender(<Experiments {...p} current={changed} />);
  expect(screen.getByText(/保存日期不同/)).toBeTruthy();
  expect(screen.queryByText(/222.2222/)).toBeNull();
  fireEvent.click(screen.getByText("复制为新实验"));
  expect(p.copy).toHaveBeenCalledWith(changed);
});

it.each(["created", "reopened", "interrupted"])("hands off focus once on creation only (%s)", async (mode) => {
  const user = userEvent.setup();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const item = experiment("未开始", 1);
  const date = "2024-06-14";
  item.draft.groups = [{ id: "甲", version: 1, cash: "100", fee: "0", tax: "0", slippage: "0" }];
  item.runs = [{ id: "甲", date, revision: 0, cash: "100", netAsset: "100", holdings: 0 }];
  item.preview = { window: { start: date, dates: ["2024-06-17"] }, groups: [{ method: {} }] } as Experiment["preview"];
  const fetch = vi.fn().mockResolvedValue(Response.json({
    id: item.draft.id, group: 0, version: 0, common: 0, bars: {}, seen: null,
    progress: [{ date, revision: 0, view: 0 }],
    days: [{ date, revision: 0, book: initialBook("100"), plan: { targets: [], candidates: [] } }],
  }));
  vi.stubGlobal("fetch", fetch);
  const p = props([item]);
  const current = mode === "reopened" ? item : { ...item, createdGroup: 0 };
  render(<Experiments {...p} current={current} />);
  if (mode === "interrupted") fireEvent.pointerDown(document.body);
  const heading = await screen.findByRole("heading", { name: item.draft.name });
  if (mode === "created") {
    expect(heading).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "返回我的实验" })).toHaveFocus();
  } else expect(heading).not.toHaveFocus();
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ id: item.draft.id, action: "open" });
  expect(p.back).not.toHaveBeenCalled();
});

it("keeps identical drafts identifiable across pages, filters, reload and rename", () => {
  const first = experiment("草稿", 1);
  const last = experiment("草稿", 1);
  first.draft.id = "abcdef12-0000-4000-8000-000000123456";
  last.draft.id = "abcdef12-0000-4001-8000-000000123456";
  first.draft.name = "";
  last.draft.name = "未命名实验";
  const p = props([first, ...Array.from({ length: 9 }, () => experiment("草稿", 1)), last]);
  const { unmount } = render(<Experiments {...p} />);
  const code = () => screen.getByText("未命名实验").parentElement!.querySelector(".ex-code")!;
  const a = code().textContent!;
  expect(code()).toHaveClass("ex-duplicate");
  fireEvent.click(screen.getByText("下一页"));
  const b = code().textContent!;
  expect(a).not.toBe(b);
  fireEvent.change(screen.getByLabelText("搜索实验"), { target: { value: "未命名实验" } });
  expect(code()).toHaveClass("ex-duplicate");
  expect(code()).toHaveTextContent(b);
  fireEvent.click(screen.getByText("继续编辑"));
  expect(p.open).toHaveBeenCalledWith(last);
  unmount();
  first.draft.name = "新名称";
  render(<Experiments {...p} items={[last, first]} />);
  expect(code()).not.toHaveClass("ex-duplicate");
  expect(code()).toHaveTextContent(b);
  expect(screen.getByText("新名称").parentElement).toHaveTextContent(a);
});

it("extends colliding codes and searches the complete number without matching a name", () => {
  const a = experiment("草稿", 1);
  const b = experiment("草稿", 1);
  a.draft.id = "abcdef12-271b-4000-8000-000000123456";
  b.draft.id = "abcdef12-4dd0-4000-8000-000000123456";
  const p = props([a, b]);
  const { rerender } = render(<Experiments {...p} />);
  const [first, second] = screen.getAllByText(/^#[A-F0-9]{6}-[A-F0-9]$/);
  expect(first.textContent).not.toBe(second.textContent);
  b.draft.name = first.textContent!;
  rerender(<Experiments {...p} items={[b, a]} />);
  fireEvent.change(screen.getByLabelText("搜索实验"), { target: { value: first.textContent!.toLowerCase() } });
  fireEvent.click(screen.getByText("继续编辑"));
  expect(p.open).toHaveBeenCalledWith(a);
});
