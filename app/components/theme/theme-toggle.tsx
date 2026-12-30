"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import {
  DEFAULT_THEME,
  subscribeToTheme,
  themeFromDocument,
  toggleTheme,
} from "./theme";

export type ThemeToggleProps = {
  className?: string;
  showLabel?: boolean;
};

/** A compact, keyboard-native control for the document theme. */
export function ThemeToggle({ className, showLabel = false }: ThemeToggleProps) {
  const theme = useSyncExternalStore(subscribeToTheme, themeFromDocument, () => DEFAULT_THEME);
  const nextThemeLabel = theme === "dark" ? "浅色" : "深色";
  const label = `切换到${nextThemeLabel}模式`;
  const classes = ["theme-toggle", className].filter(Boolean).join(" ");

  return (
    <button
      type="button"
      className={classes}
      aria-label={label}
      title={label}
      onClick={toggleTheme}
    >
      <Sun className="theme-sun" size={18} aria-hidden="true" />
      <Moon className="theme-moon" size={18} aria-hidden="true" />
      {showLabel ? <span>{label}</span> : null}
    </button>
  );
}
