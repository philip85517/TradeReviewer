import type {
  RecallNoteBoundary,
  RecallNoteScope,
  RecallPhase,
  RecallStageNote,
} from "./types";

/** The replay sentinel used when no execution has been revealed yet. */
export const RECALL_BEFORE_FIRST_EXECUTION = "__recall_before_first_execution__";

export type RecallStageNoteOwner = {
  phase: RecallPhase;
  scope: RecallNoteScope;
  decisionId: string | "global";
};

export type RecallStageNoteQuery = RecallStageNoteOwner & {
  boundary: RecallNoteBoundary;
  /**
   * Execution IDs are opaque, so callers that have the episode's ordering
   * should provide this predicate.  The conservative default handles the
   * common same-candle case without guessing an ID ordering.
   */
  isExecutionVisible?: (note: RecallStageNote, boundary: RecallNoteBoundary) => boolean;
};

function compareCursor(a: string, b: string): number | null {
  const aTime = Date.parse(a);
  const bTime = Date.parse(b);
  if (Number.isFinite(aTime) && Number.isFinite(bTime)) return aTime - bTime;
  if (a === b) return 0;
  return null;
}

function defaultExecutionVisibility(noteCursor: string, boundary: RecallNoteBoundary): boolean {
  if (noteCursor === boundary.executionCursor) return true;
  if (noteCursor === RECALL_BEFORE_FIRST_EXECUTION) {
    return boundary.executionCursor !== RECALL_BEFORE_FIRST_EXECUTION;
  }
  return false;
}

/** Returns whether a note can be shown at the requested replay boundary. */
export function isRecallStageNoteVisible(
  note: RecallStageNote,
  query: Pick<RecallStageNoteQuery, "boundary" | "isExecutionVisible">,
): boolean {
  const cursorOrder = compareCursor(note.knowledgeCutoff.cursor, query.boundary.cursor);
  if (cursorOrder === null || cursorOrder > 0) return false;
  // A prior candle is already before the current observation boundary.  Do
  // not compare opaque execution IDs for it; that would hide valid notes when
  // the replay advances to a later fill.  The predicate is still available to
  // enforce a stricter execution cutoff for date-only or same-candle data.
  if (cursorOrder < 0 && !query.isExecutionVisible) return true;
  const executionVisible = query.isExecutionVisible
    ?? ((candidate: RecallStageNote, boundary: RecallNoteBoundary) =>
      defaultExecutionVisibility(candidate.knowledgeCutoff.executionCursor, boundary));
  return executionVisible(note, query.boundary);
}

/**
 * Select notes for one stage and one owner.  A note from another decision or
 * another phase is never allowed to leak into the current input.  The caller
 * may pass an ordering predicate for opaque execution IDs.
 */
export function selectRecallStageNotes(
  notes: readonly RecallStageNote[] | undefined,
  query: RecallStageNoteQuery,
): RecallStageNote[] {
  if (!notes?.length) return [];
  return notes
    .filter((note) =>
      note.phase === query.phase
      && note.scope === query.scope
      && note.decisionId === query.decisionId
      && isRecallStageNoteVisible(note, query),
    )
    .sort((a, b) => {
      const aUpdated = Date.parse(a.updatedAt);
      const bUpdated = Date.parse(b.updatedAt);
      if (Number.isFinite(aUpdated) && Number.isFinite(bUpdated) && aUpdated !== bUpdated) {
        return bUpdated - aUpdated;
      }
      return b.id.localeCompare(a.id);
    });
}

export function selectLatestRecallStageNote(
  notes: readonly RecallStageNote[] | undefined,
  query: RecallStageNoteQuery,
): RecallStageNote | undefined {
  return selectRecallStageNotes(notes, query)[0];
}

/** Immutable replacement by ID; the original observation record is retained. */
export function upsertRecallStageNote(
  notes: readonly RecallStageNote[] | undefined,
  note: RecallStageNote,
): RecallStageNote[] {
  const current = [...(notes ?? [])];
  const index = current.findIndex((candidate) => candidate.id === note.id);
  if (index === -1) return [...current, note];
  current[index] = note;
  return current;
}

/** Stable object factory used by the record editor's persistence adapter. */
export function createRecallStageNote(
  input: Omit<RecallStageNote, "version" | "id" | "createdAt" | "updatedAt"> & {
    id?: string;
    now?: string;
  },
): RecallStageNote {
  const { now = new Date().toISOString(), id, ...rest } = input;
  return {
    ...rest,
    version: 1,
    id: id ?? `recall-note-${now}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    updatedAt: now,
  };
}
