import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { LinkedRoomRail } from "./room-navigation";

it("keeps strategy available in the homepage rail with the primary-room order", () => {
  render(<LinkedRoomRail current="home" onLibrary={() => undefined} />);
  const nav = screen.getByRole("navigation", { name: "主导航" });
  const items = within(nav).getAllByRole("link");
  expect(items.map(item => item.textContent)).toEqual(["TR", "首页", "分析", "策略", "数据", "设置"]);
  expect(within(nav).getByRole("link", { name: "策略" })).toHaveAttribute("href", "/strategy");
  expect(within(nav).queryByRole("button", { name: /策略/ })).not.toBeInTheDocument();
});

it("keeps strategy as a native link in the simulation rail", () => {
  render(<LinkedRoomRail current="simulation" homeHref="/home" />);
  const rail = screen.getByRole("complementary", { name: "主导航" });
  expect(within(rail).getByRole("link", { name: "策略" })).toHaveAttribute("href", "/strategy");
});
