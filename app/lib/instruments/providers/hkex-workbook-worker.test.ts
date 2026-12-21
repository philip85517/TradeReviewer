import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { workbookRows } from "./hkex-workbook-worker";

const original = process.getBuiltinModule;
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
function stubWorker(event: "error" | "exit" | "timeout") {
  const terminate = vi.fn(async () => 0);
  class Worker extends EventEmitter {
    constructor() { super(); if (event !== "timeout") queueMicrotask(() => this.emit(event, event === "error" ? new Error("worker failed") : 1)); }
    terminate = terminate;
  }
  vi.spyOn(process, "getBuiltinModule").mockImplementation((name: string) => name === "node:worker_threads" ? { Worker } : name === "node:module" ? { createRequire: () => ({ resolve: () => "xlsx" }) } : original(name));
  return terminate;
}
for (const event of ["error", "exit", "timeout"] as const) {
  it(`rejects and terminates on worker ${event}`, async () => {
    if (event === "timeout") vi.useFakeTimers();
    const terminate = stubWorker(event);
    const result = workbookRows(new ArrayBuffer(0), []);
    const rejection = expect(result).rejects.toThrow();
    if (event === "timeout") await vi.advanceTimersByTimeAsync(12000);
    await rejection;
    expect(terminate).toHaveBeenCalledTimes(1);
  });
}
it("falls back when a process shim lacks native worker capability", async () => {
  vi.spyOn(process, "getBuiltinModule").mockImplementation(() => undefined);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Title"], ["Stock Code", "Name of ETP"], ["2800", "Tracker"]]), "test");
  const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  await expect(workbookRows(bytes, ["Stock Code", "Name of ETP"])).resolves.toEqual([{ "Stock Code": "2800", "Name of ETP": "Tracker" }]);
});
it("reports missing securities headers both natively and with an unsupported loader", async () => {
  const bytes = new TextEncoder().encode("Stock Code,Name of Securities\n700,Example\n").buffer;
  const headers = ["Stock Code", "Name of Securities"];
  const lookup = vi.spyOn(process, "getBuiltinModule");
  await expect(workbookRows(bytes, headers)).resolves.toEqual([{ "Stock Code": 700, "Name of Securities": "Example" }]);
  expect(lookup).toHaveBeenCalledWith("node:worker_threads");
  await expect(workbookRows(bytes, ["Missing"])).rejects.toThrow(/^Error: missing headers$/);
  lookup.mockImplementation(() => { throw new Error("unsupported builtin"); });
  await expect(workbookRows(bytes, headers)).resolves.toEqual([{ "Stock Code": 700, "Name of Securities": "Example" }]);
  await expect(workbookRows(bytes, ["Missing"])).rejects.toThrow("missing headers");
});
it("matches the frozen worksheet conversion when launched outside the project", async () => {
  vi.spyOn(process, "cwd").mockReturnValue(tmpdir());
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Title"], ["Stock Code", "Name of ETP"], ["2800", "Tracker"], ["700", "Example"]]), "test");
  const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  const parsed = XLSX.read(bytes, { type: "array" });
  const worksheet = parsed.Sheets[parsed.SheetNames[0]];
  const values = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "" });
  const headers = ["Stock Code", "Name of ETP"];
  const headerIndex = values.findIndex(row => Array.isArray(row) && headers.every(header => row.some(value => String(value).trim().replaceAll(/\s+/gu, " ") === header)));
  const frozen = XLSX.utils.sheet_to_json(worksheet, { range: headerIndex, defval: "" });
  await expect(workbookRows(bytes, headers)).resolves.toEqual(frozen);
});
it("matches sparse conversion for titles, blank and sparse cells, duplicate headers, Chinese and formatted numbers", async () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["证券目录"], [], [" Stock Code ", "Name of ETP", "Name of ETP", "Value", "Gap"], [700, "腾讯", "重复", 1234.5, , "尾"], [2800, "盈富", "", 0.25]]);
  sheet.D4.z = "0.00";
  XLSX.utils.book_append_sheet(workbook, sheet, "list");
  const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  const headers = ["Stock Code", "Name of ETP"];
  const original = XLSX.read(bytes, { type: "array" }).Sheets.list;
  const values = XLSX.utils.sheet_to_json<unknown[]>(original, {header: 1, defval: ""});
  const index = values.findIndex(row => headers.every(h => row.some(v => String(v).trim().replaceAll(/\s+/gu, " ") === h)));
  const sparse = XLSX.utils.sheet_to_json(original, {range: index, defval: ""});
  expect(sparse).toMatchObject([{ " Stock Code ": 700, "Name of ETP": "腾讯", "Name of ETP_1": "重复", Value: 1234.5 }, { " Stock Code ": 2800, "Name of ETP": "盈富", Value: 0.25 }]);
  expect(await workbookRows(bytes, headers)).toEqual(sparse);
});
it("matches sparse CSV ETP conversion", async () => {
  const bytes = new TextEncoder().encode("Stock Code,Name of ETP\n2800,Tracker\n7226,Example\n").buffer;
  const workbook = XLSX.read(bytes, {type: "array"});
  const sparse = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {range: 0, defval: ""});
  expect(sparse).toEqual([{ "Stock Code": 2800, "Name of ETP": "Tracker" }, { "Stock Code": 7226, "Name of ETP": "Example" }]);
  expect(await workbookRows(bytes, ["Stock Code", "Name of ETP"])).toEqual(sparse);
});
it("preserves sparse decoding for non-ASCII CSV bytes", async () => {
  const bytes = new TextEncoder().encode("Stock Code,Name of ETP\n2800,盈富基金\n").buffer;
  const workbook = XLSX.read(bytes, { type: "array" });
  const sparse = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { range: 0, defval: "" });
  expect(sparse).toMatchObject([{ "Stock Code": 2800 }]);
  expect(await workbookRows(bytes, ["Stock Code", "Name of ETP"])).toEqual(sparse);
});
it("keeps its error listener until termination finishes after timeout", async () => {
  vi.useFakeTimers();
  const workers: WorkerStub[] = [];
  let completeTermination!: (code: number) => void;
  const terminate = vi.fn(() => new Promise<number>(resolve => { completeTermination = resolve; }));
  class WorkerStub extends EventEmitter {
    constructor() { super(); workers.push(this); }
    terminate = terminate;
  }
  vi.spyOn(process, "getBuiltinModule").mockImplementation((name: string) => name === "node:worker_threads" ? { Worker: WorkerStub } : name === "node:module" ? { createRequire: () => ({ resolve: () => "xlsx" }) } : original(name));
  const result = workbookRows(new ArrayBuffer(0), []);
  const rejected = vi.fn();
  const observed = result.catch(rejected);
  await vi.advanceTimersByTimeAsync(12000);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(workers).toHaveLength(1);
  const [worker] = workers;
  expect(() => worker.emit("error", new Error("late fatal error"))).not.toThrow();
  expect(rejected).not.toHaveBeenCalled();
  completeTermination(0);
  await observed;
  expect(rejected).toHaveBeenCalledTimes(1);
  expect(rejected.mock.calls[0][0].message).toBe("workbook worker timed out");
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(worker.listenerCount("error")).toBe(0);
  expect(worker.listenerCount("exit")).toBe(0);
  expect(worker.listenerCount("message")).toBe(0);
});
