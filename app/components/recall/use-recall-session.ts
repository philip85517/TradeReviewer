import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { TradeEpisode } from "../../lib/trades/types";
import { touchRecallDraft } from "./recall-draft";
import type { RecallLeaveDestination, RecallRepository, RecallWorkspaceProps } from "./recall-workspace";
import type { RecallPersistence } from "./use-recall-persistence";

type SessionOptions = Pick<RecallWorkspaceProps,
  "episode" | "reviewStateSave" | "onLeaveGuardChange" | "onFullDataRevealHandlerChange"
> & {
  repository: RecallRepository;
  episodeRef: RefObject<TradeEpisode>;
  revealEpisodeRef: RefObject<string>;
  revealLoadRef: RefObject<object | null>;
  loadEpisode: (episode: TradeEpisode, cancelled: () => boolean, reason: "select" | "refresh") => Promise<void>;
  persistence: RecallPersistence;
  hasLocalEdits: boolean;
  confirmationOpen: boolean;
  onPendingSplitLeave?: () => void;
  confirmRoomLeave: (destination: RecallLeaveDestination, blocked: boolean, discardLocalDraft?: () => boolean) => Promise<boolean>;
};

export function useRecallSession({
  episode, repository, episodeRef, revealEpisodeRef, revealLoadRef, loadEpisode, reviewStateSave,
  onLeaveGuardChange, onFullDataRevealHandlerChange, persistence,
  confirmRoomLeave, hasLocalEdits, confirmationOpen, onPendingSplitLeave,
}: SessionOptions) {
  const {
    saveNow, dirtyRef, dirty, document, draftGenerationRef, saveQueueRef,
    draftRef, setDocument, saveBlockedRef, markDirty, discardLocalDraft,
  } = persistence;
  const previousEpisodeIdRef = useRef<string | null>(null);
  const saveDocumentRef = useRef<typeof saveNow | null>(null);

  useEffect(() => {
    saveDocumentRef.current = saveNow;
  }, [saveNow]);

  const flushDirtyDraft = useCallback(() => {
    if (dirtyRef.current) void saveDocumentRef.current?.();
  }, [dirtyRef]);

  const waitForReviewState = reviewStateSave?.wait;
  const reviewPending = reviewStateSave?.pending;
  const reviewFailed = Boolean(reviewStateSave?.error && !reviewPending);
  const leaveGuard = useCallback(async (destination?: RecallLeaveDestination) => {
    const episodeId = episodeRef.current.id;
    if (onPendingSplitLeave) {
      onPendingSplitLeave();
      return false;
    }
    // Object switches use the same guard without a room destination. An
    // invalid local field is absent from the draft, so saving cannot protect it.
    if (!destination && hasLocalEdits) {
      await confirmRoomLeave("其他复盘", true);
      return false;
    }
    if (destination) {
      const blocked = hasLocalEdits || saveBlockedRef.current || reviewFailed;
      if (blocked || dirtyRef.current || reviewPending) {
        const canDiscard = !reviewPending;
        let discarded = false;
        const discard = canDiscard
          ? () => {
              discarded = discardLocalDraft();
              return discarded;
            }
          : undefined;
        if (!await confirmRoomLeave(destination, blocked, discard)) return false;
        if (discarded) return episodeRef.current.id === episodeId;
        if (blocked || episodeRef.current.id !== episodeId) return false;
      }
    }
    if (saveBlockedRef.current) return false;
    if (dirtyRef.current) await saveNow();
    else await saveQueueRef.current;
    if (waitForReviewState && !await waitForReviewState(episodeId)) return false;
    return episodeRef.current.id === episodeId && !dirtyRef.current && !saveBlockedRef.current;
  }, [confirmRoomLeave, dirtyRef, discardLocalDraft, episodeRef, hasLocalEdits, onPendingSplitLeave, reviewFailed, reviewPending, saveBlockedRef, saveNow, saveQueueRef, waitForReviewState]);

  const markFullDataSeen = useCallback((episodeId: string) => {
    const draft = draftRef.current;
    if (revealLoadRef.current || revealEpisodeRef.current !== episodeId || episodeRef.current.id !== episodeId || draft?.episodeId !== episodeId) return false;
    if (draft.working.hasSeenFuture) return true;
    const next = touchRecallDraft({ ...draft, working: { ...draft.working, hasSeenFuture: true } });
    draftRef.current = next;
    setDocument(next);
    markDirty();
    return true;
  }, [draftRef, episodeRef, markDirty, revealEpisodeRef, revealLoadRef, setDocument]);

  useEffect(() => {
    if (!onFullDataRevealHandlerChange) return;
    let alive = true;
    const unregister = onFullDataRevealHandlerChange(id => alive && markFullDataSeen(id));
    return () => { alive = false; unregister(); };
  }, [markFullDataSeen, onFullDataRevealHandlerChange]);

  useEffect(() => {
    onLeaveGuardChange?.(leaveGuard);
    return () => onLeaveGuardChange?.(null);
  }, [leaveGuard, onLeaveGuardChange]);

  useEffect(() => {
    let cancelled = false;
    const previousEpisodeId = previousEpisodeIdRef.current;
    if (previousEpisodeId && previousEpisodeId !== episode.id) {
      void saveDocumentRef.current?.();
    }
    previousEpisodeIdRef.current = episode.id;
    // Loading a selected episode is an external synchronization boundary.
    void loadEpisode(episodeRef.current, () => cancelled, previousEpisodeId === episode.id ? "refresh" : "select");
    return () => {
      cancelled = true;
      flushDirtyDraft();
    };
  }, [episode.id, episodeRef, flushDirtyDraft, loadEpisode, repository]);

  useEffect(() => {
    // Do not autosave the draft while the user is deciding whether to discard it.
    if (!document || !dirty || confirmationOpen) return;
    const documentAtSchedule = document;
    const generationAtSchedule = draftGenerationRef.current;
    const timer = window.setTimeout(() => {
      void saveNow(documentAtSchedule, false, generationAtSchedule);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [document, dirty, confirmationOpen, draftGenerationRef, saveNow]);

  useEffect(() => flushDirtyDraft, [flushDirtyDraft]);

  useEffect(() => {
    const guardExternalLeave = (event: BeforeUnloadEvent) => {
      if (!hasLocalEdits && !dirtyRef.current && !reviewStateSave?.pending && !reviewStateSave?.error && !saveBlockedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
      void saveDocumentRef.current?.();
    };
    window.addEventListener("beforeunload", guardExternalLeave);
    return () => window.removeEventListener("beforeunload", guardExternalLeave);
  }, [dirtyRef, hasLocalEdits, reviewStateSave?.pending, reviewStateSave?.error, saveBlockedRef]);

  return markFullDataSeen;
}
