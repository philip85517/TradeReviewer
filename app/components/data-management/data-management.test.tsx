import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import {
  EMPTY_GLOBAL_MARKET_REFRESH,
  type GlobalMarketRefreshState,
} from "../global-market-refresh";
import { DataManagement } from "./data-management";
import { SettingsPage } from "./settings-page";

afterEach(cleanup);

const retainedInstrument: StoredInstrument = {
  id: "US:RETAINED",
  symbol: "RETAINED",
  name: "保留标的",
  market: "US",
  currency: "USD",
};

function renderPage(overrides: Partial<ComponentProps<typeof DataManagement>> = {}) {
  const props: ComponentProps<typeof DataManagement> = {
    importActions: {
      disabled: false,
      onFile: vi.fn(),
      onScreenshot: vi.fn(),
      onTradingView: vi.fn(),
    },
    marketRefresh: propsForRefresh(),
    retainedInstruments: [retainedInstrument],
    activeInstrumentIds: [],
    onOpenDataCheck: vi.fn(),
    ...overrides,
  };
  return { ...render(<DataManagement {...props} />), props };
}

function renderSettings(overrides: Partial<ComponentProps<typeof SettingsPage>> = {}) {
  const props: ComponentProps<typeof SettingsPage> = {
    instrumentCount: 2,
    ...overrides,
  };
  return { ...render(<SettingsPage {...props} />), props };
}

