import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeToggle } from "./theme-toggle";
import {
  DEFAULT_THEME,
  THEME_BOOT_SCRIPT,
  THEME_STORAGE_KEY,
  themeFromDocument,
} from "./theme";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  localStorage.clear();
});

beforeEach(() => {
  document.documentElement.dataset.theme = DEFAULT_THEME;
});

describe("theme contract", () => {
  it("boots to dark and only accepts the persisted light/dark values", () => {
    const boot = new Function(THEME_BOOT_SCRIPT);
    for (const stored of ["light", "unknown", "light", "dark"]) {
      localStorage.setItem(THEME_STORAGE_KEY, stored);
      boot();
      expect(themeFromDocument()).toBe(stored === "light" ? "light" : "dark");
    }
  });

  it("keeps the page switchable when persistence is unavailable", async () => {
    const user = userEvent.setup();
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    render(<ThemeToggle />);
    await user.click(screen.getByRole("button"));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("updates all mounted instances and supports keyboard activation", async () => {
    const user = userEvent.setup();
    render(<><ThemeToggle /><ThemeToggle showLabel /></>);
    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveAttribute("aria-label", "切换到浅色模式");
    expect(buttons[0]).toHaveAttribute("title", "切换到浅色模式");
    expect(buttons[0]).toHaveClass("theme-toggle");
    expect(buttons[1]).toHaveTextContent("切换到浅色模式");
    expect(buttons[0].querySelector(".theme-sun")).toBeInTheDocument();
    expect(buttons[0].querySelector(".theme-moon")).toBeInTheDocument();

    buttons[0].focus();
    await user.keyboard("{Enter}");
    expect(document.documentElement.dataset.theme).toBe("light");

    await user.click(buttons[1]);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(buttons[0]).toHaveAttribute("aria-label", "切换到浅色模式");
    expect(buttons[1]).toHaveTextContent("切换到浅色模式");
  });

  it("applies a cross-tab storage event without writing it back", () => {
    render(<ThemeToggle />);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", {
        key: THEME_STORAGE_KEY,
        newValue: "light",
      }));
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(screen.getByRole("button")).toHaveAttribute("aria-label", "切换到深色模式");

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("button")).toHaveAttribute("aria-label", "切换到浅色模式");
  });
});
