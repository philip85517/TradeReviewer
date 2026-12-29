import {
  useCallback,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  createRecallRepository,
  RecallRepositoryError,
} from "../../lib/recall/repository";
import type { RecallDocument } from "../../lib/recall/types";
import { reconcileRecallSaveResponse, isConflict } from "./recall-draft";
import type { TradeEpisode } from "../../lib/trades/types";

type RecallRepository = ReturnType<typeof createRecallRepository>;

type RecallPersistenceOptions = {
  repository: RecallRepository;
  episodeRef: RefObject<TradeEpisode>;
  setError: (error: null) => void;
  onSaved?: (document: RecallDocument) => void;
};

export function useRecallPersistence({
  repository,
  episodeRef,
  setError,
  onSaved,
}: RecallPersistenceOptions) {
  const [document, setDocument] = useState<RecallDocument | null>(null);
  const [formalBaseline, setFormalBaseline] = useState<RecallDocument | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const pendingSaveCountRef = useRef(0);
  const [conflict, setConflict] = useState(false);
  const [draftFailure, setDraftFailure] = useState<string | null>(null);

  const draftRef = useRef<RecallDocument | null>(null);
  // A reload of the same episode also invalidates outstanding completion work.
  const installationRef = useRef(0);
  const [installationId, setInstallationId] = useState(0);
  const dirtyRef = useRef(false);
  const draftGenerationRef = useRef(0);
  const saveQueueRef = useRef(Promise.resolve());
  // Only responses accepted from this queue may advance a queued candidate's
  // CAS baseline. Never rebase onto a fetched external revision.
  const acceptedQueuedSavesRef = useRef(new Map<string, { document: RecallDocument; generation: number }>());
  // The queue may resume before React renders the error. Stop queued, debounced
  // and leave-triggered writes until an explicit retry or repository reload.
  const saveBlockedRef = useRef(false);
  const latestSavedDocumentRef = useRef<RecallDocument | null>(null);
  const latestSavedGenerationRef = useRef(-1);
  const setSavingState = useCallback((next: boolean) => {
    savingRef.current = next;
    setSaving(next);
  }, []);

  const markDirty = useCallback(() => {
    draftGenerationRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
  }, []);

  const installDraft = useCallback((nextDocument: RecallDocument, migratedDraft: boolean) => {
    installationRef.current += 1;
    setInstallationId(installationRef.current);
    acceptedQueuedSavesRef.current.delete(nextDocument.episodeId);
    draftRef.current = nextDocument;
    setDocument(nextDocument);
    setFormalBaseline(nextDocument.status === "completed"
      ? (nextDocument.lastCompleted ?? nextDocument)
      : null);
    latestSavedDocumentRef.current = nextDocument;
    latestSavedGenerationRef.current = -1;
    dirtyRef.current = migratedDraft;
    setDirty(migratedDraft);
    if (migratedDraft) draftGenerationRef.current += 1;
    saveBlockedRef.current = false;
    setDraftFailure(null);
    setConflict(false);
  }, []);

  const completionBase = useCallback((episodeId: string, fallbackDocument: RecallDocument) => {
    if (latestSavedDocumentRef.current?.episodeId === episodeId
      && latestSavedGenerationRef.current === draftGenerationRef.current) {
      return latestSavedDocumentRef.current;
    }
    if (draftRef.current?.episodeId === episodeId) return draftRef.current;
    return fallbackDocument;
  }, []);

  const acknowledgeSave = useCallback((saved: RecallDocument, generation: number) => {
    if (episodeRef.current.id !== saved.episodeId) return;
    latestSavedDocumentRef.current = saved;
    latestSavedGenerationRef.current = generation;
    // Leave guards and the next queued task run before React necessarily
    // flushes the state updater, so acknowledge this generation now.
    dirtyRef.current = generation !== draftGenerationRef.current;
    setDocument((current) => {
      if (!current || current.episodeId !== saved.episodeId) return current;
      const reconciled = reconcileRecallSaveResponse(
        current,
        saved,
        generation,
        draftGenerationRef.current,
      );
      dirtyRef.current = reconciled.dirty;
      setDirty(reconciled.dirty);
      draftRef.current = reconciled.document;
      return reconciled.document;
    });
  }, [episodeRef]);

  const saveNow = useCallback(async (
    documentToSave?: RecallDocument,
    force = false,
    generation = draftGenerationRef.current,
  ) => {
    const candidate = documentToSave ?? draftRef.current;
    if (!candidate || (!dirtyRef.current && !force)) return;
    pendingSaveCountRef.current += 1;
    const requestGeneration = generation;
    const saveTask = saveQueueRef.current.then(async () => {
      // A debounce callback may outlive the render that scheduled it. If a
      // newer draft is already available, let its own callback carry the
      // matching document/revision pair instead of sending this stale CAS.
      const isCurrentEpisode = () => episodeRef.current.id === candidate.episodeId;
      if (saveBlockedRef.current) return;
      if (!force && isCurrentEpisode() && requestGeneration !== draftGenerationRef.current) return;
      const accepted = acceptedQueuedSavesRef.current.get(candidate.episodeId);
      if (!force && accepted?.generation === requestGeneration && accepted.document.revision >= candidate.revision) return;
      const queuedCandidate = accepted && accepted.document.revision > candidate.revision
        ? reconcileRecallSaveResponse(candidate, accepted.document, 0, 1).document
        : candidate;
      if (isCurrentEpisode()) setSavingState(true);
      try {
        const saved = await repository.save(queuedCandidate, { expectedRevision: queuedCandidate.revision });
        acceptedQueuedSavesRef.current.set(saved.episodeId, { document: saved, generation: requestGeneration });
        onSaved?.(saved);
        if (!isCurrentEpisode()) return;
        acknowledgeSave(saved, requestGeneration);
        setConflict(false);
        setError(null);
      } catch (saveError) {
        if (!isCurrentEpisode()) return;
        saveBlockedRef.current = true;
        if (isConflict(saveError)) {
          setConflict(true);
        } else {
          setDraftFailure(saveError instanceof RecallRepositoryError && saveError.status === 503
            ? "服务暂不可用（503）"
            : saveError instanceof Error && /[一-鿿]/.test(saveError.message)
              ? saveError.message : "未收到服务端确认");
        }
      } finally {
        if (isCurrentEpisode()) setSavingState(false);
      }
    });
    saveQueueRef.current = saveTask.then(() => undefined, () => undefined);
    try {
      await saveTask;
    } finally {
      pendingSaveCountRef.current = Math.max(0, pendingSaveCountRef.current - 1);
    }
  }, [acknowledgeSave, episodeRef, onSaved, repository, setError, setSavingState]);

  /**
   * Save a snapshot candidate without installing it as the current draft.
   * Snapshot editing needs a transactional boundary: a failed update must
   * leave the editor and retained image untouched, while a successful CAS
   * response may be acknowledged normally. Unlike the ordinary draft saver,
   * only a revision conflict blocks other writes. Transient failures can
   * be retried from the editor with a fresh capture.
   */
  const saveTemporary = useCallback(async (
    candidate: RecallDocument,
    generation = draftGenerationRef.current,
  ): Promise<RecallDocument | null> => {
    const requestGeneration = generation;
    pendingSaveCountRef.current += 1;
    const saveTask = saveQueueRef.current.then(async () => {
      const isCurrentEpisode = () => episodeRef.current.id === candidate.episodeId;
      if (!isCurrentEpisode() || requestGeneration !== draftGenerationRef.current) return null;
      if (saveBlockedRef.current) throw new Error("请先处理顶部的保存提示");
      setSavingState(true);
      try {
        const saved = await repository.save(candidate, { expectedRevision: candidate.revision });
        acceptedQueuedSavesRef.current.set(saved.episodeId, { document: saved, generation: requestGeneration });
        // The repository response is the commit point for temporary snapshot
        // updates. A host callback must not turn that confirmed response into
        // a false update failure (or make the user retry the same CAS).
        try {
          onSaved?.(saved);
        } catch {
          // The caller still receives the authoritative saved document and
          // can acknowledge/reconcile it locally.
        }
        return isCurrentEpisode() ? saved : null;
      } catch (error) {
        if (isCurrentEpisode() && isConflict(error)) {
          saveBlockedRef.current = true;
          setConflict(true);
        }
        throw error;
      } finally {
        if (isCurrentEpisode()) setSavingState(false);
      }
    });
    saveQueueRef.current = saveTask.then(() => undefined, () => undefined);
    try {
      return await saveTask;
    } finally {
      pendingSaveCountRef.current = Math.max(0, pendingSaveCountRef.current - 1);
    }
  }, [episodeRef, onSaved, repository, setSavingState]);

  const discardLocalDraft = useCallback(() => {
    if (savingRef.current || pendingSaveCountRef.current > 0) return false;
    const baseline = latestSavedDocumentRef.current;
    if (baseline && draftRef.current?.episodeId === baseline.episodeId) {
      draftRef.current = baseline;
      setDocument(baseline);
    }
    draftGenerationRef.current += 1;
    dirtyRef.current = false;
    setDirty(false);
    setDraftFailure(null);
    setConflict(false);
    saveBlockedRef.current = false;
    return true;
  }, []);

  return {
    document,
    setDocument,
    draftRef,
    installationRef,
    installationId,
    formalBaseline,
    setFormalBaseline,
    dirty,
    dirtyRef,
    draftGenerationRef,
    saveQueueRef,
    acceptedQueuedSavesRef,
    saveBlockedRef,
    saving,
    setSaving: setSavingState,
    savingRef,
    pendingSaveCountRef,
    conflict,
    setConflict,
    draftFailure,
    setDraftFailure,
    markDirty,
    installDraft,
    completionBase,
    acknowledgeSave,
    saveNow,
    saveTemporary,
    discardLocalDraft,
  };
}

export type RecallPersistence = ReturnType<typeof useRecallPersistence>;
