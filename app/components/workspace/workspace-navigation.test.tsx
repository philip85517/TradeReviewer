import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceNavigation } from "./workspace-navigation";

afterEach(cleanup);

it("uses the shared primary-room order and exposes strategy at the narrow breakpoint", () => {
  render(<WorkspaceNavigation current="library" roomRail inert={false} onSelect={vi.fn()} library={true} />);
  const nav = screen.getByRole("navigation", { name: "主导航" });
  const items = Array.from(nav.children);
  expect(items.map(item => item.textContent)).toEqual(["首页", "交易库", "分析", "策略", "数据"]);
  expect(within(nav).getByRole("link", { name: "策略" })).toHaveAttribute("href", "/strategy");
});

it("keeps ordinary clicks guarded by onSelect while modified clicks stay native", () => {
  const onSelect = vi.fn();
  render(<WorkspaceNavigation current="library" roomRail={false} inert={false} onSelect={onSelect} library={true} />);
  const strategy = screen.getByRole("link", { name: "策略" });
  fireEvent.click(strategy, { button: 0 });
  expect(onSelect).toHaveBeenCalledWith("strategy");
  onSelect.mockClear();
  document.addEventListener("click", event => event.preventDefault(), { once: true });
  fireEvent.click(strategy, { button: 0, ctrlKey: true });
  expect(onSelect).not.toHaveBeenCalled();
  expect(strategy).toHaveAttribute("href", "/strategy");
});
