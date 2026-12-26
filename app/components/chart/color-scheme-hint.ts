import { CHART_COLOR_SCHEMES, type ChartSettings } from "../../lib/storage/chart-settings-contract";

export const COLOR_SCHEME_HINT_KEY = "tradereview:color-scheme";

// Static script before first paint. Never interpolate a stored value into HTML.
export const COLOR_SCHEME_BOOT_SCRIPT = `try {
  // The server-rendered value is authoritative. Only use the local hint when
  // a static/error shell did not receive one from SQLite.
  if (!document.documentElement.dataset.colorScheme) {
    const scheme = localStorage.getItem(${JSON.stringify(COLOR_SCHEME_HINT_KEY)});
    if (${JSON.stringify(CHART_COLOR_SCHEMES)}.includes(scheme)) {
      document.documentElement.dataset.colorScheme = scheme;
    }
  }
} catch {}`;

// This is a paint hint only. SQLite remains authoritative for chart settings.
export function rememberColorScheme(settings: ChartSettings) {
  try {
    // Do not emit an event for an unchanged hint; otherwise a cross-tab
    // authoritative reread would echo forever.
    if (window.localStorage.getItem(COLOR_SCHEME_HINT_KEY) !== settings.colorScheme) {
      window.localStorage.setItem(COLOR_SCHEME_HINT_KEY, settings.colorScheme);
    }
  } catch {
    // Storage may be disabled or full. The live document still has the setting.
  }
}
