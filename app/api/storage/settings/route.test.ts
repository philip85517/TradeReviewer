import { afterEach, describe, expect, it, vi } from "vitest";
const { getSettings, putSettings, openSqliteDatabase } = vi.hoisted(() => ({ getSettings: vi.fn(), putSettings: vi.fn(), openSqliteDatabase: vi.fn() }));
vi.mock("../../../lib/storage/sqlite-store", () => ({ getSqliteStore: vi.fn(() => ({ getSettings, putSettings })) })); vi.mock("../../../../db/sqlite", () => ({ openSqliteDatabase }));
import { GET, PUT } from "./route";
const settings = { version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" };
afterEach(() => vi.clearAllMocks());
describe("storage settings route", () => { it("reads and writes settings", async () => { openSqliteDatabase.mockReturnValue({}); getSettings.mockReturnValue(settings); expect((await GET()).headers.get("cache-control")).toBe("no-store"); expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify(settings) }))).status).toBe(200); }); it("rejects malformed settings", async () => { expect((await PUT(new Request("http://localhost", { method: "PUT", body: "{}" }))).status).toBe(400); }); });

it("saves red-green without changing non-chart settings and rejects invalid schemes", async () => {
  const chart = { ...settings, colorScheme: "red-green" };
  const send = (colorScheme: unknown) => PUT(new Request("http://localhost", {
    method: "PUT",
    body: JSON.stringify({ ...chart, colorScheme, unrelated: "not a chart setting" }),
  }));
  expect((await send(chart.colorScheme)).status).toBe(200);
  expect(putSettings).toHaveBeenCalledWith(chart);
  expect((await send(["red-green"])).status).toBe(400);
  expect((await send("unknown")).status).toBe(400);
  expect(putSettings).toHaveBeenCalledTimes(1);
});
