import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ImportHistoryDialog } from "./import-history-dialog";
import { ImportManagementDrawer } from "./import-management-drawer";

describe("ImportManagementDrawer", () => {
  it("exposes a modal entry point and preserves child import controls", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <ImportManagementDrawer onClose={onClose}>
        <label>
          导入交易记录
          <input aria-label="导入交易记录" type="file" />
        </label>
      </ImportManagementDrawer>,
    );

    expect(
      screen.getByRole("dialog", { name: "导入与数据管理" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("导入交易记录")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "关闭导入与数据管理" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

it("returns to the history trigger before dismissing the management drawer", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const { rerender } = render(
    <ImportManagementDrawer onClose={close}><button>查看导入记录</button></ImportManagementDrawer>,
  );
  const history = screen.getByRole("button", { name: "查看导入记录" });
  await user.click(history);
  const dismissHistory = vi.fn();
  rerender(<>
    <ImportManagementDrawer onClose={close}><button>查看导入记录</button></ImportManagementDrawer>
    <ImportHistoryDialog entries={[]} onClose={dismissHistory} />
  </>);
  const dismiss = screen.getByRole("button", { name: "关闭导入记录" });
  await user.tab();
  expect(dismiss).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(dismissHistory).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  rerender(<ImportManagementDrawer onClose={close}><button>查看导入记录</button></ImportManagementDrawer>);
  expect(history).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(close).toHaveBeenCalledOnce();
});
