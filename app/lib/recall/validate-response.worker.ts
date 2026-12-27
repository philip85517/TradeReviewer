import { validateWorkerSaveResponse } from "./document";

// A response can contain several retained PNGs. Do the same verification as
// the synchronous repository path before handing any state to the editor.
self.onmessage = async ({ data }: MessageEvent<{ id: number; task: "verify" | "serialize"; candidate: unknown }>) => {
  try {
    if (data.task === "serialize") {
      const result = new Blob([JSON.stringify(data.candidate)], { type: "application/json" });
      self.postMessage({ id: data.id, result });
      return;
    }
    await validateWorkerSaveResponse(data.candidate);
    self.postMessage({ id: data.id, result: true });
  } catch {
    // The caller runs the original validator to preserve typed errors.
    self.postMessage({ id: data.id, result: false });
  }
};
