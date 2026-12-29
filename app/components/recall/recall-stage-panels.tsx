"use client";

import { PanelRightOpen } from "lucide-react";
import { useState, type ReactNode, type RefObject, type ComponentProps, type SyntheticEvent } from "react";
import { candleKnowledgeAt, type Candle } from "../../lib/market/types";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import type { RecallActualMetrics } from "../../lib/recall/actual-metrics";
import type { RecallDocument, RecallPhase, RecallRetainedBundle, RecallStageNote } from "../../lib/recall/types";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import { RecallActualMetricsPanel } from "./recall-actual-metrics";
import { RecallExitEvaluations } from "./recall-exit-evaluations";
import { RecallManualEvaluations } from "./recall-manual-evaluations";
import { RecallPlanRevisionSection } from "./recall-plan-revisions";
import { RecallPlanSidebar } from "./recall-plan-sidebar";
import { RecallStrategyBindingPanel } from "./recall-strategy-binding";
import { executionLabel, formatMarketCursor } from "./recall-format";
import { RecallStageNoteEditor } from "./recall-stage-note-editor";
import "./recall-b-record.css";

type RecallKnowledgeCutoff = {
  cursor: string;
  executionCursor: string;
};

export type RecallStagePanelsProps = {
  onInspectFill?: (id: string) => void;
  plan: Pick<ComponentProps<typeof RecallPlanSidebar>,
    "entryVerb" | "input" | "missingReason" | "readOnly" | "retained" | "onChange" | "onClose" | "error" | "knownQuantity" | "failedPlanField" | "onRetryPlanSave">;
  phase: RecallPhase;
  historyMode?: boolean;
  exitAtCursor?: TradeExecution;
  instrumentMarket: string;
  positionNotes: readonly string[];
  editingSnapshotId: string | null;
  actualMetrics: RecallActualMetrics | null;
  latestCandle?: Candle;
  document: RecallDocument;
  viewedBundle?: RecallRetainedBundle;
  episode: TradeEpisode;
  displayEpisode: TradeEpisode;
  knowledgeCutoff: RecallKnowledgeCutoff;
  onSwitchPhase: (phase: RecallPhase) => void | Promise<void>;
  onChangeDocument: (document: RecallDocument) => void;
  onEvaluationValidationChange: (error: string | null) => void;
  onManualEvaluationValidityChange: (valid: boolean) => void;
  onManualEvaluationValidationChange: (error: string | null) => void;
  revisionPlanId?: string;
  onRevisionPlanIdChange: (id: string) => void;
  onRevisionValidationChange: (error: string | null) => void;
  onRevisionChangeDocument: (document: RecallDocument) => void;
  desktopPanels: boolean;
  planOpen: boolean;
  onOpenPlan: () => void;
  planToggleRef: RefObject<HTMLButtonElement | null>;
  /** Current working-graph owner, kept separate from the latest revealed fill. */
  recordLabel?: string;
  recordTitle?: string;
  saveStatus?: string;
  latestExecution?: TradeExecution;
  /** Opens the chart's existing Text tool; the record panel owns no note state. */
  onAddText?: () => void;
  /** Current ordinary note for this phase/owner, independent from plan fields. */
  stageNote?: RecallStageNote;
  noteBoundary?: RecallStageNote["knowledgeCutoff"];
  commentSide?: "buy" | "sell";
  /** Persist a note draft while retaining its original observation boundary. */
  onChangeStageNote?: (text: string) => void;
  /** Opens the existing transaction ledger without replacing the record input. */
  onOpenLedger?: () => void;
  revealedCount?: number;
};

