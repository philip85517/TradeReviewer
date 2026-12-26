import { afterEach, describe, expect, it, vi } from "vitest";

const ISOLATED_DB_PATH = `${process.cwd()}/.data/mock-color-scheme.sqlite`;
let testInode = BigInt(1);
const { openReadonlySqliteDatabase, resolveRuntimeConfig, statSync } = vi.hoisted(() => ({
  openReadonlySqliteDatabase: vi.fn(),
  resolveRuntimeConfig: vi.fn(() => ({ databasePath: `${process.cwd()}/.data/mock-color-scheme.sqlite` })),
  statSync: vi.fn((): { dev: bigint; ino: bigint } | undefined => ({ dev: BigInt(1), ino: BigInt(1) })),
}));

vi.mock("node:fs", () => ({ statSync, default: { statSync } }));
vi.mock("../../../db/sqlite", () => ({ openReadonlySqliteDatabase }));
vi.mock("../../../scripts/runtime-config.mjs", () => ({ resolveRuntimeConfig }));

import { readServerColorScheme } from "./color-scheme-server";

type FakeDatabase = {
  exec: ReturnType<typeof vi.fn>;
  prepare: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function databaseFor(row: unknown, getError?: Error): FakeDatabase {
  const database: FakeDatabase = {
    exec: vi.fn(),
    prepare: vi.fn(() => ({ get: vi.fn(() => {
      if (getError) throw getError;
      return row;
    }) })),
    close: vi.fn(),
  };
  openReadonlySqliteDatabase.mockReturnValueOnce(database);
  return database;
}

afterEach(() => {
  vi.clearAllMocks();
  testInode += BigInt(2);
  statSync.mockReturnValue({ dev: BigInt(1), ino: testInode });
  resolveRuntimeConfig.mockReturnValue({ databasePath: ISOLATED_DB_PATH });
});

describe("readServerColorScheme", () => {
  it("reads one validated row through a reused inode-checked read-only connection", () => {
    const database = databaseFor({ value_json: JSON.stringify("red-green") });

    expect(readServerColorScheme()).toBe("red-green");
    expect(readServerColorScheme()).toBe("red-green");
    expect(resolveRuntimeConfig).toHaveBeenCalledTimes(2);
    expect(statSync).toHaveBeenCalledTimes(2);
    expect(openReadonlySqliteDatabase).toHaveBeenCalledWith(ISOLATED_DB_PATH);
    expect(openReadonlySqliteDatabase).toHaveBeenCalledTimes(1);
    expect(database.exec).toHaveBeenCalledWith("pragma busy_timeout = 0");
    expect(database.prepare).toHaveBeenCalledTimes(2);
    expect(database.prepare.mock.results[0].value.get).toHaveBeenCalledWith("colorScheme");
    expect(database.close).not.toHaveBeenCalled();
  });

  it("closes the old inode connection before reading a replaced file", () => {
    const first = databaseFor({ value_json: JSON.stringify("green-red") });
    const second = databaseFor({ value_json: JSON.stringify("blue-orange") });

    expect(readServerColorScheme()).toBe("green-red");
    statSync.mockReturnValue({ dev: BigInt(1), ino: testInode + BigInt(1) });
    expect(readServerColorScheme()).toBe("blue-orange");
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
    expect(openReadonlySqliteDatabase).toHaveBeenCalledTimes(2);
  });

  it("releases a failed query and retries once on a fresh connection", () => {
    const failed = databaseFor(undefined, new Error("stale handle"));
    const recovered = databaseFor({ value_json: JSON.stringify("red-green") });

    expect(readServerColorScheme()).toBe("red-green");
    expect(failed.close).toHaveBeenCalledTimes(1);
    expect(recovered.close).not.toHaveBeenCalled();
    expect(openReadonlySqliteDatabase).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["missing row", undefined],
    ["invalid enum", { value_json: JSON.stringify("magenta") }],
    ["invalid JSON", { value_json: "not-json" }],
  ])("falls back to the actual default for %s without leaking settings", (_label, row) => {
    const database = databaseFor(row);

    expect(readServerColorScheme()).toBe("teal-red");
    expect(database.prepare).toHaveBeenCalledTimes(1);
  });

  it("leaves the server value unset when the database is unavailable", () => {
    statSync.mockReturnValue(undefined);

    expect(readServerColorScheme()).toBeUndefined();
    expect(openReadonlySqliteDatabase).not.toHaveBeenCalled();
  });
});
