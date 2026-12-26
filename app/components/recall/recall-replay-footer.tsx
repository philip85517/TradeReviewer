"use client";

import {
  Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardPenLine, FileImage,
  GripVertical, History, Trash2, Undo2, X,
} from "lucide-react";
import { useRef, type DragEvent, type ReactNode, type Ref } from "react";
import { candleKnowledgeAt, type Candle } from "../../lib/market/types";
import { formatPrice } from "../../lib/market/format-price";
import { calculateRecallPlan } from "../../lib/recall/plans";
import type { projectRecallSplitUnits } from "../../lib/recall/split-valuation";
import type { RecallDecision, RecallDocument, RecallPhase, RecallPlanInput, RecallSnapshot } from "../../lib/recall/types";
import type { PositionLedgerSnapshot } from "../../lib/replay/position-ledger";
import { executionFeeCurrency, type Instrument, type TradeEpisode, type TradeExecution } from "../../lib/trades/types";
import { executionLabel, fee, formatMarketCursor, money, snapshotOwnerLabel, unmatchedSnapshotReason } from "./recall-format";
import { compactRecallDerivedNumber } from "./recall-plan-sidebar";
import { RecallStoryboard } from "./recall-storyboard";
import { currentDecisionExecution } from "./recall-working-graph";
import type { CompletionAction, RecallCompletionStatus } from "./use-recall-completion";

const completionMessage: Record<Exclude<RecallCompletionStatus, "idle">, string> = {
  preparing: "正在生成复盘图…",
  saving: "正在保存复盘…",
  checking: "正在核对保存结果…",
  unconfirmed: "完成未确认 · 已保留本地内容",
  retryable: "仍是旧版本 · 已保留本地内容",
  conflict: "版本冲突 · 请重新载入后重试",
  failed: "未完成 · 已保留本地内容",
  edited: "原版本已完成 · 保留新编辑",
};


function snapshotTitle(snapshot: RecallSnapshot, index: number, preEntryLabel: string) {
  return `${snapshot.phase === "pre-entry" ? `${preEntryLabel} · ` : snapshot.phase === "holding" ? "持仓过程 · " : snapshot.phase === "post-review" ? "事后复盘 · " : ""}${snapshot.timeframe} · 第 ${index + 1} 次留存${snapshot.hasSeenFuture ? " · 已看后续补记" : ""}`;
}

function MarkedClose({ price }: { price?: number }) {
  if (price === undefined || !Number.isFinite(price)) return <>—</>;
  const formatted = formatPrice(price);
  return <>{formatted}{Number(formatted) !== price && <small>（原始 {price}）</small>}</>;
}

type RecallReplayFooterProps = {
  playback: {
    phase: RecallPhase;
    sidebarPhase: RecallPhase;
    preEntryLabel: string;
    historyMode: boolean;
    playing: boolean;
    hasNextDecision: boolean;
    revealedCount: number;
    candleCount: number;
    marketIssue?: "denied" | "failed";
    fillBeforeFirstClose: boolean;
    rewind: () => void;
    togglePlaying: () => void;
    nextBar: () => void;
    nextDecision: () => void;
    toggleHistory: () => void;
    returnToPreEntry: () => void;
  };
  panels: {
    desktopPanels: boolean;
    planOpen: boolean;
    moreOpen: boolean;
    statsOpen: boolean;
    planToggleRef: Ref<HTMLButtonElement>;
    togglePlan: () => void;
    toggleMore: () => void;
    closeStats: () => void;
    replayCutoff: ReactNode;
    recordLabel: string;
  };
  observation: {
    episodeId: string;
    instrument: Instrument;
    displayEpisode: TradeEpisode;
    chartExecutions: TradeExecution[];
    executionCount: number;
    revealedExecutionIds: ReadonlySet<string>;
    currentDecision?: RecallDecision;
    selectedDecisionId: string | null;
    decisionNumber: number;
    planInput: RecallPlanInput | null;
    position: PositionLedgerSnapshot;
    positionProjection: ReturnType<typeof projectRecallSplitUnits>;
    missingCapture: boolean;
    directionUncertain?: boolean;
    quantityAvailable: boolean;
    pnlAvailable: boolean;
    latestCandle?: Candle;
  };
  records: {
    document: RecallDocument;
    saveStatus: string;
    decisionSnapshotCount: number;
    hasGlobalSnapshot: boolean;
    deletedNotice: boolean;
    editingSnapshotId: string | null;
    snapshotEditDirty: boolean;
    snapshotUnmatched: boolean;
    storyboardDisabled: boolean;
    completionDisabled: boolean;
    completionStatus: RecallCompletionStatus;
    onChangeDocument: (next: RecallDocument) => void;
    retain: () => void;
    updateSnapshot: () => void;
    leaveSnapshotEdit: () => void;
    editSnapshot: (snapshot: RecallSnapshot) => void;
    removeSnapshot: (snapshot: RecallSnapshot) => void;
    undoDeleteSnapshot: () => void;
    onSnapshotDrop: (event: DragEvent<HTMLLIElement>, targetId: string) => void;
    complete: (action?: CompletionAction) => void;
  };
};

