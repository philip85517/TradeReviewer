"use client";

import { lazy, Suspense, type ComponentProps, type ReactNode, type RefObject } from "react";

import { LibraryScopeControls } from "../library/library-scope-controls";
import type { ReviewSummaryRange } from "../../lib/reviews/review-summary";
import type { useWorkspaceInsights } from "./use-workspace-insights";
import type { WorkspaceInsightsPatternsProps } from "./workspace-insights-patterns";
import type { PatternInsights } from "../insights/pattern-insights";
import type { ReviewSummary } from "../insights/review-summary";

const LazyReviewSummary = lazy(() => import("../insights/review-summary").then(module => ({ default: module.ReviewSummary })));
const LazyWorkspaceInsightsPatterns = lazy(() => import("./workspace-insights-patterns").then(module => ({ default: module.WorkspaceInsightsPatterns })));

type ReviewSummaryProps = ComponentProps<typeof ReviewSummary>;

type SummaryProps = Pick<ReviewSummaryProps,
  | "fxSnapshot"
  | "fxLoading"
  | "globalTools"
  | "scopeTools"
  | "onImport"
  | "entries"
  | "accountOptions"
  | "onOpenEpisode"
>;

type PatternInsightsProps = ComponentProps<typeof PatternInsights>;
type PatternProps = Pick<PatternInsightsProps,
  | "onConfirmSuggestion"
  | "onEditSuggestion"
  | "onRejectSuggestion"
  | "onRevokeSuggestion"
  | "initialOutcomeView"
  | "initialEpisodeGroups"
> & Pick<WorkspaceInsightsPatternsProps, "historyReadIssue" | "onRetryHistory"> & {
  suggestions: ReturnType<typeof useWorkspaceInsights>["patternInputs"]["suggestionDecisions"];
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
    return (
      <Suspense fallback={fallback}>
        <LazyWorkspaceInsightsPatterns
          {...insights.patternInputs}
          range={range}
          summaryScope={insights.summaryScope}
          strategyReturn={insights.strategyReturn}
          historyReadIssue={pattern.historyReadIssue}
          onRetryHistory={pattern.onRetryHistory}
          suggestions={pattern.suggestions}
          suggestionsReady={pattern.suggestionsReady}
          insightEpisodeContexts={insights.insightEpisodeContexts}
          onOpenEpisode={summary.onOpenEpisode}
          initialOutcomeView={pattern.initialOutcomeView ?? "overall"}
          initialEpisodeGroups={pattern.initialEpisodeGroups}
          category={insights.patternCategory}
          onCategoryChange={insights.setPatternCategory}
          onConfirmSuggestion={pattern.onConfirmSuggestion}
          onEditSuggestion={pattern.onEditSuggestion}
          onRejectSuggestion={pattern.onRejectSuggestion}
          onRevokeSuggestion={pattern.onRevokeSuggestion}
        />
      </Suspense>
    );
  };

  return (
    <div className="scoped-insights-page" ref={insightsPage}>
      <Suspense fallback={fallback}>
        <LazyReviewSummary
          {...summary}
          today={insights.today}
          analysis={insights.analysis}
          scopeControls={<LibraryScopeControls analysis scope={insights.analysis.scope}
            accountOptions={insights.analysis.accountOptions} simulationRunOptions={insights.analysis.runOptions}
            originalCurrency={insights.analysis.leaf?.scope.currency} onChange={insights.analysis.changeScope} />}
          unifiedHeader
          activeTab={insights.insightsTab}
          onTabChange={insights.setInsightsTab}
          filterStore={{ filters: insights.summaryFilters, setFilters: insights.setSummaryFilters }}
          draftStore={{ drafts: insights.summaryDrafts, setDrafts: insights.setSummaryDrafts }}
          scopeId={insights.summaryScope}
          onScopeChange={insights.setRequestedSummaryScope}
          client={insights.summaryClient}
          onBeforeOpenEpisode={insights.captureSummaryReturn}
          summaryReturn={insights.summaryReturn}
          onSummaryReturnConsumed={insights.consumeSummaryReturn}
        >
          {renderScopedInsights}
        </LazyReviewSummary>
      </Suspense>
    </div>
  );
}
