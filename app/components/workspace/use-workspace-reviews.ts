import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { summarizeRecallDocument, type RecallReviewSummary } from "../../lib/recall/summary";
import { fetchRecallReviewSummaries } from "../../lib/recall/summary-client";
import type { RecallDocument } from "../../lib/recall/types";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import { ApiEpisodeReviewRepository } from "../../lib/storage/sqlite-repositories";
import type { StorageState, WorkspaceView } from "./workspace-bootstrap";

const drawingSaveMessage = "复盘状态尚未保存，请点击“重试保存复盘状态”后再完成本回合。";

export function useWorkspaceReviews({
  storageClient, activeView, storageState, isScoped,
}: {
  storageClient: SqliteHttpClient;
  activeView: WorkspaceView;
  storageState: StorageState;
  isScoped: boolean;
}) {
  const reviewRepository = useMemo(
    () => new ApiEpisodeReviewRepository(storageClient),
    [storageClient],
  );
  const [episodeReviews, setEpisodeReviews] = useState<
    Record<string, EpisodeReviewRecord>
  >({});
  const [recallSummariesByEpisode, setRecallSummariesByEpisode] = useState<Record<string, RecallReviewSummary>>({});
  const recallSaveSequence = useRef(0);
  const recallSavedEpisodes = useRef<Record<string, number>>({});
  const summariesLoaded = useRef(false);
  const handleRecallSaved = useCallback((document: RecallDocument) => {
    const summary = summarizeRecallDocument(document);
    recallSavedEpisodes.current[summary.episodeId] = ++recallSaveSequence.current;
    setRecallSummariesByEpisode(current => ({ ...current, [summary.episodeId]: summary }));
  }, []);

  // A read belongs to the full workspace, not to the page that started it.
  // Only losing that scope or unmounting revokes the pending result.
  const canReadSummaries = !isScoped && storageState === "ready";
  const dashboard = activeView === "dashboard";
  const pendingRead = useRef<Promise<RecallReviewSummary[]> | null>(null);
  useEffect(() => () => { pendingRead.current = null; }, [canReadSummaries]);
  useEffect(() => {
    if (!canReadSummaries || pendingRead.current || (!dashboard && summariesLoaded.current)) return;
    const requestedAtSequence = recallSaveSequence.current;
    const request = fetchRecallReviewSummaries();
    pendingRead.current = request;
    void request.then(summaries => {
      if (pendingRead.current !== request) return;
      summariesLoaded.current = true;
      setRecallSummariesByEpisode(current => {
        const next = { ...current };
        for (const summary of summaries) {
          // A slow response must not replace a document just saved in this session.
          if ((recallSavedEpisodes.current[summary.episodeId] ?? 0) > requestedAtSequence) continue;
          const previous = current[summary.episodeId];
          if (!previous || Date.parse(summary.updatedAt) > Date.parse(previous.updatedAt)) next[summary.episodeId] = summary;
        }
        return next;
      });
    }).catch(() => {
      // Summaries enhance the homepage; outages retain the last confirmed state.
    }).finally(() => {
      if (pendingRead.current === request) pendingRead.current = null;
    });
  }, [canReadSummaries, dashboard]);

  async function saveReview(
    record: EpisodeReviewRecord,
    activeState: EpisodeReviewState,
    drawingError: string | undefined,
    flushLatestDrawingState: (state: EpisodeReviewState) => Promise<void>,
  ) {
    const finishing = record.review.completed || record.review.deferredReason?.trim();
    if (finishing && record.episodeId === activeState.episodeId) {
      if (drawingError) throw new Error(drawingSaveMessage);
      try {
        await flushLatestDrawingState(activeState);
      } catch {
        throw new Error(drawingSaveMessage);
      }
    }
    const persisted = await reviewRepository.put(record);
    if (!persisted) throw new Error("复盘记录已更新，本次保存未被接受，请重新载入后重试");
    setEpisodeReviews((current) => {
      const visible = current[record.episodeId];
      if (
        visible &&
        Date.parse(visible.updatedAt) > Date.parse(record.updatedAt)
      ) {
        return current;
      }
      return {
        ...current,
        [record.episodeId]: record,
      };
    });
  }

  return {
    episodeReviews, setEpisodeReviews, recallSummariesByEpisode,
    setRecallSummariesByEpisode, handleRecallSaved, saveReview,
  };
}
