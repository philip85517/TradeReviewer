import { planValidationMessage } from "./recall-plan-validation";
import {
  useMemo,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { applyRecallSizing } from "../../lib/recall/sizing";
import { calculateRecallPlan, upsertRecallPlanDraft } from "../../lib/recall/plans";
import { getRecallBundlePlans } from "../../lib/recall/retained-bundles";
import type {
  RecallDecision,
  RecallDocument,
  RecallPhase,
  RecallPlanDraft,
  RecallPlanInput,
  RecallPlanVersion,
  RecallRetainedBundle,
  RecallSnapshot,
} from "../../lib/recall/types";
import { emptyRecallPlanInput } from "./recall-plan-sidebar";
import { type RecallPanelAction } from "./recall-panel-state";
import { nowIso, touchRecallDraft } from "./recall-draft";
import type { Instrument, TradeEpisode } from "../../lib/trades/types";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";

type PlanEdit = { input: RecallPlanInput; error: string | null };

type PlanPriceLine = { id: string; price: number; title: string };

export type RecallPlanOptions = {
  episode: TradeEpisode;
  instrument: Instrument;
  document: RecallDocument | null;
  replay: RecallReplayCursor | null;
  phase: RecallPhase;
  selectedDecisionId: string | "global" | null;
  editingSnapshotId: string | null;
  viewedSnapshot: RecallSnapshot | undefined;
  viewedBundle: RecallRetainedBundle | undefined;
  planEdits: Record<string, PlanEdit>;
  selectedRevisionPlanId: string | undefined;
  initialPlanFreezeEpisode: string | null;
  initialPlanFreezeEpisodeRef: RefObject<string | null>;
  setDocument: Dispatch<SetStateAction<RecallDocument | null>>;
  setPlanEdits: Dispatch<SetStateAction<Record<string, PlanEdit>>>;
  setPlaying: Dispatch<SetStateAction<boolean>>;
  requestPlanFocus: (label: string) => void;
  setRevisionDragError: Dispatch<SetStateAction<string | null>>;
  markDirty: () => void;
  updateRecallPanelState: (action: RecallPanelAction) => void;
  openPlanAndCloseMore: () => void;
  planToggleRef: RefObject<HTMLButtonElement | null>;
};

export type RecallPlan = {
  openingSide: "buy" | "sell";
  openingDecisions: RecallDecision[];
  planDecisionId: string | undefined;
  planDraft: RecallPlanDraft | undefined;
  frozenPlan: RecallPlanVersion | undefined;
  planEdit: PlanEdit | undefined;
  snapshotPlan: RecallPlanVersion | undefined;
  snapshotPlanAmbiguous: boolean;
  planInput: RecallPlanInput | null;
  planReadOnly: boolean;
  revisionPlanId: string | undefined;
  chartPlanEditable: boolean;
  planPriceLines: PlanPriceLine[];
  editPlan: (input: RecallPlanInput) => void;
  closePlan: () => void;
  selectPlanPrice: (id: string) => void;
  changePlanPrice: (id: string, price: string) => void;
};

export function useRecallPlan({
  episode,
  instrument,
  document,
  replay,
  phase,
  selectedDecisionId,
  editingSnapshotId,
  viewedSnapshot,
  viewedBundle,
  planEdits,
  selectedRevisionPlanId,
  initialPlanFreezeEpisode,
  initialPlanFreezeEpisodeRef,
  setDocument,
  setPlanEdits,
  setPlaying,
  requestPlanFocus,
  setRevisionDragError,
  markDirty,
  updateRecallPanelState,
  openPlanAndCloseMore,
  planToggleRef,
}: RecallPlanOptions): RecallPlan {
  const openingSide = episode.direction === "short" ? "sell" : "buy";
  const openingExecutionIds = useMemo(
    () => new Set(episode.executions.filter(fill => fill.side === openingSide).map(fill => fill.id)),
    [episode.executions, openingSide],
  );
  const openingDecisions = document?.decisions.filter(decision =>
    decision.executionIds.some(id => openingExecutionIds.has(id)),
  ) ?? [];
  const planDecisionId = openingDecisions.find(decision => decision.id === selectedDecisionId)?.id
    ?? openingDecisions[0]?.id;
  const associatedPlanIds = document?.planAssociations
    ?.filter(link => link.status === "linked" && link.decisionId === planDecisionId)
    .map(link => link.planId);
  const ownsPlan = (plan: RecallPlanDraft): boolean => associatedPlanIds?.includes(plan.planId)
    || (!document?.planAssociations?.some(link => link.planId === plan.planId)
      && plan.decisionId === planDecisionId);
  const planDraft = document?.plans?.drafts.find(ownsPlan);
  const frozenPlan = document?.plans?.versions.find(plan => ownsPlan(plan) && plan.kind === "initial");
  const planEdit = planDecisionId ? planEdits[planDecisionId] : undefined;
  const snapshotVersions = document && viewedBundle ? getRecallBundlePlans(document, viewedBundle) : [];
  // A bundle can contain several entry lineages. Resolve the captured owner,
  // never today's mutable plan associations or document array order.
  const capturedOwner = viewedBundle?.decisions.find(decision => decision.id === viewedSnapshot?.decisionId);
  const ownedSnapshotVersions = capturedOwner
    ? snapshotVersions.filter(version => version.decisionId === capturedOwner.id)
    : [];
  const snapshotPlan = ownedSnapshotVersions.length === 1
    ? ownedSnapshotVersions[0]
    : snapshotVersions.length === 1 ? snapshotVersions[0] : undefined;
  const snapshotPlanAmbiguous = Boolean(editingSnapshotId && !snapshotPlan && snapshotVersions.length > 1);
  const planInput = editingSnapshotId
    ? snapshotPlan?.input ?? null
    : frozenPlan?.input ?? planEdit?.input ?? planDraft?.input
      ?? (phase === "pre-entry" && planDecisionId ? emptyRecallPlanInput(instrument.currency) : null);
  const planReadOnly = phase !== "pre-entry" || Boolean(frozenPlan) || Boolean(editingSnapshotId)
    || initialPlanFreezeEpisode === episode.id;
  const revisionPlanId = selectedRevisionPlanId ?? planDraft?.planId ?? frozenPlan?.planId;
  const revisionDraft = document?.plans?.drafts.find(draft =>
    draft.planId === revisionPlanId && draft.kind !== "initial",
  );
  const holdingPlan = phase === "holding" && !editingSnapshotId ? revisionDraft : undefined;
  const chartPlanInput = holdingPlan?.input ?? planInput;
  const chartPlanEditable = Boolean(holdingPlan) || !planReadOnly;
  const planPriceLines = useMemo<PlanPriceLine[]>(() => {
    if (!chartPlanInput || chartPlanInput.priceBasis !== "raw") return [];
    return [
      { id: "entry", price: chartPlanInput.entry, title: "计划入场" },
      { id: "stop", price: chartPlanInput.initialStop, title: "初始止损" },
      { id: "target", price: chartPlanInput.targets[0]?.price, title: "止盈目标" },
    ]
      .filter(line => line.price && /^\d+(\.\d+)?$/.test(line.price) && Number(line.price) > 0)
      .map(line => ({ ...line, price: Number(line.price) }));
  }, [chartPlanInput]);

  const editPlan = (input: RecallPlanInput) => {
    if (!document || !replay || !planDecisionId || planReadOnly
      || initialPlanFreezeEpisodeRef.current === episode.id) return;
    try {
      setRevisionDragError(null);
      const issues = calculateRecallPlan(input).issues;
      if (issues.length) throw new Error(issues.map(issue => planValidationMessage(issue.message)).join("；"));
      const draft: RecallPlanDraft = {
        ...(planDraft ?? {
          id: `plan-draft-${crypto.randomUUID()}`,
          planId: `plan-${crypto.randomUUID()}`,
          decisionId: planDecisionId,
          kind: "initial" as const,
        }),
        input,
        recordedPhase: phase,
        source: "retrospective",
        recordedAt: nowIso(),
        knowledgeCutoff: { cursor: replay.cursor, executionCursor: replay.executionCursor },
        hasSeenFuture: document.working.hasSeenFuture === true,
      };
      const next = upsertRecallPlanDraft(document, draft);
      setDocument(touchRecallDraft(next));
      setPlanEdits(current => ({ ...current, [planDecisionId]: { input, error: null } }));
      markDirty();
    } catch (error) {
      setPlanEdits(current => ({
        ...current,
        [planDecisionId]: {
          input,
          error: error instanceof Error ? planValidationMessage(error.message) : "计划输入无效",
        },
      }));
    }
  };

  const closePlan = () => {
    updateRecallPanelState({ type: "close-plan" });
    planToggleRef.current?.focus();
  };

  const selectPlanPrice = (id: string) => {
    setPlaying(false);
    openPlanAndCloseMore();
    const label = { entry: "计划入场", stop: "初始止损", target: "止盈目标" }[id];
    if (label && chartPlanEditable) requestPlanFocus(label);
  };

  const changePlanPrice = (id: string, price: string) => {
    setPlaying(false);
    if (!chartPlanInput || !chartPlanEditable) return;
    const next = id === "entry" ? { ...chartPlanInput, entry: price }
      : id === "stop" ? { ...chartPlanInput, initialStop: price }
        : id === "target" ? {
          ...chartPlanInput,
          targets: chartPlanInput.targets.map((target, index) => index === 0 ? { ...target, price } : target),
        }
          : null;
    if (!next) return;
    const sized = applyRecallSizing(next);
    const issues = calculateRecallPlan(sized).issues;
    if (issues.length) {
      setRevisionDragError(issues.map(issue => planValidationMessage(issue.message)).join("；"));
      return;
    }
    setRevisionDragError(null);
    if (!holdingPlan || !document || !replay) {
      editPlan(sized);
      return;
    }
    try {
      const updated = upsertRecallPlanDraft(document, {
        ...holdingPlan,
        input: sized,
        recordedAt: nowIso(),
        recordedPhase: phase,
        knowledgeCutoff: { cursor: replay.cursor, executionCursor: replay.executionCursor },
        hasSeenFuture: document.working.hasSeenFuture === true,
      });
      setDocument(touchRecallDraft(updated));
      markDirty();
      setRevisionDragError(null);
    } catch (error) {
      setRevisionDragError(error instanceof Error ? planValidationMessage(error.message) : "计划线调整无效");
    }
  };

  return {
    openingSide,
    openingDecisions,
    planDecisionId,
    planDraft,
    frozenPlan,
    planEdit,
    snapshotPlan,
    snapshotPlanAmbiguous,
    planInput,
    planReadOnly,
    revisionPlanId,
    chartPlanEditable,
    planPriceLines,
    editPlan,
    closePlan,
    selectPlanPrice,
    changePlanPrice,
  };
}
