import "server-only";

import { statSync } from "node:fs";
import { openReadonlySqliteDatabase } from "../../../db/sqlite";
import { resolveRuntimeConfig } from "../../../scripts/runtime-config.mjs";
import {
  CHART_COLOR_SCHEMES,
  DEFAULT_CHART_SETTINGS,
  type ChartSettings,
} from "../../lib/storage/chart-settings-contract";

// This is the SQLite key written by SettingsRepo.putSettings. It is
// intentionally distinct from COLOR_SCHEME_HINT_KEY, which is browser-only.
const COLOR_SCHEME_SETTING_KEY = "colorScheme";
const READ_BUSY_TIMEOUT_MS = 0;

type CachedColorSchemeConnection = {
  path: string;
  dev: bigint;
  ino: bigint;
  database: ReturnType<typeof openReadonlySqliteDatabase>;
};

let cachedConnection: CachedColorSchemeConnection | undefined;

function isColorScheme(value: unknown): value is ChartSettings["colorScheme"] {
  return typeof value === "string" && CHART_COLOR_SCHEMES.includes(value as ChartSettings["colorScheme"]);
}

function releaseCachedConnection() {
  const previous = cachedConnection;
  cachedConnection = undefined;
  try {
    previous?.database.close();
  } catch {
    // Cleanup is best-effort; the next read will open a fresh connection.
  }
}

function currentReadConnection() {
  const path = resolveRuntimeConfig().databasePath;
  const file = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (!file) {
    releaseCachedConnection();
    return undefined;
  }
  if (
    cachedConnection?.path === path &&
    cachedConnection.dev === file.dev &&
    cachedConnection.ino === file.ino
  ) {
    return cachedConnection.database;
  }

  releaseCachedConnection();
  const database = openReadonlySqliteDatabase(path);
  cachedConnection = { path, dev: file.dev, ino: file.ino, database };
  database.exec(`pragma busy_timeout = ${READ_BUSY_TIMEOUT_MS}`);
  return database;
}

/** Read one persisted color-scheme row through an inode-checked read connection. */
export function readServerColorScheme(): ChartSettings["colorScheme"] | undefined {
  let serialized: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const database = currentReadConnection();
      if (!database) return undefined;
      const row = database
        .prepare("SELECT value_json FROM app_settings WHERE key = ? LIMIT 1")
        .get(COLOR_SCHEME_SETTING_KEY);
      serialized = row?.value_json;
      break;
    } catch {
      releaseCachedConnection();
      if (attempt === 1) return undefined;
    }
  }

  if (typeof serialized !== "string") return DEFAULT_CHART_SETTINGS.colorScheme;
  try {
    const value: unknown = JSON.parse(serialized);
    return isColorScheme(value) ? value : DEFAULT_CHART_SETTINGS.colorScheme;
  } catch {
    return DEFAULT_CHART_SETTINGS.colorScheme;
  }
}
