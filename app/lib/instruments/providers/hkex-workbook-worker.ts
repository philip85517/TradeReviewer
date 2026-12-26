import * as XLSX from "xlsx";
import { METADATA_REQUEST_TIMEOUT_MS } from "../metadata-timeouts";

// Kept static and self-contained so no untrusted workbook content becomes code.
const workerSource = `
const { parentPort, workerData } = require('node:worker_threads');
const XLSX = require(workerData.xlsxPath);
try {
  const workbook = XLSX.read(workerData.bytes, { type: 'array', dense: true, nodim: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('missing sheet');
  const values = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const index = values.findIndex(row => Array.isArray(row) && workerData.headers.every(header => row.some(value => String(value).trim().replace(/\\s+/gu, ' ') === header)));
  if (index < 0) throw new Error('missing headers');
  parentPort.postMessage({ rows: XLSX.utils.sheet_to_json(sheet, { range: index, defval: '' }) });
} catch (error) { parentPort.postMessage({ error: String(error) }); }
`;

export async function workbookRows(bytes: ArrayBuffer, headers: readonly string[]): Promise<unknown[]> {
  let threads: typeof import("node:worker_threads") | undefined;
  let modules: typeof import("node:module") | undefined;
  try {
    const builtin = typeof process !== "undefined" && process.getBuiltinModule;
    if (typeof builtin === "function") {
      threads = builtin("node:worker_threads");
      modules = builtin("node:module");
    }
  } catch { /* Non-native process shims may expose an unsupported stub. */ }
  if (!threads?.Worker || !modules?.createRequire) {
    const workbook = XLSX.read(bytes, { type: "array", nodim: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error("missing sheet");
    const values = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
    const index = values.findIndex(row => Array.isArray(row) && headers.every(header => row.some(value => String(value).trim().replaceAll(/\s+/gu, " ") === header)));
    if (index < 0) throw new Error("missing headers");
    return XLSX.utils.sheet_to_json(sheet, { range: index, defval: "" });
  }
  const { Worker } = threads;
  const { createRequire } = modules;
  const xlsxPath = createRequire(import.meta.url).resolve("xlsx");
  const worker = new Worker(workerSource, { eval: true, workerData: { bytes, headers, xlsxPath } });
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
    };
    const finish = (error?: Error, rows?: unknown[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().then(
        () => {
          cleanup();
          if (error) reject(error);
          else resolve(rows!);
        },
        (terminationError) => { cleanup(); reject(terminationError); },
      );
    };
    const onMessage = (message: { error?: string; rows?: unknown[] }) => message.error || !message.rows ? finish(new Error(message.error || "invalid worker response")) : finish(undefined, message.rows);
    const onError = (error: Error) => finish(error);
    const onExit = (code: number) => finish(new Error(`workbook worker exited: ${code}`));
    const timer = setTimeout(() => finish(new Error("workbook worker timed out")), METADATA_REQUEST_TIMEOUT_MS);
    worker.once("message", onMessage);
    worker.on("error", onError);
    worker.once("exit", onExit);
  });
}
