import { createManagedLiveIndexRunner, runLiveIndexJob } from "../app/lib/storage/live-index-worker";
import { RecallEvidenceIndex } from "../app/lib/recall/evidence-index";
import { createRecallEvidenceProducer } from "../app/lib/recall/evidence-producer";
import { isAbsolute } from "node:path";
import { realpathSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initializeSqlite } from "../db/sqlite";
import { createBusinessProjectionStore } from "../app/lib/library-read-model/business-projection-store";

export function openLibraryProjectionWorker(path: string, { maintainLiveIndex = false } = {}) {
  if (!path || !isAbsolute(path)) throw new Error("An explicit absolute database path is required");
  const actual = realpathSync(path);
  if (!statSync(actual).isFile()) throw new Error("Database path must be a regular file");
  const db = new DatabaseSync(actual);
  try { initializeSqlite(db); } catch (error) { db.close(); throw error; }
  const store = createBusinessProjectionStore(db);
  const evidence = createRecallEvidenceProducer(db);
  const index = new RecallEvidenceIndex(db);
  const runLive = maintainLiveIndex ? createManagedLiveIndexRunner(db) : () => runLiveIndexJob(db);
  let yieldLive = false;
  let nextEvidence = false;
  let liveRetryAt = 0;
  let businessRetryAt = 0, businessRetryDelay = 250;
  const businessRetryAfterMs = () => Math.max(0, businessRetryAt - Date.now());
  const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
  const runEvidence = () => {
    const start = performance.now();
    try {
      const result = evidence.runOnce();
      let businessPendingCount: number | null = null;
      try { businessPendingCount = store.status().pendingCount; } catch { /* Evidence results must remain independent of business bookkeeping. */ }
      return { ...result, queue: 'evidence' as const, evidencePendingCount: result.pendingCount, businessPendingCount, businessRetryAfterMs: businessRetryAfterMs() };
    }
    catch (error) { return { result: 'infrastructure-error' as const, queue: 'evidence' as const, pendingCount: null, evidencePendingCount: null, businessRetryAfterMs: businessRetryAfterMs(), durationMs: performance.now() - start, error: errorMessage(error) }; }
  };
  return {
    runOnce() {
      const start = performance.now();
      if (!yieldLive && Date.now() >= liveRetryAt) {
        try {
          const live = runLive();
          // Even during continuous imports, alternate with business and evidence work.
          yieldLive = maintainLiveIndex && !!live;
          if (live) return { result: live, queue: "live" as const, pendingCount: 0,
            evidencePendingCount: null, businessPendingCount: null, durationMs: performance.now() - start };
        } catch (error) {
          // A queue infrastructure error must not stop the other two queues.
          liveRetryAt = Date.now() + 5000;
          return { result: "infrastructure-error" as const, queue: "live" as const, error: errorMessage(error),
            pendingCount: null, evidencePendingCount: null, businessPendingCount: null, durationMs: performance.now() - start };
        }
      }
      yieldLive = false;
      const useEvidence = nextEvidence;
      nextEvidence = !nextEvidence;
      if (useEvidence || Date.now() < businessRetryAt) return runEvidence();
      let business: { result: 'published' | 'already-published' | 'stale' | 'failed'; pendingCount: number; error?: string; captureMs: number; publishMs: number };
      let captureMs = 0, publishMs = 0;
      try {
        const status = store.status();
        if (status.pendingCount === 0 && status.initialComplete) return runEvidence();
        let phase = performance.now();
        let captured;
        try { captured = store.capturePending(); } finally { captureMs = performance.now() - phase; }
        phase = performance.now();
        let result;
        try { result = store.publish(captured); } finally { publishMs = performance.now() - phase; }
        if (result === 'stale') { businessRetryAt = Date.now() + businessRetryDelay; businessRetryDelay = Math.min(businessRetryDelay * 2, 5000); }
        else { businessRetryAt = 0; businessRetryDelay = 250; }
        business = { result, pendingCount: store.status().pendingCount, captureMs, publishMs };
      } catch (error) {
        businessRetryAt = Date.now() + businessRetryDelay;
        businessRetryDelay = Math.min(businessRetryDelay * 2, 5000);
        const message = errorMessage(error);
        try { store.recordFailure(message); }
        catch (recordError) { throw new AggregateError([error, recordError], `Projection failed and failure could not be recorded: ${message}`); }
        business = { result: 'failed', pendingCount: store.status().pendingCount, error: message, captureMs, publishMs };
      }
      try {
        return { ...business, queue: 'business' as const, evidencePendingCount: index.pending().length, businessRetryAfterMs: businessRetryAfterMs(), durationMs: performance.now() - start };
      } catch (error) {
        return { result: 'infrastructure-error' as const, queue: 'evidence' as const, pendingCount: null, evidencePendingCount: null, businessResult: business.result, businessPendingCount: business.pendingCount, businessRetryAfterMs: businessRetryAfterMs(), durationMs: performance.now() - start, error: errorMessage(error) };
      }
    },
    close() { try { evidence.close(); } finally { db.close(); } },
  };
}
