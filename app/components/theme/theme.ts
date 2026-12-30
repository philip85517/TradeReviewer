export const THEME_STORAGE_KEY = "tradereview.theme";
const THEME_CHANGE_EVENT = "tradereview:theme-change";
export const DEFAULT_THEME = "dark";
type Theme = "dark" | "light";

// The server renders dark. Restore the preference before the first paint.
export const THEME_BOOT_SCRIPT = `try {
  document.documentElement.dataset.theme = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}) === "light" ? "light" : "${DEFAULT_THEME}";
} catch {}`;

export function themeFromDocument(): Theme {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "light"
    ? "light" : DEFAULT_THEME;
}

function setDocumentTheme(theme: Theme) {
  if (themeFromDocument() === theme) return;
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function toggleTheme() {
  const next = themeFromDocument() === "dark" ? "light" : "dark";
  setDocumentTheme(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Keep the current document switchable if storage is blocked.
  }
}

export function subscribeToTheme(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    setDocumentTheme(event.newValue === "light" ? "light" : DEFAULT_THEME);
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_CHANGE_EVENT, listener);
  };
}
