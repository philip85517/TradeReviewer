import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ImportHistoryDialog } from "./import-history-dialog";

afterEach(cleanup);

it("keeps missing legacy audit counts unknown while preserving recorded zero", () => {
  const entry = JSON.parse(JSON.stringify({
    id: "legacy-counts", fileName: "public-fictional.pdf", sourceLabel: "历史导入",
    importedAt: "2026-11-18T00:00:00Z", tradeCount: 8, instrumentCount: 1,
    excludedInstrumentCount: 0,
  }));
  render(<ImportHistoryDialog entries={[entry]} onClose={vi.fn()} />);
  const details = screen.getByRole("complementary", { name: "选中导入证据详情" });
  expect(within(details).getByText("排除 — 笔记录 / 0 个标的。")).toBeInTheDocument();
  expect(within(details).getByText(/重复 — 笔；未识别标的 — 个/)).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "— / —" })).toBeInTheDocument();
});

function entry(id: string, fileName: string) {
  return {
    id,
    fileName,
    sourceLabel: "历史导入",
    importedAt: id === "first" ? "2026-11-18T00:00:00Z" : "2026-11-19T00:00:00Z",
    tradeCount: 8,
    instrumentCount: 1,
    excludedInstrumentCount: 0,
    excludedRecordCount: 0,
    duplicateTradeCount: 0,
    unresolvedInstrumentCount: 0,
  };
}

it("keeps selection and expanded original-name evidence scoped to the active row", () => {
  render(<ImportHistoryDialog entries={[entry("first", "account-1111.csv"), entry("second", "account-2222.csv")]} onClose={vi.fn()} />);

  const rows = screen.getAllByRole("row").slice(1);
  const firstRow = rows.find(row => row.textContent?.includes("••••1111.csv"));
  const secondRow = rows.find(row => row.textContent?.includes("••••2222.csv"));
  expect(firstRow).toHaveAttribute("aria-selected", "true");
  fireEvent.click(secondRow!);
  expect(firstRow).toHaveAttribute("aria-selected", "false");
  expect(secondRow).toHaveAttribute("aria-selected", "true");

  const details = screen.getByRole("complementary", { name: "选中导入证据详情" });
  expect(within(details).getByText("account-••••2222.csv · 2026年11月19日")).toBeInTheDocument();
  const originalName = within(details).getByText("查看原文件名（本地核对）");
  fireEvent.click(originalName);
  expect(within(details).getByText("account-2222.csv")).toBeInTheDocument();
  expect(screen.queryByText("account-1111.csv")).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain("first");
  expect(document.body.textContent).not.toContain("second");
});

it("includes the evidence summary in the modal keyboard loop", () => {
  render(<ImportHistoryDialog entries={[entry("first", "account-1111.csv")]} onClose={vi.fn()} />);
  const dialog = screen.getByRole("dialog");
  const summary = screen.getByText("查看原文件名（本地核对）");
  expect(summary).toHaveAttribute("tabindex", "0");

  const focusables = within(dialog).getAllByRole("button");
  expect(focusables.length).toBeGreaterThan(1);
  summary.focus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(document.activeElement).toBe(focusables[0]);
});
