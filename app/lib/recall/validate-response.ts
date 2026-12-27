import { validateRecallDocument } from "./document";
import type { RecallDocument } from "./types";

let worker: Worker | undefined;
let sequence = 0;
type WorkerResult = boolean | Blob;
const waiting = new Map<number, (result: WorkerResult) => void>();

function stopValidator() {
  worker?.terminate();
  worker = undefined;
  for (const resolve of waiting.values()) resolve(false);
  waiting.clear();
}

function processInBackground(task: "verify" | "serialize", candidate: unknown) {
  if (typeof window === "undefined" || typeof Worker === "undefined") return false;
  try {
    if (!worker) {
      worker = new Worker(new URL("./validate-response.worker.ts", import.meta.url), { type: "module" });
      worker.onerror = stopValidator;
      worker.onmessageerror = stopValidator;
      worker.onmessage = ({ data }: MessageEvent<{ id: number; result: WorkerResult }>) => {
        waiting.get(data.id)?.(data.result);
        waiting.delete(data.id);
      };
    }
    const id = ++sequence;
    worker.postMessage({ id, task, candidate });
    return new Promise<WorkerResult>(resolve => {
      const timeout = window.setTimeout(stopValidator, 30000);
      waiting.set(id, valid => { window.clearTimeout(timeout); resolve(valid); });
    });
  } catch {
    stopValidator();
    return false;
  }
}

// Only use on a private, newly decoded response. No callers can mutate the
// candidate between the structured clone and the worker's acknowledgement.
export async function verifiedSaveResponse(candidate: unknown): Promise<RecallDocument> {
  if (await processInBackground("verify", candidate) === true) return candidate as RecallDocument;
  validateRecallDocument(candidate);
  return candidate;
}

// A retained chart may be duplicated in the working and completed versions.
// Serializing this payload on the pointer thread stalls edits during autosave.
export async function encodeRecallSave(payload: { document: RecallDocument; expectedRevision: number; finalize?: boolean }) {
  const body = await processInBackground("serialize", payload);
  return typeof body === "boolean" ? JSON.stringify(payload) : body;
}
