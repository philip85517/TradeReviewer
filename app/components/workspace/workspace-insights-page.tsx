"use client";

import { lazy, Suspense, type ComponentProps, type ReactNode, type RefObject } from "react";

import type { ReviewSummaryRange } from "../../lib/reviews/review-summary";
import type { useWorkspaceInsights } from "./use-workspace-insights";
import type { PatternInsights } from "../insights/pattern-insights";
import type { ReviewSummary } from "../insights/review-summary";

const LazyReviewSummary = lazy(() => import("../insights/review-summary").then(module => ({ default: module.ReviewSummary })));
const LazyPatternInsights = lazy(() => import("../insights/pattern-insights").then(module => ({ default: module.PatternInsights })));

type ReviewSummaryProps = ComponentProps<typeof ReviewSummary>;
type PatternInsightsProps = ComponentProps<typeof PatternInsights>;

type SummaryProps = Pick<ReviewSummaryProps,
  | "scopeControls"
  | "globalTools"
  | "scopeTools"
  | "onImport"
  | "entries"
  | "accountOptions"
  | "onOpenEpisode"
>;

type PatternProps = Pick<PatternInsightsProps,
  | "suggestions"
  | "onConfirmSuggestion"
  | "onEditSuggestion"
  | "onRejectSuggestion"
  | "onRevokeSuggestion"
  | "initialOutcomeView"
> & {
  suggestionsReady: boolean;
};

export type WorkspaceInsightsPageProps = {
  insights: ReturnType<typeof useWorkspaceInsights>;
  insightsPage: RefObject<HTMLDivElement | null>;
  summary: SummaryProps;
  pattern: PatternProps;
  fallback: ReactNode;
};

export function WorkspaceInsightsPage({
  insights,
  insightsPage,
  summary,
  pattern,
  fallback,
}: WorkspaceInsightsPageProps) {
  const renderScopedInsights = (range: ReviewSummaryRange) => {
    const { facts, report, ids } = insights.scopedInsightForRange(range);
    return (
      <Suspense fallback={fallback}>
        <LazyPatternInsights
          report={report}
          facts={facts}
          strategyReturn={insights.strategyReturn}
          scopedEpisodeIds={ids}
          suggestions={pattern.suggestionsReady
            ? pattern.suggestions.filter(suggestion => ids.has(suggestion.episodeId))
            : []}
          episodeContexts={insights.insightEpisodeContexts}
          onConfirmSuggestion={pattern.onConfirmSuggestion}
          onEditSuggestion={pattern.onEditSuggestion}
          onRejectSuggestion={pattern.onRejectSuggestion}
          onRevokeSuggestion={pattern.onRevokeSuggestion}
          onOpenEpisode={summary.onOpenEpisode}
          initialOutcomeView={pattern.initialOutcomeView ?? "overall"}
          category={insights.patternCategory}
          onCategoryChange={insights.setPatternCategory}
        />
      </Suspense>
    );
  };

  return (
    <div className="scoped-insights-page" ref={insightsPage}>
      <Suspense fallback={fallback}>
        <LazyReviewSummary
          {...summary}
          unifiedHeader
          activeTab={insights.insightsTab}
          onTabChange={insights.setInsightsTab}
          filterStore={{ filters: insights.summaryFilters, setFilters: insights.setSummaryFilters }}
          draftStore={{ drafts: insights.summaryDrafts, setDrafts: insights.setSummaryDrafts }}
          scopeId={insights.summaryScope}
          onScopeChange={insights.setRequestedSummaryScope}
          client={insights.summaryClient}
        >
          {renderScopedInsights}
        </LazyReviewSummary>
      </Suspense>
    </div>
  );
}
