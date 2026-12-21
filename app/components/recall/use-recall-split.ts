import { useCallback, useState, type SetStateAction } from "react";
import type { RecallDecision, RecallDocument } from "../../lib/recall/types";
import type { SplitDraft } from "./recall-decision-sidebar";

type SplitSession = {
  episodeId: string;
  initial: SplitDraft[];
  groups: SplitDraft[];
  changed: boolean;
};

export function useRecallSplit(episodeId: string, selectedDecisionId: string | null) {
  const [session, setSession] = useState<SplitSession | null>(null);
  const owner = session?.episodeId === episodeId ? session : null;
  // A phase change can temporarily hide the decision. Keep its edits guarded.
  const splitDrafts = owner && owner.initial[0].id === selectedDecisionId ? owner.groups : null;

  const beginSplit = useCallback((document: RecallDocument, currentDecision: RecallDecision) => {
    let nextIndex = document.decisions.length + 1;
    let generatedId = `${currentDecision.id}-split-${nextIndex}`;
    while (document.decisions.some((decision) => decision.id === generatedId)) {
      nextIndex += 1;
      generatedId = `${currentDecision.id}-split-${nextIndex}`;
    }
    const initial: SplitDraft[] = [
      {
        id: currentDecision.id,
        executionIds: [...currentDecision.executionIds],
        snapshotIds: document.snapshots.filter((snapshot) => snapshot.decisionId === currentDecision.id).map((snapshot) => snapshot.id),
      },
      { id: generatedId, executionIds: [], snapshotIds: [] },
    ];
    setSession({ episodeId, initial, groups: initial, changed: false });
  }, [episodeId]);

  const setSplitDrafts = useCallback((update: SetStateAction<SplitDraft[] | null>) => {
    setSession(previous => {
      if (!previous || previous.episodeId !== episodeId) return previous;
      const groups = typeof update === "function" ? update(previous.groups) : update;
      if (!groups) return null;
      const changed = JSON.stringify(groups) !== JSON.stringify(previous.initial);
      return { ...previous, groups, changed };
    });
  }, [episodeId]);

  return { beginSplit, splitDrafts, setSplitDrafts, splitChanged: owner?.changed ?? false };
}
