import type { RecallRepository } from "./recall-workspace-types";
import { canonicalRecallJson } from "../../lib/recall/retained-bundles";
import type { RecallDocument } from "../../lib/recall/types";

export type CompletionReconcileResult =
  | { kind: "confirmed"; document: RecallDocument }
  | { kind: "unchanged" | "conflict" | "unknown" };

/**
 * Fields assigned by the storage transaction are deliberately ignored when
 * comparing the formal content.  The revision is still checked separately;
 * this only accounts for the server's timestamp and retained-bundle stamp.
 */
function normalizeServerFields(document: RecallDocument, serverBundleId: string | undefined): RecallDocument {
  const normalized = structuredClone(document);
  const normalizeVersion = (version: RecallDocument): void => {
    version.revision = 0;
    version.updatedAt = "";
    for (const bundle of version.retainedBundles ?? []) {
      if (bundle.id !== serverBundleId) continue;
      // The server stamps a new capture with the accepted CAS revision and
      // derives metrics in the same transaction.  The metric payload is
      // checked separately below; its wall-clock timestamp is not identity.
      bundle.documentRevision = 0;
      delete bundle.actualMetrics;
    }
  };
  normalizeVersion(normalized);
  if (normalized.lastCompleted) normalizeVersion(normalized.lastCompleted);
  return normalized;
}

function formalCandidate(candidate: RecallDocument): RecallDocument | undefined {
  if (candidate.lastCompleted?.status !== "completed") return undefined;
  return candidate.lastCompleted;
}

function isValidRevision(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function hasExpectedGlobalBinding(document: RecallDocument, revision: number): boolean {
  const snapshot = document.snapshots.find((item) => item.decisionId === "global");
  if (!snapshot?.retainedBundleId) return false;
  const bundle = document.retainedBundles?.find(
    (item) => item.id === snapshot.retainedBundleId && item.snapshotId === snapshot.id,
  );
  if (!bundle || bundle.documentRevision !== revision) return false;
  const metrics = bundle.actualMetrics;
  return Boolean(
    metrics &&
      metrics.source.documentRevision === revision &&
      metrics.source.bundleId === bundle.id &&
      metrics.source.evidenceDigest === bundle.executionEvidence.digest &&
      typeof metrics.source.computedAt === "string" &&
      metrics.source.computedAt.length > 0,
  );
}

/**
 * Reconcile a completion whose PUT response was not observed by doing one
 * read-only GET.  A read can claim success only for the same episode, the
 * immediately following outer/formal revision, and byte-for-byte equivalent
 * formal content after documented server normalization.
 */
export async function reconcileCompletion(
  repository: Pick<RecallRepository, "load">,
  candidate: RecallDocument,
  expectedRevision: number,
): Promise<CompletionReconcileResult> {
  if (!isValidRevision(expectedRevision) || candidate.revision !== expectedRevision) {
    return { kind: "unknown" };
  }

  const expectedNextRevision = expectedRevision + 1;
  if (!isValidRevision(expectedNextRevision)) return { kind: "unknown" };

  const expectedFormal = formalCandidate(candidate);
  if (!expectedFormal || expectedFormal.episodeId !== candidate.episodeId) {
    return { kind: "unknown" };
  }

  let current: RecallDocument | null;
  try {
    current = await repository.load(candidate.episodeId);
  } catch {
    return { kind: "unknown" };
  }
  if (!current || current.episodeId !== candidate.episodeId) return { kind: "unknown" };
  if (typeof current.status !== "string" || !Array.isArray(current.snapshots)) return { kind: "unknown" };

  try {
    // The old CAS revision is safe to retry only when no write advanced it.
    // Callers must retain and retry this exact candidate; we never infer success
    // from an unchanged or merely similar document.
    if (current.revision === expectedRevision) return { kind: "unchanged" };
    if (current.revision !== expectedNextRevision) return { kind: "conflict" };

    const actualFormal = current.lastCompleted;
    if (
      current.status !== "completed" ||
      !actualFormal ||
      actualFormal.status !== "completed" ||
      actualFormal.episodeId !== candidate.episodeId ||
      actualFormal.revision !== expectedNextRevision ||
      current.revision !== expectedNextRevision
    ) {
      return { kind: "conflict" };
    }

    if (!hasExpectedGlobalBinding(current, expectedNextRevision) || !hasExpectedGlobalBinding(actualFormal, expectedNextRevision)) {
      return { kind: "conflict" };
    }

    const serverBundleId = candidate.snapshots.find((item) => item.decisionId === "global")?.retainedBundleId;

    // Compare both the outer draft and nested formal version.  This covers the
    // global snapshot's retainedBundleId, the corresponding bundle, capture
    // content, decisions, bindings, and all persisted review content.  Derived
    // actualMetrics are provenance-checked above and then omitted because their
    // computedAt timestamp is intentionally server-generated.
    if (canonicalRecallJson(normalizeServerFields(current, serverBundleId)) !== canonicalRecallJson(normalizeServerFields(candidate, serverBundleId))) {
      return { kind: "conflict" };
    }
    return { kind: "confirmed", document: current };
  } catch {
    // A malformed or partially decoded GET is not evidence of a committed
    // completion.  Keep the caller in the unconfirmed state and fail closed.
    return { kind: "unknown" };
  }
}
