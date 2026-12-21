import { useCallback, useState, type DragEvent } from "react";
import {
  deleteRecallSnapshot,
  reorderRecallSnapshots,
  retainRecallSnapshot,
} from "../../lib/recall/document";
import type { RecallExportOrder, RecallExportSource } from "../../lib/recall-export";
import type { RecallSnapshot } from "../../lib/recall/types";
import { markRecallNeedsConfirmation, touchRecallDraft } from "./recall-draft";
import type { RecallPersistence } from "./use-recall-persistence";
import { isSnapshotTextOrder, withSnapshotTextOrder } from "../../lib/recall/snapshot-text-order";
import { useToast } from "../ui/toast-provider";

type DeletedSnapshot = {
  episodeId: string;
  snapshot: RecallSnapshot;
};

type RecallSnapshotListOptions = {
  persistence: Pick<RecallPersistence, "document" | "setDocument" | "markDirty">;
  episodeId: string;
  editingSnapshotId: string | null;
  leaveSnapshotEditNow: () => void;
};

export function useRecallSnapshotList({
  persistence,
  episodeId,
  editingSnapshotId,
  leaveSnapshotEditNow,
}: RecallSnapshotListOptions) {
  const { document, setDocument, markDirty } = persistence;
  const { showToast } = useToast();
  const [deletedSnapshot, setDeletedSnapshot] = useState<DeletedSnapshot | null>(null);

  // Discard the old undo action before rendering another episode. A reload
  // may also have restored the snapshot already.
  const canUndo = deletedSnapshot !== null && deletedSnapshot.episodeId === episodeId
    && document?.episodeId === episodeId
    && !document.snapshots.some(item => item.id === deletedSnapshot.snapshot.id);
  if (deletedSnapshot && !canUndo) setDeletedSnapshot(null);

  const removeSnapshot = useCallback((snapshot: RecallSnapshot) => {
    if (!document || document.episodeId !== episodeId) return;

    setDeletedSnapshot({ episodeId, snapshot });
    const remainingOwnerSnapshots = document.snapshots.filter(
      (candidate) => candidate.id !== snapshot.id && candidate.decisionId === snapshot.decisionId,
    );
    const deletedLastFormalSnapshot = document.status === "completed" && remainingOwnerSnapshots.length === 0;
    const next = deleteRecallSnapshot(document, snapshot.id);
    setDocument(deletedLastFormalSnapshot ? markRecallNeedsConfirmation(next) : touchRecallDraft(next));
    markDirty();
    showToast({ message: "快照已删除", variant: "status" });
    if (editingSnapshotId === snapshot.id) leaveSnapshotEditNow();
  }, [document, editingSnapshotId, episodeId, leaveSnapshotEditNow, markDirty, setDocument, showToast]);

  const undoDeleteSnapshot = useCallback(() => {
    if (!canUndo || !document || !deletedSnapshot) return;
    setDocument(touchRecallDraft(retainRecallSnapshot(document, deletedSnapshot.snapshot)));
    markDirty();
    setDeletedSnapshot(null);
  }, [canUndo, deletedSnapshot, document, markDirty, setDocument]);

  const reorder = useCallback((orderedIds: string[]) => {
    if (!document || document.episodeId !== episodeId) return;
    setDocument(touchRecallDraft(reorderRecallSnapshots(document, orderedIds)));
    markDirty();
  }, [document, episodeId, markDirty, setDocument]);

  const persistExportOrder = useCallback((order: RecallExportOrder, source: RecallExportSource) => {
    // The formal version is immutable history. The dialog supplies its source
    // so a preview reorder never writes completed snapshot ids into the draft.
    if (source !== "draft" || !document || document.episodeId !== episodeId) return;
    const ids = new Set(order.snapshotIds);
    if (ids.size !== order.snapshotIds.length || ids.size !== document.snapshots.length) return;
    const textOrder = order.textIdsBySnapshot;
    if (document.snapshots.some((snapshot) => !ids.has(snapshot.id)
      || (textOrder && !isSnapshotTextOrder(snapshot.drawings, textOrder[snapshot.id])))) return;
    const reordered = reorderRecallSnapshots(document, order.snapshotIds);
    const snapshots = reordered.snapshots.map((snapshot) =>
      withSnapshotTextOrder(snapshot, textOrder?.[snapshot.id]),
    );
    setDocument(touchRecallDraft({ ...reordered, snapshots }));
    markDirty();
  }, [document, episodeId, markDirty, setDocument]);

  const onSnapshotDrop = useCallback((event: DragEvent<HTMLLIElement>, targetId: string) => {
    const sourceId = event.dataTransfer.getData("text/recall-snapshot");
    if (!sourceId || !document || document.episodeId !== episodeId || sourceId === targetId) return;
    const ids = document.snapshots.map((snapshot) => snapshot.id);
    const sourceIndex = ids.indexOf(sourceId);
    const targetIndex = ids.indexOf(targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    ids.splice(sourceIndex, 1);
    ids.splice(targetIndex, 0, sourceId);
    reorder(ids);
  }, [document, episodeId, reorder]);

  return {
    deletedNotice: canUndo,
    removeSnapshot,
    undoDeleteSnapshot,
    onSnapshotDrop,
    persistExportOrder,
  };
}
