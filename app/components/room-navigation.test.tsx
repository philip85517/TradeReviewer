import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompactRoomNavigation, LinkedRoomRail } from "./room-navigation";

afterEach(cleanup);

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

it("uses the same ordered disclosure for the homepage and preserves its library action", () => {
  const onLibrary = vi.fn();
  render(<CompactRoomNavigation current="home" onLibrary={onLibrary} />);
  const summary = document.querySelector(".room-mobile-nav summary") as HTMLElement;
  fireEvent.click(summary);
  const nav = within(document.querySelector(".room-mobile-nav")!).getByRole("navigation", { name: "主导航" });
  expect(within(nav).getAllByRole("link").map(item => item.textContent)).toEqual(["首页", "分析", "策略", "数据", "设置"]);
  expect(within(nav).getByRole("button", { name: "交易库" })).toBeInTheDocument();
  fireEvent.click(within(nav).getByRole("button", { name: "交易库" }));
  expect(onLibrary).toHaveBeenCalledTimes(1);
  expect(summary).toHaveFocus();
});

it("keeps strategy editing protection and returns focus after Escape", () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<CompactRoomNavigation current="strategy" editing />);
  const details = document.querySelector(".room-mobile-nav") as HTMLDetailsElement;
  const summary = document.querySelector(".room-mobile-nav summary") as HTMLElement;
  fireEvent.click(summary);
  const nav = within(document.querySelector(".room-mobile-nav")!).getByRole("navigation", { name: "主导航" });
  expect(within(nav).getAllByRole("link").map(item => item.textContent)).toEqual(["首页", "交易库", "分析", "策略", "数据", "设置"]);
  fireEvent.click(within(nav).getByRole("link", { name: "首页" }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(details.open).toBe(true);
  fireEvent.keyDown(details, { key: "Escape" });
  expect(details.open).toBe(false);
  expect(summary).toHaveFocus();
  confirm.mockRestore();
});
