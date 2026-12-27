"use client";

import {
  ClipboardPenLine,
  CircleAlert,
  CircleCheck,
  Split,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { orderedRecallExecutions } from "../../lib/replay/recall-replay";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import type {
  RecallDecision,
  RecallDocument,
  RecallSnapshot,
} from "../../lib/recall/types";
import type { Instrument, TradeEpisode, TradeExecution } from "../../lib/trades/types";

import { executionLabel, formatMarketCursor, snapshotMarketTime } from "./recall-format";
import { decisionDraftFor } from "./recall-draft";

export type SplitDraft = {
  id: string;
  executionIds: string[];
  snapshotIds: string[];
};

export type DecisionSelectionOptions = {
  /** A chart marker selected an explicit fill boundary; never resume a later draft cursor. */
  boundaryExecutionId?: string;
  /** Keep the currently known market bars when the clicked fill is already
   * visible. This lets the user inspect its note without losing the bar that
   * anchored the marker after an intraday-to-daily remap. */
  preserveVisibleMarket?: boolean;
};

export type RecallDecisionSidebarProps = {
  mobileRecordsOpen: boolean;
  setMobileRecordsOpen: Dispatch<SetStateAction<boolean>>;
  instrument: Instrument;
  displayEpisode: TradeEpisode;
  openingDecisions: RecallDecision[];
  openingSide: "buy" | "sell";
  directionUncertain?: boolean;
  editingSnapshotId: string | null;
  document: RecallDocument;
  decisionSnapshots: RecallSnapshot[];
  globalSnapshot: RecallSnapshot | undefined;
  planDecisionId: string | undefined;
  hasPlanRecord: boolean;
  historyMode: boolean;
  revealedExecutionIds: ReadonlySet<string>;
  unmatchedDecisionIds: ReadonlySet<string>;
  isListed: (decision: RecallDecision) => boolean;
  selectedDecisionId: string | null;
  replayExecutionCursor: string;
  selectedDecisionIds: string[];
  setSelectedDecisionIds: Dispatch<SetStateAction<string[]>>;
  selectDecision: (decisionId: string, options?: DecisionSelectionOptions) => void;
  merge: () => void;
  currentDecision: RecallDecision | undefined;
  openSplit: () => void;
  splitDrafts: SplitDraft[] | null;
  setSplitDrafts: Dispatch<SetStateAction<SplitDraft[] | null>>;
  applySplit: () => void;
};

export function RecallDecisionSidebar({
  mobileRecordsOpen,
  setMobileRecordsOpen,
  instrument,
  displayEpisode,
  openingDecisions,
  openingSide,
  directionUncertain,
  editingSnapshotId,
  document,
  decisionSnapshots,
  globalSnapshot,
  planDecisionId,
  hasPlanRecord,
  historyMode,
  revealedExecutionIds,
  unmatchedDecisionIds,
  isListed,
  selectedDecisionId,
  replayExecutionCursor,
  selectedDecisionIds,
  setSelectedDecisionIds,
  selectDecision,
  merge,
  currentDecision,
  openSplit,
  splitDrafts,
  setSplitDrafts,
  applySplit,
}: RecallDecisionSidebarProps) {
  // A future addition or exit must not appear even as an anonymous list row.
  const entryFills = !directionUncertain
    ? orderedRecallExecutions(displayEpisode.executions).filter(fill => fill.side === openingSide)
      .filter(fill => revealedExecutionIds.has(fill.id))
    : [];
  const visibleSnapshotIds = new Set(decisionSnapshots.map(snapshot => snapshot.id));
  const canRegroup = (id: string) => {
    const decision = document.decisions.find(item => item.id === id);
    return Boolean(decision?.executionIds.length && decision.executionIds.every(fillId => revealedExecutionIds.has(fillId))
      && document.snapshots.every(item => item.decisionId !== id || visibleSnapshotIds.has(item.id)));
  };
  const canSplitVisibleDecision = Boolean(currentDecision && canRegroup(currentDecision.id));
  const splitExecutions = currentDecision?.executionIds
    .map(id => displayEpisode.executions.find(execution => execution.id === id))
    .filter((execution): execution is TradeExecution => execution !== undefined && revealedExecutionIds.has(execution.id)) ?? [];
  const splitProblem = (() => {
    if (!splitDrafts || !currentDecision) return "";
    const ids = new Set(document.decisions.map(decision => decision.id));
    for (const group of splitDrafts.slice(1)) {
      const id = group.id.trim();
      if (!id) return "请填写新决策编号";
      if (ids.has(id)) return "决策编号已存在，请换一个编号";
      ids.add(id);
    }
    const snapshots = splitDrafts.flatMap(group => group.snapshotIds);
    if (snapshots.length !== new Set(snapshots).size) return "同一快照只能分给一组";
    const fills = splitDrafts.flatMap(group => group.executionIds);
    if (splitDrafts.length < 2 || splitDrafts.some(group => !group.executionIds.length)) return "每组至少分配一笔成交";
    if (fills.length !== new Set(fills).size || fills.length !== currentDecision.executionIds.length
      || fills.some(id => !currentDecision.executionIds.includes(id))) return "每笔成交必须分配一次";
    return "";
  })();
  const canMergeVisibleDecisions = selectedDecisionIds.length > 0 && selectedDecisionIds.every(canRegroup);
  const listedDecisionCount = document.decisions.filter(isListed).length;
  return (
    <aside className="recall-nav mobile-records-open" aria-label="回合与决策导航">
            <nav aria-label="独立交易">
              {entryFills.map((fill, index) => {
                const decision = openingDecisions.find(item => item.executionIds.includes(fill.id));
                const hasRecord = decision && (decisionSnapshots.some(item => item.decisionId === decision.id) ||
                  decisionDraftFor(document.working.decisionDrafts, decision.id) ||
                  (decision.id === planDecisionId && hasPlanRecord));
                const time = executionHasExactTime(fill) ? formatMarketCursor(fill.executedAt, instrument.market).slice(0, 19) : fill.executedAt.slice(0, 10);
                const selected = decision && decision.id === selectedDecisionId &&
                  (decision.executionIds.length === 1 || replayExecutionCursor === fill.id);
                return <button key={fill.id} type="button" className={`recall-nav-item recall-entry-item${selected ? " selected" : ""}`}
                  aria-current={selected ? "true" : undefined} disabled={!decision || Boolean(editingSnapshotId)}
                  onClick={() => decision && selectDecision(decision.id, { boundaryExecutionId: fill.id })}>
                  <span className="recall-nav-index">{index + 1}</span>
                  <span><strong>{instrument.symbol} · {openingSide === "buy" ? "做多" : "做空"}</strong><small>{time}</small>
                    <small>{hasRecord ? "已有记录" : "待记录"}</small></span>
                </button>;
              }).reverse()}
              {!entryFills.length && <p className="recall-nav-help">{directionUncertain ? "入场方向待核对" : "暂无可见入场"}</p>}
            </nav>
            <div className="recall-nav-divider" />
          <div className="recall-nav-title"><span>本回合记录</span><small>{listedDecisionCount ? `${listedDecisionCount} 项决策` : "暂无决策"}</small><button type="button" className="recall-nav-toggle" aria-expanded={mobileRecordsOpen} onClick={() => setMobileRecordsOpen((open) => !open)}>{mobileRecordsOpen ? "收起" : "展开"}</button></div>
          <div hidden={!mobileRecordsOpen}>
          <button type="button" className={`recall-nav-item global${selectedDecisionId === "global" ? " selected" : ""}`} aria-current={selectedDecisionId === "global" ? "true" : undefined} disabled={Boolean(editingSnapshotId)} onClick={() => selectDecision("global")}>
            <span className="recall-nav-icon"><ClipboardPenLine size={15} /></span><span><strong>全局总结</strong><small>{globalSnapshot ? "已有留存" : "尚未留存"}</small></span>
          </button>
          <div className="recall-nav-divider" />
          {document.decisions.map((decision, index) => {
            const decisionExecutions = decision.executionIds
              .map((id) => displayEpisode.executions.find((execution) => execution.id === id))
              .filter((execution): execution is TradeExecution => execution !== undefined);
            const snapshots = decisionSnapshots.filter((snapshot) => snapshot.decisionId === decision.id);
            const missingSnapshot = snapshots.length === 0;
            const unmatched = unmatchedDecisionIds.has(decision.id);
            const detailsVisible = historyMode || decisionExecutions.some((execution) => revealedExecutionIds.has(execution.id));
            if (!isListed(decision)) return null;
            const decisionTitle = detailsVisible
              ? decisionExecutions.filter((execution) => revealedExecutionIds.has(execution.id)).map(executionLabel).join(" · ") || `决策 ${index + 1}`
              : `决策 ${index + 1}`;
            return (
              <div className="recall-decision-wrap" key={decision.id}>
                <label className="recall-decision-check"><input type="checkbox" disabled={historyMode || Boolean(editingSnapshotId)} checked={selectedDecisionIds.includes(decision.id)} onChange={() => setSelectedDecisionIds((ids) => ids.includes(decision.id) ? ids.filter((id) => id !== decision.id) : [...ids, decision.id])} aria-label={`选择决策 ${index + 1} 进行合并`} /></label>
                <button type="button" className={`recall-nav-item${selectedDecisionId === decision.id ? " selected" : ""}`} aria-current={selectedDecisionId === decision.id ? "true" : undefined} disabled={Boolean(editingSnapshotId)} onClick={() => selectDecision(decision.id)}>
                  <span className="recall-nav-index">{index + 1}</span>
                  <span><strong>{decisionTitle}</strong><small>{snapshots.length ? `${snapshots.length} 份快照` : "待留存快照"}{unmatched && detailsVisible ? " · 缺少行情" : ""}</small></span>
                  {missingSnapshot ? <CircleAlert size={14} className="negative" /> : <CircleCheck size={14} className="positive" />}
                </button>
              </div>
            );
          })}
          {!historyMode && !editingSnapshotId && selectedDecisionIds.length > 0 && <>
            <button type="button" className="recall-secondary-action" disabled={!canMergeVisibleDecisions || selectedDecisionIds.length < 2} onClick={merge}>合并所选决策</button>
            {!canMergeVisibleDecisions ? <small>请先回放至选中记录的全部成交和快照均可见。</small>
              : selectedDecisionIds.length < 2 && <small>再选一项决策即可合并。</small>}
          </>}
          {!historyMode && !editingSnapshotId && canSplitVisibleDecision && currentDecision && currentDecision.executionIds.length > 1 && <button type="button" className="recall-secondary-action" onClick={openSplit}><Split size={14} />拆分当前决策</button>}
          {!historyMode && !editingSnapshotId && canSplitVisibleDecision && splitDrafts && currentDecision && (
            <dialog ref={node => { if (node && !node.open) node.showModal(); }}
              className="recall-split-editor" aria-label="拆分决策" onCancel={() => setSplitDrafts(null)}>
              <strong>明确分配成交</strong>
              {splitDrafts.map((draft, index) => (
                <div className="recall-split-row" key={index}>
                  <input aria-label={`第 ${index + 1} 组决策编号`} value={draft.id} readOnly={index === 0} placeholder="新决策 ID" onChange={(event) => {
                    const nextId = event.currentTarget.value;
                    setSplitDrafts((groups) => groups?.map((group, groupIndex) => groupIndex === index ? { ...group, id: nextId } : group) ?? null);
                  }} />
                  <fieldset className="recall-split-fills">
                    <legend>{`第 ${index + 1} 组成交归属`}</legend>
                    {splitExecutions.map((execution) => {
                      const time = executionHasExactTime(execution)
                        ? formatMarketCursor(execution.executedAt, instrument.market).slice(0, 16)
                        : execution.executedAt.slice(0, 10);
                      return <label key={execution.id} className="recall-split-fill">
                        <input
                          type="checkbox"
                          aria-label={`第 ${index + 1} 组 ${execution.id}`}
                          checked={draft.executionIds.includes(execution.id)}
                          onChange={() => setSplitDrafts((groups) => groups?.map((group, groupIndex) => {
                            if (groupIndex === index) {
                              return { ...group, executionIds: group.executionIds.includes(execution.id)
                                ? group.executionIds.filter(id => id !== execution.id)
                                : [...group.executionIds, execution.id] };
                            }
                            return { ...group, executionIds: group.executionIds.filter(id => id !== execution.id) };
                          }) ?? null)}
                        />
                        <span><strong>{time}</strong><small>{execution.side === "buy" ? "买入" : "卖出"} · 数量 {execution.quantity} · 价格 {execution.price}</small></span>
                      </label>;
                    })}
                  </fieldset>
                  <select multiple aria-label={`第 ${index + 1} 组快照归属`} value={draft.snapshotIds} onChange={(event) => {
                    const nextSnapshotIds = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
                    setSplitDrafts((groups) => groups?.map((group, groupIndex) => groupIndex === index ? { ...group, snapshotIds: nextSnapshotIds } : group) ?? null);
                  }}>
                    {decisionSnapshots.filter(snapshot => snapshot.decisionId === currentDecision.id).map((snapshot, order) => <option key={snapshot.id} value={snapshot.id}>第 {order + 1} 张 · {snapshotMarketTime(snapshot, instrument.market).slice(0, 16)} · {snapshot.timeframe}</option>)}
                  </select>
                </div>
              ))}
              <p role="status" className="recall-nav-help">{splitProblem || "未选择归属的快照将转为待关联"}</p>
              <div><button type="button" onClick={applySplit} disabled={historyMode || Boolean(splitProblem)}>确认拆分</button><button type="button" onClick={() => setSplitDrafts(null)}>取消</button></div>
            </dialog>
          )}
          <div className="recall-nav-help">{!historyMode && !listedDecisionCount
            ? "暂无决策；请用「下一笔决策」逐笔揭示。"
            : "选中成交后，图表只显示当时已收盘的 K 线。文字归属跟随当前记录对象。"}</div>
          </div>
    </aside>
  );
}
