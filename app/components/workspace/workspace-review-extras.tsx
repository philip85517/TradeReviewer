"use client";

import type { ComponentProps } from "react";
import type { EpisodeNotesProps } from "../review/episode-notes-panel";
import { RuleChecks } from "../review/rule-checks";
import { TagSuggestionPanel } from "../insights/tag-suggestion-panel";
import { trackedRuleCandidates } from "../../lib/reviews/review-summary";
import type { useWorkspaceTagSuggestions } from "./use-workspace-tag-suggestions";
import type { TradeEpisode } from "../../lib/trades/types";

type Extras = ReturnType<typeof useWorkspaceTagSuggestions> & {
  tradeLibraryEntries: Parameters<typeof trackedRuleCandidates>[0];
  suggestionsHydrated: boolean;
  reviewsHydrated: boolean;
  episodeContexts: ComponentProps<typeof TagSuggestionPanel>["episodeContexts"];
  openLibraryEpisode: (instrumentId: string, episodeId: string) => void;
};

export function createWorkspaceReviewExtras({
  tradeLibraryEntries, suggestionsHydrated, reviewsHydrated, tagSuggestions, openLibraryEpisode,
  episodeContexts, confirmSuggestion, editSuggestion, rejectSuggestion, revokeSuggestion,
}: Extras) {
  return (episode: TradeEpisode): Pick<EpisodeNotesProps, "ruleContent" | "suggestions"> => {
    const candidates = trackedRuleCandidates(tradeLibraryEntries, episode.id);
    const suggestions = suggestionsHydrated && reviewsHydrated
      ? tagSuggestions.filter(item => item.episodeId === episode.id) : [];
    return {
      ruleContent: (draft, update) => (
        <RuleChecks candidates={candidates} checks={draft.review.ruleChecks ?? []}
          onChange={update} onOpenSource={openLibraryEpisode} />
      ),
      suggestions: suggestions.length ? onBusyChange => (
        <details className="review-episode-suggestions">
          <summary>本回合标签建议（{suggestions.filter(item => item.status === "suggested").length}）</summary>
          <TagSuggestionPanel onBusyChange={onBusyChange} suggestions={suggestions} episodeContexts={episodeContexts}
            onConfirm={confirmSuggestion} onEdit={editSuggestion} onReject={rejectSuggestion}
            onRevoke={revokeSuggestion} onOpenEpisode={openLibraryEpisode} />
        </details>
      ) : undefined,
    };
  };
}