describe("DataManagement", () => {
  it("places the four data tabs and shared tools in the page header", () => {
    renderPage({
      unifiedHeader: true,
      scopeControls: <div data-testid="shared-scope-controls">共享范围</div>,
      scopeTools: <div data-testid="shared-search">搜索</div>,
      globalTools: <div data-testid="shared-tools">工具</div>,
    });

    expect(screen.getByRole("heading", { name: "数据" })).toBeInTheDocument();
    expect(screen.getByText("行情、导入与数据健康")).toBeInTheDocument();
    expect(screen.getByText("全部已导入标的 · 不受账户筛选影响")).toBeInTheDocument();
    expect(screen.queryByTestId("shared-scope-controls")).not.toBeInTheDocument();
    expect(screen.getByTestId("shared-search")).toBeInTheDocument();
    expect(screen.getByTestId("shared-tools")).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "数据管理分组" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByRole("tab", { name: "账户与计价" })).not.toBeInTheDocument();
  });

  it("shows shared scope only on health, where it affects the result", async () => {
    const user = userEvent.setup();
    renderPage({
      unifiedHeader: true,
      scopeControls: (
        <div className="library-scope-controls">
          <label data-scope-field="nature">性质<select aria-label="交易性质"><option>实盘</option></select></label>
          <label data-scope-field="account">账户<select aria-label="共享账户"><option>全部账户</option></select></label>
          <label data-scope-field="currency">计价<select aria-label="报告计价"><option>原币</option></select></label>
        </div>
      ),
    });

    expect(screen.queryByRole("combobox", { name: "共享账户" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getByRole("combobox", { name: "共享账户" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "导入与记录" }));
    expect(screen.queryByRole("combobox", { name: "共享账户" })).not.toBeInTheDocument();
    expect(screen.getByText("全部导入批次 · 不受账户筛选影响")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "交易库索引" }));
    expect(screen.queryByRole("combobox", { name: "共享账户" })).not.toBeInTheDocument();
    expect(screen.getByText("实盘 · 全部账户 · 已导入交易")).toBeInTheDocument();
  });

  it("mounts only the active panel and switches without writing business data", async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();

    renderPage({
      marketRefresh: { ...propsForRefresh(), instrumentCount: 0 },
      onTabChange,
      qualitySlot: <output aria-label="数据健康内容">数据健康明细内容</output>,
    });

    expect(screen.getByRole("tab", { name: "导入与记录" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "导入与记录" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "数据健康" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "导入交易数据" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "数据健康明细" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "数据健康" }));

    expect(onTabChange).toHaveBeenCalledWith("quality");
    expect(screen.getByRole("tab", { name: "数据健康" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "数据健康" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "导入与记录" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "数据健康明细" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "导入交易数据" })).not.toBeInTheDocument();
  });

  it("moves the four data tabs with arrow, Home, and End keys", async () => {
    const user = userEvent.setup();
    renderPage();

    const importTab = screen.getByRole("tab", { name: "导入与记录" });
    const qualityTab = screen.getByRole("tab", { name: "数据健康" });
    importTab.focus();

    await user.keyboard("{ArrowRight}");
    expect(qualityTab).toHaveFocus();
    expect(qualityTab).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "导入交易数据" })).not.toBeInTheDocument();

    await user.keyboard("{ArrowLeft}");
    expect(importTab).toHaveFocus();
    expect(importTab).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "交易库索引" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "行情维护" })).toHaveFocus();
  });

  it("restores the market queue query, selection, raw disclosure, and tab focus", async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderPage({
      qualitySlot: <output aria-label="数据健康内容">数据健康明细内容</output>,
      marketRefresh: {
        ...propsForRefresh(),
        state: {
          ...EMPTY_GLOBAL_MARKET_REFRESH,
          total: 3,
          processed: 3,
          failed: 3,
          retryable: 3,
          failureDetails: ["002610", "600000", "000001"].map(symbol => ({
            instrumentId: `CN:${symbol}`,
            symbol,
            market: "CN",
            requestedAt: "2026-12-25T09:00:00.000Z",
            intervals: [{ interval: "1D" as const, status: "error" as const, reason: `${symbol} 原文 ${"长文本".repeat(90)}` }],
          })),
        },
      },
    });

    await user.click(screen.getByText("查看待重试明细（3 个标的）"));
    const search = screen.getByRole("searchbox", { name: "按代码查找待重试明细" });
    await user.type(search, "002610");
    await user.click(screen.getByRole("option", { name: /^002610/ }));
    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    await user.click(screen.getByRole("tab", { name: "行情维护" }));

    expect(screen.getByRole("tab", { name: "行情维护" })).toHaveFocus();
    expect(screen.getByRole("searchbox", { name: "按代码查找待重试明细" })).toHaveValue("002610");
    expect(screen.getByRole("option", { name: /^002610/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("查看 002610 的完整原文")).toBeVisible();

    const raw = () => screen.getByText("查看 002610 的完整原文").closest("details")!;
    expect(raw()).toHaveTextContent("CN:002610");
    await user.click(raw().querySelector("summary")!);
    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    await user.click(screen.getByRole("tab", { name: "行情维护" }));
    expect(raw().open).toBe(false);
    await user.click(screen.getByRole("button", { name: "清空待重试明细筛选" }));
    const running = { ...props.marketRefresh, state: { ...props.marketRefresh.state!, running: true } };
    rerender(<DataManagement {...props} marketRefresh={running} />);
    rerender(<DataManagement {...props} />);
    await user.click(screen.getByText("查看待重试明细（3 个标的）"));
    expect(screen.getByRole("searchbox", { name: "按代码查找待重试明细" })).toHaveValue("");
  });

  it("restores a matching quality disclosure and issue-list position without reviving a changed row", async () => {
    const user = userEvent.setup();
    const qualitySlot = (
      <section aria-label="数据质量明细" data-quality-panel>
        <article aria-label="交易盈亏可信度" data-quality-dimension="transaction">
          <details data-quality-detail="transaction"><summary>交易盈亏可信度详情</summary><p>原因</p></details>
          <ul data-quality-issue-list data-quality-dimension="transaction">{Array.from({ length: 25 }, (_, index) => <li key={index} data-quality-row-key={`transaction:${index}`}>回合 {index + 1} · {index === 18 ? "588000" : ""}</li>)}</ul>
        </article>
        {(["holdings", "historical", "fx"] as const).map(dimension => (
          <article key={dimension} aria-label={dimension} data-quality-dimension={dimension}>
            <details data-quality-detail={dimension}><summary>查看原因与受影响对象</summary><p>原因</p></details>
          </article>
        ))}
      </section>
    );
    const { rerender, props } = renderPage({ qualitySlot, resumeScopeKey: "same-scope" });

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    const details = screen.getByText("交易盈亏可信度详情");
    await user.click(details);
    const list = document.querySelector<HTMLElement>("[data-quality-issue-list]")!;
    list.scrollTop = 148;
    // A quality card can ask the workspace to switch tabs directly.
    rerender(<DataManagement {...props} activeTab="import" />);
    rerender(<DataManagement {...props} activeTab="quality" />);

    expect(screen.getByText("交易盈亏可信度详情").closest("details")).toHaveAttribute("open");
    expect(screen.getAllByText("查看原因与受影响对象").filter(summary => summary.closest("details")?.open)).toHaveLength(0);
    expect(document.querySelector<HTMLElement>("[data-quality-issue-list]")?.scrollTop).toBe(148);
  });

  it("unmounts quality drafts when leaving the quality panel", async () => {
    const user = userEvent.setup();
    renderPage({
      qualitySlot: (
        <label>
          质量草稿
          <input aria-label="质量草稿" defaultValue="未提交草稿" />
        </label>
      ),
    });

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    const draft = screen.getByRole("textbox", { name: "质量草稿" });
    await user.clear(draft);
    await user.type(draft, "离开后应卸载");
    await user.click(screen.getByRole("tab", { name: "导入与记录" }));
    expect(screen.queryByRole("textbox", { name: "质量草稿" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getByRole("textbox", { name: "质量草稿" })).toHaveValue("未提交草稿");
  });

  it("supports a controlled active data tab without changing it locally", async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();

    renderPage({
      activeTab: "quality",
      onTabChange,
      qualitySlot: <output aria-label="数据健康内容">数据健康明细内容</output>,
    });

    expect(screen.getByRole("tabpanel", { name: "数据健康" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "导入与记录" }));
    expect(onTabChange).toHaveBeenCalledWith("import");
    expect(screen.getByRole("tabpanel", { name: "数据健康" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "导入与记录" })).not.toBeInTheDocument();
  });

  it("keeps import notifications on the data page", async () => {
    const user = userEvent.setup();
    const onDismissNotice = vi.fn();
    renderPage({ importError: "导入失败，请重试", onDismissNotice });

    expect(screen.getByRole("alert", { name: "数据管理提示" })).toHaveTextContent("导入失败，请重试");
    await user.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(onDismissNotice).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getByRole("alert", { name: "数据管理提示" })).toBeInTheDocument();
  });

  it("groups import, market refresh, and retained-data problems under the data page", async () => {
    const user = userEvent.setup();
    const { props } = renderPage();

    expect(screen.getByRole("region", { name: "数据管理" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更新全部数据" }));
    expect(props.marketRefresh.onRefresh).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("tab", { name: "导入与记录" }));
    await user.click(screen.getByRole("button", { name: "导入新文件或截图" }));
    await user.click(screen.getByRole("menuitem", { name: "导入记录 · PDF / Excel" }));
    expect(props.importActions.onFile).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getByRole("region", { name: "待检查问题" })).toBeVisible();
    await user.click(screen.getByText("查看已无成交股票的保留记录"));
    await user.click(screen.getByRole("button", { name: "保留标的（RETAINED）数据记录" }));
    expect(props.onOpenDataCheck).toHaveBeenCalledWith(retainedInstrument.id);
  });

  it("renders quality details in the active data panel", async () => {
    const user = userEvent.setup();
    renderPage({ qualitySlot: <output aria-label="数据健康内容">数据健康明细内容</output> });

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getByRole("region", { name: "数据健康明细" })).toBeVisible();
    expect(screen.getByLabelText("数据健康内容")).toHaveTextContent("数据健康明细内容");
  });

  it("keeps one quality heading when the injected panel provides its own details heading", async () => {
    const user = userEvent.setup();
    renderPage({
      qualitySlot: (
        <section aria-label="数据健康明细">
          <h2>数据健康明细</h2>
          <p>质量内容</p>
        </section>
      ),
    });

    await user.click(screen.getByRole("tab", { name: "数据健康" }));
    expect(screen.getAllByRole("heading", { name: "数据健康明细" })).toHaveLength(1);
  });

  it("keeps refresh controls available for cancellation", async () => {
    const user = userEvent.setup();
    const state: GlobalMarketRefreshState = {
      ...EMPTY_GLOBAL_MARKET_REFRESH,
      running: true,
      total: 1,
      processed: 0,
      active: 1,
    };
    const { props } = renderPage({ marketRefresh: { ...propsForRefresh(), state } });

    await user.click(screen.getByRole("button", { name: "取消全部行情更新" }));
    expect(props.marketRefresh.onCancel).toHaveBeenCalledOnce();
  });
});