function RecallPlanSecondaryDetails({ summary, children, initialOpen = false }: { summary: string; children: ReactNode; initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  return <details open={open} className="recall-plan-secondary-group" onToggle={(event: SyntheticEvent<HTMLDetailsElement>) => setOpen(event.currentTarget.open)}>
    <summary>{summary}</summary>
    {children}
  </details>;
}

export function RecallStagePanels({
  plan,
  phase,
  historyMode = false,
  exitAtCursor,
  instrumentMarket,
  positionNotes,
  editingSnapshotId,
  actualMetrics,
  latestCandle,
  document,
  viewedBundle,
  episode,
  displayEpisode,
  knowledgeCutoff,
  onSwitchPhase,
  onChangeDocument,
  onEvaluationValidationChange,
  onManualEvaluationValidityChange,
  onManualEvaluationValidationChange,
  revisionPlanId,
  onRevisionPlanIdChange,
  onRevisionValidationChange,
  onRevisionChangeDocument,
  desktopPanels,
  planOpen,
  onOpenPlan,
  planToggleRef,
  recordLabel,
  onInspectFill,
  latestExecution,
  recordTitle, saveStatus,
  onAddText,
  stageNote,
  noteBoundary,
  commentSide,
  onChangeStageNote,
  onOpenLedger,
  revealedCount,
}: RecallStagePanelsProps) {
  const noteReadOnly = historyMode || Boolean(editingSnapshotId) || !onChangeStageNote;
  const stageNoteContent = <RecallStageNoteEditor
    instrumentMarket={instrumentMarket}
    phase={phase}
    note={stageNote}
    commentSide={commentSide}
    readOnly={noteReadOnly}
    hasSeenFuture={document.working.hasSeenFuture === true}
    knowledgeCutoff={noteBoundary ?? knowledgeCutoff}
    onChange={onChangeStageNote}
  />;
  return <>
    <RecallPlanSidebar
      {...plan}
      hidden={!planOpen}
      phase={phase}
      compactReadOnly={phase !== "pre-entry"}
      hasSeenFuture={document.working.hasSeenFuture}
      primaryContent={phase === "pre-entry" ? <RecallStrategyBindingPanel
        phase={phase}
        document={document}
        knowledgeCutoff={knowledgeCutoff}
        episode={displayEpisode}
        readOnly={historyMode || Boolean(editingSnapshotId)}
        onChangeDocument={onChangeDocument}
      /> : <div className="recall-plan-primary-content">
        {phase === "holding" && exitAtCursor && <section aria-label="本次退出">
          <h3>退出记录</h3>
          <p>{formatMarketCursor(exitAtCursor.executedAt, instrumentMarket).slice(0, executionHasExactTime(exitAtCursor) ? 16 : 10)} · {executionLabel(exitAtCursor)}</p>
          <button type="button" className="recall-secondary-action" onClick={() => void onSwitchPhase("post-review")}>揭示完整历史并评价退出</button>
        </section>}
        {!editingSnapshotId && positionNotes.length > 0 && <p role="status">{positionNotes.join("；")}</p>}
        {editingSnapshotId
          ? <RecallActualMetricsPanel metrics={actualMetrics} phase={phase} retained />
          : actualMetrics && <RecallActualMetricsPanel metrics={actualMetrics} phase={phase} compact
            markTime={latestCandle && formatMarketCursor(candleKnowledgeAt(latestCandle), instrumentMarket).slice(0, 16)} />}
        {phase === "post-review" && <RecallExitEvaluations
          key={`evaluations:${episode.id}`}
          document={viewedBundle ? { ...document, decisions: viewedBundle.decisions } : document}
          episode={displayEpisode}
          phase={phase}
          knowledgeCutoff={knowledgeCutoff}
          hasSeenFuture={document.working.hasSeenFuture === true}
          readOnly={historyMode || Boolean(editingSnapshotId)}
          evaluationRevisionIds={editingSnapshotId ? viewedBundle?.evaluationRevisionIds ?? [] : undefined}
          onValidationChange={onEvaluationValidationChange}
          onChangeDocument={onChangeDocument}
        />}
        {phase === "post-review" && <RecallStrategyBindingPanel
          phase={phase}
          document={viewedBundle ? { ...document, decisions: viewedBundle.decisions } : document}
          knowledgeCutoff={knowledgeCutoff}
          episode={displayEpisode}
          readOnly={historyMode || Boolean(editingSnapshotId)}
          onChangeDocument={onChangeDocument}
        />}
        {phase === "post-review" && <RecallManualEvaluations
          document={document}
          episode={displayEpisode}
          phase={phase}
          target={{ scope: "episode", decisionId: null, episodeId: episode.id }}
          knowledgeCutoff={knowledgeCutoff}
          hasSeenFuture={document.working.hasSeenFuture === true}
          readOnly={historyMode || Boolean(editingSnapshotId)}
          manualEvaluationRevisionIds={editingSnapshotId ? viewedBundle?.manualEvaluationRevisionIds ?? [] : undefined}
          onValidityChange={onManualEvaluationValidityChange}
          onValidationChange={onManualEvaluationValidationChange}
          onChangeDocument={onChangeDocument}
        />}
      </div>}
      secondaryContent={phase === "pre-entry" ? undefined : <RecallPlanSecondaryDetails key={`plan-secondary:${phase}`} summary={phase === "post-review" ? "完整实际结果、计划与修订" : "计划修订与来源详情"}>
        {!editingSnapshotId && actualMetrics && <RecallActualMetricsPanel metrics={actualMetrics} phase={phase}
          markTime={latestCandle && formatMarketCursor(candleKnowledgeAt(latestCandle), instrumentMarket).slice(0, 16)} />}
        <div hidden={historyMode || Boolean(editingSnapshotId) || !document.plans?.versions.length}>
          <RecallPlanRevisionSection
            key={`revision:${episode.id}`}
            document={document} episode={episode} phase={phase}
            knowledgeCutoff={knowledgeCutoff}
            hasSeenFuture={document.working.hasSeenFuture === true}
            planId={revisionPlanId} onPlanIdChange={onRevisionPlanIdChange}
            onValidationChange={onRevisionValidationChange}
            onChangeDocument={onRevisionChangeDocument}
          />
        </div>

      </RecallPlanSecondaryDetails>}
      recordLabel={recordLabel}
      latestExecution={latestExecution}
      onInspectFill={onInspectFill}
      onAddText={onAddText}
      stageNoteContent={stageNoteContent}
      onOpenLedger={onOpenLedger}
      revealedCount={revealedCount}
      onSwitchPhase={editingSnapshotId ? undefined : onSwitchPhase}
      recordTitle={recordTitle}
      saveStatus={saveStatus}
    />
    {desktopPanels && !planOpen && (
      <button type="button" className="recall-panel-rail" aria-label="展开计划侧栏" aria-expanded={false}
        onClick={() => { onOpenPlan(); planToggleRef.current?.focus(); }}>
        <PanelRightOpen size={17} /><span>计划侧栏</span>
      </button>
    )}
  </>;
}
