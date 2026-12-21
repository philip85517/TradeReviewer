import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { DailyCandleRecord } from "../../lib/market/contracts";
import { buildCachedTagSuggestions, type TagSuggestionCache } from "../../lib/insights/tag-suggestion-cache";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { createEmptyEpisodeReviewRecord } from "../../lib/reviews/review-metrics";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import { ApiTagSuggestionRepository } from "../../lib/storage/sqlite-repositories";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { TradeLibraryEntry } from "../../lib/trades/library";

export type WorkspaceTagSuggestionsInput = {
  needsTagSuggestions: boolean;
  tradeLibraryEntries: readonly TradeLibraryEntry[];
  marketDataCandles: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>;
  suggestionDecisions: readonly TagSuggestionRecord[];
  setSuggestionDecisions: Dispatch<SetStateAction<TagSuggestionRecord[]>>;
  episodeReviews: Readonly<Record<string, EpisodeReviewRecord>>;
  setEpisodeReviews: Dispatch<SetStateAction<Record<string, EpisodeReviewRecord>>>;
  storageClient: SqliteHttpClient;
};

export function useWorkspaceTagSuggestions({
  needsTagSuggestions,
  tradeLibraryEntries,
  marketDataCandles,
  suggestionDecisions,
  setSuggestionDecisions,
  episodeReviews,
  setEpisodeReviews,
  storageClient,
}: WorkspaceTagSuggestionsInput) {
  // The previous cache is only a performance hint. Publish it after commit
  // so an interrupted render never displaces the active workspace's entries.
  const [cache] = useState(() => {
    let previous: TagSuggestionCache | undefined;
    return {
      read: () => previous,
      publish: (next: TagSuggestionCache) => { previous = next; },
    };
  });
  const [suggestionGeneratedAt] = useState(() => new Date().toISOString());
  const suggestionRepository = useMemo(
    () => new ApiTagSuggestionRepository(storageClient),
    [storageClient],
  );
  const tagSuggestionsResult = useMemo(
    () => needsTagSuggestions ? buildCachedTagSuggestions(
      cache.read(),
      tradeLibraryEntries,
      marketDataCandles,
      suggestionDecisions,
      suggestionGeneratedAt,
    ) : undefined,
    [
      cache,
      needsTagSuggestions,
      marketDataCandles,
      suggestionDecisions,
      suggestionGeneratedAt,
      tradeLibraryEntries,
    ],
  );
  useEffect(() => {
    if (tagSuggestionsResult) cache.publish(tagSuggestionsResult.cache);
  }, [cache, tagSuggestionsResult]);
  const tagSuggestions = tagSuggestionsResult?.suggestions ?? [];

  const acceptSuggestion = useCallback(async (
    suggestion: TagSuggestionRecord,
    finalTagId: string,
    status: "confirmed" | "edited",
  ) => {
    const decidedAt = new Date().toISOString();
    const decided: TagSuggestionRecord = {
      ...suggestion,
      status,
      finalTagId,
      decidedAt,
    };
    const current =
      episodeReviews[suggestion.episodeId] ??
      createEmptyEpisodeReviewRecord(
        suggestion.episodeId,
        suggestion.instrumentId,
        decidedAt,
      );
    const review: EpisodeReviewRecord = {
      ...current,
      tagDictionaryVersion: suggestion.tagDictionaryVersion,
      updatedAt: decidedAt,
      confirmedTagIds: [
        ...new Set([...current.confirmedTagIds, finalTagId]),
      ],
    };
    await storageClient.putSuggestionDecision({ suggestion: decided, review });
    setSuggestionDecisions((records) => [
      ...records.filter(({ id }) => id !== decided.id),
      decided,
    ]);
    setEpisodeReviews((records) => ({
      ...records,
      [review.episodeId]: review,
    }));
  }, [episodeReviews, setEpisodeReviews, setSuggestionDecisions, storageClient]);

  const confirmSuggestion = useCallback(
    (suggestion: TagSuggestionRecord) => acceptSuggestion(suggestion, suggestion.tagId, "confirmed"),
    [acceptSuggestion],
  );

  const editSuggestion = useCallback(
    (suggestion: TagSuggestionRecord, finalTagId: string) => acceptSuggestion(suggestion, finalTagId, "edited"),
    [acceptSuggestion],
  );

  const rejectSuggestion = useCallback(async (suggestion: TagSuggestionRecord) => {
    const decided: TagSuggestionRecord = {
      ...suggestion,
      status: "rejected",
      finalTagId: null,
      decidedAt: new Date().toISOString(),
    };
    await suggestionRepository.put(decided);
    setSuggestionDecisions((records) => [
      ...records.filter(({ id }) => id !== decided.id),
      decided,
    ]);
  }, [setSuggestionDecisions, suggestionRepository]);

  const revokeSuggestion = useCallback(async (suggestion: TagSuggestionRecord) => {
    const finalTagId = suggestion.finalTagId ?? suggestion.tagId;
    const current = episodeReviews[suggestion.episodeId];
    if (!current) throw new Error("该回合记录已变化，请刷新后重试。");
    const supportedElsewhere = suggestionDecisions.some(item => item.id !== suggestion.id &&
      item.episodeId === suggestion.episodeId && (item.status === "confirmed" || item.status === "edited") &&
      (item.finalTagId ?? item.tagId) === finalTagId);
    const decidedAt = new Date().toISOString();
    const decided: TagSuggestionRecord = { ...suggestion, status: "rejected", finalTagId: null, decidedAt };
    const review: EpisodeReviewRecord = {
      ...current,
      updatedAt: decidedAt,
      confirmedTagIds: supportedElsewhere ? current.confirmedTagIds : current.confirmedTagIds.filter(id => id !== finalTagId),
    };
    await storageClient.putSuggestionDecision({ suggestion: decided, review });
    setSuggestionDecisions(records => records.map(item => item.id === decided.id ? decided : item));
    setEpisodeReviews(records => ({ ...records, [review.episodeId]: review }));
  }, [episodeReviews, setEpisodeReviews, setSuggestionDecisions, suggestionDecisions, storageClient]);

  return {
    tagSuggestions,
    confirmSuggestion,
    editSuggestion,
    rejectSuggestion,
    revokeSuggestion,
  };
}