describe("SettingsPage", () => {
  it("uses the unified settings header without cross-page tabs", () => {
    renderSettings({
      scopeControls: <div data-testid="shared-scope-controls">共享范围</div>,
      scopeTools: <div data-testid="shared-search">搜索</div>,
      globalTools: <div data-testid="shared-tools">工具</div>,
    });

    expect(screen.getByRole("region", { name: "设置" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "设置" })).toBeInTheDocument();
    expect(screen.getByText("账户与计价")).toBeInTheDocument();
    expect(screen.getByText("2 个已导入标的")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByTestId("shared-scope-controls")).toBeInTheDocument();
    expect(screen.getByTestId("shared-search")).toBeInTheDocument();
    expect(screen.getByTestId("shared-tools")).toBeInTheDocument();
  });

  it("renders the four settings cards in the approved order", () => {
    renderSettings({
      accountMigrationSlot: <output aria-label="迁移内容">只读迁移预览</output>,
      principalSlot: <output aria-label="本金内容">本金表单</output>,
      fxSlot: <output aria-label="汇率内容">汇率表单</output>,
      cashSlot: <output aria-label="现金内容">现金表单</output>,
    });

    const cards = [
      screen.getByRole("region", { name: "本金与参考收益率配置" }),
      screen.getByRole("region", { name: "汇率" }),
      screen.getByRole("region", { name: "现金基准" }),
      screen.getByRole("region", { name: "TradingView 账户迁移预览" }),
    ];
    expect(cards[0].compareDocumentPosition(cards[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cards[1].compareDocumentPosition(cards[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cards[2].compareDocumentPosition(cards[3]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText("迁移内容")).toHaveTextContent("只读迁移预览");
    expect(screen.getByRole("heading", { name: "TradingView 账户迁移预览" })).toBeVisible();
    expect(screen.getByText("预览和回退预检只读；确认提交才写入归并记录")).toBeVisible();
    expect(screen.getByLabelText("本金内容")).toHaveTextContent("本金表单");
    expect(screen.getByLabelText("汇率内容")).toHaveTextContent("汇率表单");
    expect(screen.getByLabelText("现金内容")).toHaveTextContent("现金表单");
  });

  it("provides explicit empty states for absent settings slots", () => {
    renderSettings();

    expect(screen.getByText("暂无本金配置。")).toBeVisible();
    expect(screen.getByText("暂无汇率配置。")).toBeVisible();
    expect(screen.getByText("暂无现金基准配置。")).toBeVisible();
    expect(screen.queryByRole("region", { name: "TradingView 账户迁移预览" })).not.toBeInTheDocument();
  });
});

function propsForRefresh(): ComponentProps<typeof DataManagement>["marketRefresh"] {
  return {
    instrumentCount: 1,
    state: EMPTY_GLOBAL_MARKET_REFRESH,
    onRefresh: vi.fn(),
    onCancel: vi.fn(),
    onRetryFailed: vi.fn(),
    onRecoverUnfinished: vi.fn(),
  };
}