export function RecallReplayFooter({ playback, panels, observation, records }: RecallReplayFooterProps) {
  const {
    phase, sidebarPhase, preEntryLabel, historyMode, playing, hasNextDecision, revealedCount, candleCount,
    marketIssue, fillBeforeFirstClose, rewind, togglePlaying, nextBar, nextDecision, toggleHistory, returnToPreEntry,
  } = playback;
  const {
    desktopPanels, planOpen, moreOpen, statsOpen, planToggleRef, togglePlan, toggleMore, closeStats, replayCutoff, recordLabel,
  } = panels;
  const {
    episodeId, instrument, displayEpisode, chartExecutions, executionCount, revealedExecutionIds, currentDecision,
    selectedDecisionId, decisionNumber, planInput, position, positionProjection, missingCapture, directionUncertain,
    quantityAvailable, pnlAvailable, latestCandle,
  } = observation;
  const {
    document, saveStatus, decisionSnapshotCount, hasGlobalSnapshot, deletedNotice, editingSnapshotId, snapshotEditDirty, snapshotUnmatched, storyboardDisabled, completionDisabled, completionStatus,
    onChangeDocument, retain, updateSnapshot, leaveSnapshotEdit, editSnapshot, removeSnapshot, undoDeleteSnapshot,
    onSnapshotDrop, complete,
  } = records;
  // Keep the control focusable while an async completion is in flight (or after
  // a completed document has become read-only). The hook is the actual
  // reservation/deduplication guard; aria-disabled communicates the state
  // without native disabled stealing focus after the save resolves.
  const completionButton = useRef<HTMLButtonElement>(null);
  const recover = (action: CompletionAction) => {
    completionButton.current?.focus();
    void complete(action);
  };
  const inFlight = completionStatus === "preparing" || completionStatus === "saving" || completionStatus === "checking";
  const needsCheck = completionStatus === "unconfirmed" || completionStatus === "retryable";
  const completionBlocked = completionDisabled || inFlight || needsCheck || completionStatus === "conflict";
  const snapshotEditWarning = editingSnapshotId && snapshotEditDirty
    ? "当前快照有未提交编辑，请先更新此快照或返回工作图。"
    : undefined;
  const pnlPositive = Number(position.netPnl) >= 0;
  const feeCurrencies = new Set(chartExecutions.map(executionFeeCurrency));
  const feeCurrency = feeCurrencies.size === 1
    ? [...feeCurrencies][0]
    : chartExecutions.length === 0
      ? instrument.currency
      : undefined;
  const settlementCurrencyMismatch = position.accuracy?.reasons.includes("settlement-currency-mismatch");
  const selectedExecutionCandidate = currentDecisionExecution(document, displayEpisode.executions, selectedDecisionId);
  const selectedExecution = selectedExecutionCandidate && revealedExecutionIds.has(selectedExecutionCandidate.id)
    ? selectedExecutionCandidate
    : undefined;
  const selectedDetailsVisible = Boolean(
    selectedDecisionId === "global" ||
      historyMode ||
      (currentDecision?.executionIds.some((id) => revealedExecutionIds.has(id)) ?? false),
  );
  const selectedLabel = selectedDecisionId === "global"
    ? "全局总结"
    : currentDecision && selectedDetailsVisible
      ? currentDecision.executionIds
          .map((id) => displayEpisode.executions.find((execution) => execution.id === id))
          .filter((execution): execution is TradeExecution => execution !== undefined && revealedExecutionIds.has(execution.id))
          .map(executionLabel)
          .join(" · ") || `决策 ${decisionNumber}`
      : currentDecision
        ? recordLabel
        : "选择一笔成交";
  const showExecutionTotal = !editingSnapshotId && (historyMode || phase === "post-review");
  const emptyMarketReason = marketIssue === "denied" ? "无权限读取行情，请确认访问权限。"
    : marketIssue === "failed" ? "行情读取失败，请重新读取行情。"
    : "本地暂无行情数据，请检查或补齐行情。";
  const atReplayEnd = revealedCount >= candleCount;
  const replayControlReason = historyMode
    ? "完整历史查看中；返回回放后才能继续揭示。"
    : editingSnapshotId
      ? "正在编辑快照；返回工作图后才能继续揭示。"
      : phase === "post-review"
        ? `事后复盘已揭示完整历史；可回到${preEntryLabel}保留计划、快照和后续补记。`
        : !candleCount
          ? emptyMarketReason
          : !hasNextDecision && atReplayEnd
            ? `已到当前行情与决策末尾；可回到${preEntryLabel}重新检查计划。`
            : !hasNextDecision
              ? `已到最后一笔决策；可回到${preEntryLabel}重新检查计划。`
              : `已到可用行情末尾；可回到${preEntryLabel}重新检查计划。`;
  const showReplayControlReason = historyMode || Boolean(editingSnapshotId) || phase === "post-review" || atReplayEnd || !hasNextDecision;
  const reviewingEarlier = phase === "holding" && !showReplayControlReason &&
    !selectedDetailsVisible && Boolean(currentDecision?.executionIds.length);
  const canReturnToPreEntry = phase !== "pre-entry" && !editingSnapshotId && !historyMode && (phase === "post-review" || atReplayEnd || !hasNextDecision);
  const compactReplayPlan = sidebarPhase === "pre-entry" && planInput && (planInput.entry || planInput.initialStop || planInput.resolvedQuantity)
    ? (() => {
      const calculation = calculateRecallPlan(planInput);
      const risk = calculation.initialRisk.value
        ? `风险 ${calculation.initialRisk.value}${calculation.initialRisk.currency ? ` ${calculation.initialRisk.currency}` : ""}`
        : "风险待补充";
      return { risk, expectedR: calculation.expectedR.value };
    })()
    : null;
  const compactReplaySummary = sidebarPhase === "holding"
    ? `持仓 ${quantityAvailable ? position.quantity : "待核对"}`
    : sidebarPhase === "post-review"
      ? `历史已揭示 · 持仓 ${quantityAvailable ? position.quantity : "待核对"}`
      : (() => {
        if (!compactReplayPlan) return "计划待记录";
        const expectedR = compactReplayPlan.expectedR ? `${compactRecallDerivedNumber(compactReplayPlan.expectedR)}R` : "预期R待补充";
        return `计划 · ${expectedR} / ${compactReplayPlan.risk}`;
      })();
  const compactReplaySummaryTitle = compactReplayPlan?.expectedR
    ? `计划 · ${compactReplayPlan.expectedR}R / ${compactReplayPlan.risk}`
    : compactReplaySummary;
  const retainedCount = document.snapshots.filter(snapshot => snapshot.decisionId === selectedDecisionId).length;
  const retainedLabel = `${selectedLabel} · 已留存 ${retainedCount} 份快照 · ${saveStatus}`;
  const recordsLabel = document.snapshots.length === 0
    ? "暂无已留存快照"
    : `共 ${document.snapshots.length} 份已留存快照`;
  const stageSnapshotCount = decisionSnapshotCount;
  const globalSnapshotCount = document.snapshots.length - decisionSnapshotCount;
  const completionSnapshotCount = document.snapshots.length + (hasGlobalSnapshot ? 0 : 1);
  const completionSnapshotSummary = `共 ${stageSnapshotCount + globalSnapshotCount} 张（阶段 ${stageSnapshotCount} · 全局总结 ${globalSnapshotCount}）`;
  const completionActionPrefix = document.status === "needs-confirmation"
    ? "确认后生成新完成版本 · "
    : document.status === "completed" && !completionDisabled
      ? "完成后生成新版本 · "
      : "";
  const completionPreview = hasGlobalSnapshot
    ? completionDisabled
      ? `已完成 · ${completionSnapshotSummary} · 编辑后可再次完成`
      : `${completionActionPrefix}更新全局总结图 · 共 ${completionSnapshotCount} 张`
    : `${completionActionPrefix}新增全局总结图 · 共 ${document.snapshots.length} → ${completionSnapshotCount} 张`;
  const visibleExecution = chartExecutions.at(-1);
  const showFirstCloseHint = fillBeforeFirstClose && !reviewingEarlier && !showReplayControlReason;

  const replayLocked = phase === "post-review" || historyMode || Boolean(editingSnapshotId);
  const pnlClass = directionUncertain
    ? undefined : pnlPositive ? "positive" : "negative";
  const averageCostText = pnlAvailable
    ? formatPrice(Number(position.averageCost))
    : settlementCurrencyMismatch ? "币种待换算" : "待补齐成本";
  const netPnlText = pnlAvailable
    ? money(position.netPnl, displayEpisode.instrument.currency)
    : settlementCurrencyMismatch ? "币种待换算" : "历史不完整";

  return <>
    <div className="recall-replay-bar">
      <div className="recall-position-strip recall-replay-bar__primary">
        <div><span className={`live-dot${historyMode ? "" : " playing"}`} /><strong title={selectedLabel}>{historyMode ? "完整历史" : "逐步"} · {recordLabel}</strong>{!desktopPanels && replayCutoff}</div>
        <span className="recall-replay-summary" aria-label={compactReplaySummaryTitle} title={compactReplaySummaryTitle}>{compactReplaySummary}</span>
      </div>

      <div className="recall-controls recall-replay-bar__primary" aria-label="回放控制">
        <button type="button" aria-label="上一根 K 线"
          disabled={replayLocked || revealedCount === 0}
          title={editingSnapshotId || historyMode || phase === "post-review" || !candleCount ? replayControlReason : !revealedCount ? "已到可用行情起点" : undefined} onClick={rewind}><ChevronLeft size={17} />上一根</button>
        <button type="button" className={playing ? "active" : ""} onClick={togglePlaying}
          disabled={replayLocked || atReplayEnd}
          title={editingSnapshotId || atReplayEnd ? replayControlReason : undefined} aria-pressed={playing}>{playing ? "暂停" : "播放"}</button>
        <button type="button" onClick={nextBar} disabled={replayLocked || atReplayEnd} title={editingSnapshotId || atReplayEnd ? replayControlReason : undefined}><ChevronDown size={17} />下一根 K 线</button>
        <button type="button" className="primary" onClick={nextDecision}
          disabled={replayLocked || !hasNextDecision}
          title={editingSnapshotId || !hasNextDecision ? replayControlReason : undefined}><ChevronRight size={17} />下一笔决策</button>
        {editingSnapshotId ? <>
          <button type="button" className="primary" onClick={() => void updateSnapshot()}><FileImage size={15} />更新此快照</button>
          <button type="button" onClick={leaveSnapshotEdit}><X size={15} />返回工作图</button>
        </> : <>
          <button type="button" className="primary" onClick={() => void retain()} disabled={!selectedDecisionId || historyMode || snapshotUnmatched}
            aria-label="留存当前快照"
            aria-describedby={snapshotUnmatched ? "recall-snapshot-unmatched-help" : "recall-retained-count"}
            title={snapshotUnmatched ? unmatchedSnapshotReason : retainedLabel}>
            留存当前快照
            <span className="recall-retained-count" aria-hidden="true">本笔 {retainedCount} 份</span>
          </button>
          <span className="sr-only" id="recall-retained-count" role="status">{retainedLabel}</span>
          {snapshotUnmatched && <span id="recall-snapshot-unmatched-help" className="sr-only">{unmatchedSnapshotReason}</span>}
        </>}
        <button ref={planToggleRef} type="button" aria-expanded={planOpen} onClick={togglePlan}>计划侧栏</button>
      </div>

      <div className="recall-replay-more" data-open={moreOpen ? "true" : "false"} aria-label="更多记录与完成">
        <button
          type="button"
          className="recall-replay-more__summary"
          aria-label="更多 / 记录"
          aria-expanded={moreOpen}
          aria-controls={`recall-replay-more-body-${episodeId}`}
          aria-describedby={`recall-replay-more-summary-${episodeId}`}
          title={`更多 / 记录 · ${recordsLabel}`}
          onClick={toggleMore}
        ><span>更多 / 记录</span><span className="recall-replay-more__count" aria-hidden="true">共 {document.snapshots.length} 份</span></button>
        <span className="sr-only" id={`recall-replay-more-summary-${episodeId}`}>{recordsLabel}</span>
        <div id={`recall-replay-more-body-${episodeId}`} className="recall-replay-more__body" hidden={!moreOpen}>
          <div className="recall-replay-bar__secondary" aria-label="更多回放与记录动作">
            <button type="button" onClick={toggleHistory} className={historyMode ? "active" : ""} disabled={Boolean(editingSnapshotId)} title={editingSnapshotId ? replayControlReason : undefined}>{historyMode ? <Undo2 size={15} /> : <History size={15} />}{historyMode ? "返回回放" : "完整历史"}</button>
            <button
              type="button"
              ref={completionButton}
              className="complete-button"
              data-completion-status={completionStatus}
              onClick={() => {
                if (completionBlocked) return;
                void complete();
              }}
              aria-disabled={completionBlocked}
              aria-busy={inFlight}
            ><Check size={15} />保存并完成回合复盘</button>
            <span className="recall-completion-preview" role="status">
              {completionPreview}
            </span>
            {completionStatus !== "idle" && <span className="recall-completion-progress" role="status" aria-live="polite">
              {completionMessage[completionStatus]}
            </span>}
            {needsCheck && <button type="button" onClick={() => recover("check")}>核对保存结果</button>}
            {completionStatus === "retryable" && <button type="button" onClick={() => recover("retry")}>重试保存原版本</button>}
          </div>

          <div className="recall-position-details" aria-label="完整持仓摘要">
            {missingCapture ? <span>该快照未留存成交证据</span> : sidebarPhase === "pre-entry" ? <span>{historyMode ? "原回放停在买入前，历史图已显示全部成交" : "仅记录计划 · 成交尚未揭示"}</span> : <div className="recall-position-stats">
              <span>持仓 <b>{quantityAvailable ? position.quantity : "待核对"}</b></span>
              <span>均价 <b>{averageCostText}</b></span>
              <span>估值 <b>{latestCandle ? formatPrice(latestCandle.close) : "—"}</b></span>
              <span className={pnlClass}>净盈亏 <b>{netPnlText}</b></span>
            </div>}
          </div>

          <details className="recall-snapshot-panel recall-replay-more__panel" aria-label="三阶段代表图">
            <summary>三阶段代表图</summary>
            <RecallStoryboard
              document={document}
              disabled={storyboardDisabled}
              onChangeDocument={onChangeDocument}
            />
          </details>

          <details
            className="recall-snapshot-panel recall-replay-more__panel"
            aria-label="阶段快照"
            onToggle={({ currentTarget: panel }) => {
              if (!panel.open || !window.matchMedia?.("(min-width: 1040px)").matches) return;
              // Only move the records scroller. Keep focus on the disclosure and the chart in place.
              const body = panel.parentElement;
              if (body && body.scrollHeight > body.clientHeight) {
                body.scrollTop += panel.getBoundingClientRect().top - body.getBoundingClientRect().top;
              }
            }}
          >
            <summary>全部记录与快照（{document.snapshots.length}）</summary>
            <div className="recall-panel-heading"><div><strong>阶段快照</strong><small>{decisionSnapshotCount} 份决策快照{hasGlobalSnapshot ? " · 1 份全局总结" : ""}</small></div><span role="status">{snapshotEditWarning ?? saveStatus}</span></div>
            {deletedNotice && <div className="recall-delete-notice" role="status"><Undo2 size={14} />快照已删除<button type="button" onClick={undoDeleteSnapshot}>撤销</button></div>}
            {document.snapshots.length === 0 ? <p className="recall-empty">选中一笔成交，在图表上完成标注后留存快照。</p> : <ol className="recall-snapshot-list">
              {document.snapshots.map((snapshot, index) => {
                const owner = snapshotOwnerLabel(document.decisions, snapshot.decisionId);
                const deleteWarning = editingSnapshotId === snapshot.id ? snapshotEditWarning : undefined;
                return <li key={snapshot.id} draggable
                  onDragStart={(event) => event.dataTransfer.setData("text/recall-snapshot", snapshot.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => onSnapshotDrop(event, snapshot.id)}
                  className={editingSnapshotId === snapshot.id ? "editing" : ""}>
                  <span className="recall-drag-handle" aria-hidden="true"><GripVertical size={16} /></span>
                  <span className="recall-snapshot-owner"><strong>{owner}</strong><small>{snapshotTitle(snapshot, index, preEntryLabel)} · {snapshot.drawings.filter((drawing) => drawing.tool === "text").length} 段文字</small></span>
                  <span className="recall-snapshot-actions">
                    <button type="button" aria-label={`编辑${owner}快照`} disabled={Boolean(snapshotEditWarning)}
                      title={snapshotEditWarning ?? `编辑${owner}快照`} onClick={() => editSnapshot(snapshot)}><ClipboardPenLine size={14} />编辑</button>
                    <button type="button" aria-label={`删除${owner}快照`} disabled={Boolean(deleteWarning)}
                      title={deleteWarning ?? `删除${owner}快照`} onClick={() => removeSnapshot(snapshot)}><Trash2 size={14} /></button>
                  </span>
                </li>;
              })}
            </ol>}
          </details>

          {selectedExecution && sidebarPhase !== "pre-entry" && <p className="recall-selected-fill"><span>当前决策首笔成交</span> {executionLabel(selectedExecution)} · 成交事实来自导入记录</p>}
        </div>
      </div>

      {(showReplayControlReason || canReturnToPreEntry || reviewingEarlier || showFirstCloseHint) && <div className="recall-replay-bar__secondary" role="status">
        {showFirstCloseHint && <span className="recall-control-note recall-earlier-note">点击「下一根 K 线」查看首根收盘价。</span>}
        {reviewingEarlier && <span className="recall-control-note recall-earlier-note">
          当前回看位置早于所选的决策。{visibleExecution ? "用「选择」工具点击图中已揭示的成交可切换决策。" : "推进回放后可查看成交。"}
        </span>}
        {showReplayControlReason && <span className="recall-control-note">{replayControlReason}</span>}
        {canReturnToPreEntry && <button type="button" className="recall-return-pre-entry" onClick={returnToPreEntry}>回到{preEntryLabel}</button>}
      </div>}
    </div>

    {positionProjection.notes.length > 0 && <p role="status">{positionProjection.notes.join("；")}</p>}
    {position.accuracy && <p role="status">持仓历史、成本或费用尚未补齐，盈亏及成本线暂不展示。{settlementCurrencyMismatch ? "报价币种与结算币种不同，未换算汇率，盈亏不可用。" : position.accuracy?.reasons.includes("ambiguous-opening") ? "首笔卖出缺少期初持仓或明确卖空依据，持仓方向待核对。" : ""}</p>}

    {statsOpen && <aside className="recall-stats-panel" aria-label="当前统计">
      <div><strong>当前统计</strong><button type="button" aria-label="关闭统计" onClick={closeStats}><X size={15} /></button></div>
      <dl>
        <dt>标记收盘价</dt><dd><MarkedClose price={latestCandle?.close} /></dd>
        <dt>标记时间</dt><dd>{latestCandle ? formatMarketCursor(candleKnowledgeAt(latestCandle), instrument.market) : "—"}</dd>{latestCandle && positionProjection.markPrice !== null && positionProjection.markPrice !== String(latestCandle.close) && <>
        <dt>估值换算价</dt><dd>{positionProjection.markPrice} {instrument.currency}（拆股推算）</dd></>}
        <dt>已揭示成交</dt><dd>{missingCapture ? "未留存" : showExecutionTotal ? `${chartExecutions.length} / ${executionCount}` : chartExecutions.length}</dd>
        <dt>持仓数量</dt><dd>{quantityAvailable ? position.quantity : "待核对"}</dd>
        <dt>平均成本</dt><dd>{averageCostText}</dd>
        <dt>净盈亏</dt><dd className={pnlClass}>{netPnlText}</dd>
        <dt>累计费用</dt><dd>{missingCapture ? "未留存" : chartExecutions.some((execution) => execution.source.feeStatus === "unknown") ? "待核对" : feeCurrency ? fee(position.fees, feeCurrency) : "币种待核对"}</dd>
      </dl>
    </aside>}
  </>;
}
