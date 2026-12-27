import { NO_REVEALED_EXECUTIONS } from "../../lib/replay/recall-replay";
import { RecallRepositoryError } from "../../lib/recall/repository";
import type { RecallDocument, RecallPhase, RecallWorkingContext } from "../../lib/recall/types";

/**
 * Apply a save response without allowing an older network request to replace
 * a newer local draft. The server revision is safe to carry forward; the rest
 * of the response is authoritative only when no local edit happened while the
 * request was in flight.
 */
export function reconcileRecallSaveResponse(
  current: RecallDocument,
  saved: RecallDocument,
  requestGeneration: number,
  currentGeneration: number,
) {
  if (current.episodeId !== saved.episodeId) return { document: current, dirty: true };
  const newerDraftExists = requestGeneration !== currentGeneration;
  const immutableUnion = <T extends { id: string },>(local: T[] = [], accepted: T[] = []): T[] => [
    ...accepted,
    ...local.filter(item => !accepted.some(previous => previous.id === item.id)),
  ];
  return {
    document: newerDraftExists
      ? {
          ...current,
          revision: saved.revision,
          ...(current.retainedBundles || saved.retainedBundles ? {
            retainedBundles: [
              // A newer capture can prune an unaccepted local bundle while
              // its earlier save is in flight. Once accepted it is history.
              ...(saved.retainedBundles ?? []).filter(bundle => bundle.documentRevision > 0
                && !current.retainedBundles?.some(candidate => candidate.id === bundle.id)),
              ...(current.retainedBundles ?? []).map(bundle => {
                const accepted = saved.retainedBundles?.find(candidate => candidate.id === bundle.id);
                return accepted ? { ...bundle, documentRevision: accepted.documentRevision, executionEvidence: accepted.executionEvidence, ...(accepted.actualMetrics ? { actualMetrics: accepted.actualMetrics } : {}) } : bundle;
              }),
            ],
          } : {}),
          ...(current.plans || saved.plans ? {
            plans: {
              drafts: current.plans?.drafts ?? [],
              versions: immutableUnion(current.plans?.versions, saved.plans?.versions),
              riskBaselines: immutableUnion(current.plans?.riskBaselines, saved.plans?.riskBaselines),
            },
            planAssociations: [
              ...(current.planAssociations ?? []),
              ...(saved.planAssociations ?? []).filter(association => !current.planAssociations?.some(local => local.planId === association.planId)),
            ],
          } : {}),
          ...(current.exitEvaluations || saved.exitEvaluations ? {
            exitEvaluations: {
              ...current.exitEvaluations,
              drafts: current.exitEvaluations?.drafts ?? [],
              versions: immutableUnion(current.exitEvaluations?.versions, saved.exitEvaluations?.versions),
              associations: [
                ...(current.exitEvaluations?.associations ?? []),
                ...(saved.exitEvaluations?.associations ?? []).filter(association => !current.exitEvaluations?.associations.some(local => local.evaluationId === association.evaluationId)),
              ],
            },
          } : {}),
          ...(saved.lastCompleted ? { lastCompleted: saved.lastCompleted } : {}),
        }
      : saved,
    dirty: newerDraftExists,
  };
}

export function upsertDecisionDraft(
  drafts: RecallWorkingContext[] | undefined,
  context: RecallWorkingContext,
  phase?: RecallPhase,
): RecallWorkingContext[] {
  // Pre-entry has its own phase context. In a multi-decision replay the
  // holding context may now point at B, leaving this as the only copy of A.
  if (phase === "pre-entry" && drafts?.some(draft =>
    draft.decisionId === context.decisionId && draft.executionCursor !== NO_REVEALED_EXECUTIONS
  )) return drafts;
  return [
    ...(drafts ?? []).filter((draft) => draft.decisionId !== context.decisionId),
    context,
  ];
}

export function decisionDraftFor(
  drafts: RecallWorkingContext[] | undefined,
  decisionId: string,
): RecallWorkingContext | undefined {
  return drafts?.find((draft) => draft.mode === "decision" && draft.decisionId === decisionId);
}
export function nowIso() {
  return new Date().toISOString();
}

export function touchRecallDraft<T extends RecallDocument>(document: T): T {
  // Ordinary review edits (including Text content, cursor/timeframe changes,
  // and snapshot replacement) remain an editable draft of the last formal
  // version. Structural aggregate changes use the domain commands, which
  // explicitly mark a completed document as `needs-confirmation`.
  return document;
}

export function markRecallNeedsConfirmation<T extends RecallDocument>(document: T): T {
  if (document.status !== "completed") return document;
  const next = { ...document, status: "needs-confirmation" as const, updatedAt: nowIso() } as T;
  delete next.completedAt;
  return next;
}

function formalWorkingFields(working: RecallDocument["working"]) {
  return {
    notes: working.notes,
    drawings: working.drawings,
    timeframe: working.timeframe,
    cursor: working.cursor,
    executionCursor: working.executionCursor,
    editingContext: working.editingContext,
    decisionDrafts: working.decisionDrafts,
    phase: working.phase,
    phaseContexts: working.phaseContexts,
    hasSeenFuture: working.hasSeenFuture,
  };
}

export function differsFromFormal(document: RecallDocument, baseline: RecallDocument) {
  // A replay or drawing edit usually differs in this small subset. Defer
  // comparing the retained images until the working state matches exactly.
  if (JSON.stringify(formalWorkingFields(document.working)) !== JSON.stringify(formalWorkingFields(baseline.working))) return true;
  return formalContentKey(document) !== formalContentKey(baseline);
}

export function formalContentKey(document: RecallDocument): string {
  // Revisions, timestamps, reconciliation bookkeeping, and the nested formal
  // copy are persistence metadata. The remaining aggregate is what the user
  // is changing in the draft and what completion should compare.
  const { version, episodeId, decisions, snapshots, working, status } = document;
  return JSON.stringify({
    version,
    episodeId,
    decisions,
    plans: document.plans,
    retainedBundles: document.retainedBundles,
    planAssociations: document.planAssociations,
    storyboard: document.storyboard,
    snapshots,
    working: formalWorkingFields(working),
    status,
  });
}

export function isConflict(error: unknown) {
  return error instanceof RecallRepositoryError && error.status === 409;
}
