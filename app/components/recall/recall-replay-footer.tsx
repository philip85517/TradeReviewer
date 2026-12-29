"use client";

import {
  Check, StepForward, StepBack, Play, Pause, List, Camera, Ellipsis, ChevronRight, ClipboardPenLine, FileImage,
  GripVertical, History, Trash2, Undo2, X,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode, type Ref } from "react";
import { candleKnowledgeAt, type Candle, type MarketReadIssue } from "../../lib/market/types";
import { formatPrice } from "../../lib/market/format-price";
import type { projectRecallSplitUnits } from "../../lib/recall/split-valuation";
import type { RecallDecision, RecallDocument, RecallPhase, RecallPlanInput, RecallSnapshot } from "../../lib/recall/types";
import type { PositionLedgerSnapshot } from "../../lib/replay/position-ledger";
import { executionFeeCurrency, type Instrument, type TradeEpisode, type TradeExecution } from "../../lib/trades/types";
import { executionLabel, fee, formatMarketCursor, money, snapshotMarketTime, snapshotOwnerLabel } from "./recall-format";
import { RecallStoryboard } from "./recall-storyboard";
import { marketZoneLabel } from "../../lib/market/format-market-time";
import { formatReplayCursor, replayClientZoneLabel } from "../../lib/recall/replay-clock";
import { currentDecisionExecution } from "./recall-working-graph";
import type { CompletionAction, RecallCompletionStatus } from "./use-recall-completion";
import "./recall-b-footer.css";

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
    marketIssue?: MarketReadIssue;
    fillBeforeFirstClose: boolean;
    rewind: () => void;
    togglePlaying: () => void;
    nextBar: () => void;
    nextDecision: () => void;
    toggleHistory: () => void;
    returnToPreEntry: () => void;
    enterPostReview: () => void;
  };
  panels: {
    navOpen: boolean;
    toggleNavigation: (keyboard?: boolean) => void;
    speed: number;
    setSpeed: (value: number) => void;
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
    /** Only snapshots at or before the replay boundary. Never derive display from document.snapshots. */
    visibleSnapshots: RecallSnapshot[];
    saveStatus: string;
    decisionSnapshotCount: number;
    hasGlobalSnapshot: boolean;
    deletedNotice: boolean;
    editingSnapshotId: string | null;
    snapshotEditDirty: boolean;
    snapshotBlockReason?: string;
    storyboardDisabled: boolean;
    completionDisabled: boolean;
    completionIssue?: string | null;
    locateMissing?: () => void;
    completionStatus: RecallCompletionStatus;
    onChangeDocument: (next: RecallDocument) => void;
    retain: () => Promise<string | undefined>;
    canSeeSnapshot: (snapshot: RecallSnapshot) => boolean;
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
    planOpen, moreOpen, statsOpen, planToggleRef, recordLabel, togglePlan, toggleMore, closeStats,
  } = panels;
  const {
    episodeId, instrument, displayEpisode, chartExecutions, executionCount, revealedExecutionIds, currentDecision,
    selectedDecisionId, position, positionProjection, missingCapture, directionUncertain,
    quantityAvailable, pnlAvailable, latestCandle,
  } = observation;
  const {
    document, visibleSnapshots, saveStatus, deletedNotice, editingSnapshotId, snapshotEditDirty, snapshotBlockReason, storyboardDisabled, completionDisabled, completionStatus, completionIssue,
    onChangeDocument, retain, updateSnapshot, leaveSnapshotEdit, editSnapshot, removeSnapshot, undoDeleteSnapshot,
    onSnapshotDrop, complete,
  } = records;
  // Keep the control focusable while an async completion is in flight (or after
  // a completed document has become read-only). The hook is the actual
  // reservation/deduplication guard; aria-disabled communicates the state
  // without native disabled stealing focus after the save resolves.
  const completionButton = useRef<HTMLButtonElement>(null);
  const moreToggleRef = useRef<HTMLButtonElement>(null);
  const savedToggleRef = useRef<HTMLButtonElement>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedFilter, setSavedFilter] = useState<"all" | "owner" | RecallPhase>("all");
  const [capturing, setCapturing] = useState(false);
  const [receiptId, setReceiptId] = useState<string>();
  const receipt = visibleSnapshots.find(snapshot => snapshot.id === receiptId);
  const acknowledged = receipt && saveStatus === "已保存" && document.revision > 0;
  const captureBusy = capturing || Boolean(receipt && saveStatus === "保存中…");
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const filteredSnapshots = visibleSnapshots.filter(snapshot => savedFilter === "all" ||
    (savedFilter === "owner" ? snapshot.decisionId === selectedDecisionId : snapshot.phase === savedFilter));
  const saveCapture = async () => {
    if (captureBusy) return;
    setReceiptId(undefined);
    setCapturing(true);
    try { setReceiptId(await retain()); } finally { setCapturing(false); }
  };
  useEffect(() => {
    if (!receiptId || !acknowledged) return;
    const timeout = window.setTimeout(() => setReceiptId(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [receiptId, acknowledged]);
  useEffect(() => {
    if (!savedOpen && !moreOpen) return;
    const trigger = savedOpen ? savedToggleRef.current : moreToggleRef.current;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || trigger?.parentElement?.contains(event.target)
        || event.target.closest('[role="dialog"], .recall-confirm-backdrop')) return;
      if (savedOpen) setSavedOpen(false);
      if (moreOpen) toggleMore();
    };
    globalThis.document.addEventListener("pointerdown", dismiss);
    return () => globalThis.document.removeEventListener("pointerdown", dismiss);
  }, [savedOpen, moreOpen, toggleMore]);
  if (!moreOpen && (confirmFinish || helpOpen)) {
    setConfirmFinish(false);
    setHelpOpen(false);
  }
  const recover = (action: CompletionAction) => {
    completionButton.current?.focus();
    void complete(action);
  };
  const inFlight = completionStatus === "preparing" || completionStatus === "saving" || completionStatus === "checking";
  const needsCheck = completionStatus === "unconfirmed" || completionStatus === "retryable";
  const completionBlocked = historyMode || completionDisabled || inFlight || needsCheck || completionStatus === "conflict";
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
          .join(" · ") || recordLabel
      : currentDecision
        ? recordLabel
        : "选择一笔成交";
  const showExecutionTotal = !editingSnapshotId && (historyMode || phase === "post-review");
  const emptyMarketReason = marketIssue === "calendar" ? "交易日历信息不足，暂时无法回放。"
    : marketIssue === "denied" ? "无权限读取行情，请确认访问权限。"
    : marketIssue === "failed" ? "行情读取失败，请重新读取行情。"
    : "本地暂无行情数据，请检查或补齐行情。";
  const atReplayEnd = revealedCount >= candleCount;
  const replayControlReason = !candleCount ? emptyMarketReason : historyMode
    ? "完整历史查看中；返回回放后才能继续揭示。"
    : editingSnapshotId
      ? "正在编辑快照；返回工作图后才能继续揭示。"
      : phase === "post-review"
        ? `事后复盘已揭示完整历史；可回到${preEntryLabel}保留计划、快照和后续补记。`
        : !hasNextDecision && atReplayEnd
            ? `已到当前行情与决策末尾；可回到${preEntryLabel}重新检查计划。`
            : !hasNextDecision
              ? `已到最后一笔决策；可回到${preEntryLabel}重新检查计划。`
              : `已到可用行情末尾；可回到${preEntryLabel}重新检查计划。`;
  const showReplayControlReason = historyMode || Boolean(editingSnapshotId) || phase === "post-review" || atReplayEnd || !hasNextDecision;
  const reviewingEarlier = phase === "holding" && !showReplayControlReason &&
    !selectedDetailsVisible && Boolean(currentDecision?.executionIds.length);
  const canReturnToPreEntry = phase !== "pre-entry" && !editingSnapshotId && !historyMode;
  const fullyExited = phase === "holding" && !historyMode && !editingSnapshotId &&
    !hasNextDecision && executionCount > 0 && revealedExecutionIds.size === executionCount &&
    !directionUncertain && quantityAvailable && Number(position.quantity) === 0 && displayEpisode.status === "closed";
  const visibleSnapshotCount = visibleSnapshots.length;
  const visibleHasGlobalSnapshot = visibleSnapshots.some(snapshot => snapshot.decisionId === "global");
  const visibleDecisionSnapshotCount = visibleSnapshots.filter(snapshot => snapshot.decisionId !== "global").length;
  const retainedCount = visibleSnapshots.filter(snapshot => snapshot.decisionId === selectedDecisionId).length;
  const retainedLabel = currentDecision && !currentDecision.executionIds.length
    ? `原决策待重新关联 · ${saveStatus}`
    : `${selectedLabel} · 已留存 ${retainedCount} 份快照 · ${saveStatus}`;
  const recordsLabel = visibleSnapshotCount === 0
    ? "暂无已留存快照"
    : `共 ${visibleSnapshotCount} 份已留存快照`;
  const stageSnapshotCount = visibleDecisionSnapshotCount;
  const globalSnapshotCount = visibleSnapshotCount - visibleDecisionSnapshotCount;
  const completionSnapshotCount = visibleSnapshotCount + (visibleHasGlobalSnapshot ? 0 : 1);
  const completionSnapshotSummary = `共 ${stageSnapshotCount + globalSnapshotCount} 张（阶段 ${stageSnapshotCount} · 全局总结 ${globalSnapshotCount}）`;
  const completionActionPrefix = document.status === "needs-confirmation"
    ? "确认后生成新完成版本 · "
    : document.status === "completed" && !completionDisabled
      ? "完成后生成新版本 · "
      : "";
  const completionPreview = visibleSnapshotCount !== document.snapshots.length && !completionDisabled
    ? `当前进度可见 ${visibleSnapshotCount} 张。确认后会显示完整行情并保存全局总结。`
    : visibleHasGlobalSnapshot
    ? completionDisabled
      ? `已完成 · ${completionSnapshotSummary} · 编辑后可再次完成`
      : `${completionActionPrefix}更新全局总结图 · 共 ${completionSnapshotCount} 张`
    : `${completionActionPrefix}新增全局总结图 · 共 ${visibleSnapshotCount} → ${completionSnapshotCount} 张`;
  const visibleExecution = chartExecutions.at(-1);
  const showFirstCloseHint = fillBeforeFirstClose && !reviewingEarlier && !showReplayControlReason;

  const railPhaseLabel = phase === "pre-entry" ? preEntryLabel : phase === "holding" ? "持仓中" : "事后复盘";
  const emptyMarketLabel = marketIssue === "calendar" ? "日历待核实" : marketIssue === "denied" ? "无权限" : marketIssue === "failed" ? "读取失败" : "暂无行情";
  const railPlaybackLabel = !candleCount ? emptyMarketLabel : historyMode ? "完整历史" : playing ? "播放中" : atReplayEnd ? "回放结束" : "已暂停";
  const returnTitle = canReturnToPreEntry
    ? `回到${preEntryLabel}：恢复入场前图表与记录上下文，不清除已看后续信息`
    : phase === "pre-entry"
      ? `当前已在${preEntryLabel}`
      : replayControlReason;

  useEffect(() => {
    if (!savedOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || globalThis.document.querySelector('[aria-modal="true"], dialog[open]')) return;
      event.preventDefault();
      event.stopPropagation();
      setSavedOpen(false);
      window.requestAnimationFrame(() => savedToggleRef.current?.focus());
    };
    globalThis.document.addEventListener("keydown", onKeyDown, true);
    return () => globalThis.document.removeEventListener("keydown", onKeyDown, true);
  }, [savedOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || globalThis.document.querySelector('[aria-modal="true"], dialog[open]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (confirmFinish) { setConfirmFinish(false); completionButton.current?.focus(); return; }
      toggleMore();
      window.requestAnimationFrame(() => moreToggleRef.current?.focus());
    };
    globalThis.document.addEventListener("keydown", onKeyDown, true);
    return () => globalThis.document.removeEventListener("keydown", onKeyDown, true);
  }, [moreOpen, toggleMore, confirmFinish]);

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
    <div className="recall-replay-bar recall-b-footer">
      <div className="recall-rail-left" aria-label="回放状态">
        <button type="button" className="recall-trades" aria-label={panels.navOpen ? "收起交易列表" : "展开交易列表"} aria-controls="recall-ledger" aria-expanded={panels.navOpen} onClick={event => panels.toggleNavigation(event.detail === 0)}>
          <List size={17}/><span>交易列表</span><ChevronRight size={14} className="recall-trades__arrow" aria-hidden="true" />
        </button>
        <button type="button" className="recall-return-pre-entry" onClick={returnToPreEntry} disabled={!canReturnToPreEntry} aria-label={`回到${preEntryLabel}`} title={returnTitle}>
          <Undo2 size={15} /><span>回到入场前</span>
        </button>
        <div className="recall-rail-status" title={`${railPhaseLabel} · ${railPlaybackLabel}`}>
          <span className={`live-dot${playing && !historyMode ? " playing" : ""}`} aria-hidden="true" />
          <span>{railPlaybackLabel}</span>
        </div>
      </div>

      <div className="recall-controls recall-replay-bar__primary" aria-label="回放控制">
        <button type="button" className="recall-replay-prev" aria-label="上一根 K 线"
          disabled={replayLocked || revealedCount === 0}
          title={editingSnapshotId || historyMode || phase === "post-review" || !candleCount ? replayControlReason : !revealedCount ? "已到可用行情起点" : undefined} onClick={rewind}><StepBack size={17} /></button>
        <button type="button" className="recall-play recall-replay-play" aria-label={playing ? "暂停" : "播放"} onClick={togglePlaying}
          disabled={replayLocked || atReplayEnd}
          title={editingSnapshotId || atReplayEnd ? replayControlReason : undefined} aria-pressed={playing}>{playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}</button>
        <button type="button" className="recall-replay-next" aria-label="下一根 K 线" onClick={nextBar} disabled={replayLocked || atReplayEnd} title={editingSnapshotId || atReplayEnd ? replayControlReason : undefined}><StepForward size={17} /><span>下一根</span></button>
        <select className="recall-replay-speed" aria-label="回放速度" value={panels.speed} onChange={e => panels.setSpeed(Number(e.target.value))}>
          {[0.5, 1, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
        {fullyExited ? <button type="button" className="primary recall-replay-decision" onClick={playback.enterPostReview}
          title="已全部平仓，进入事后复盘将展示完整历史"><ChevronRight size={17} />事后复盘</button>
          : <button type="button" className="primary recall-replay-decision" onClick={nextDecision}
          disabled={replayLocked || !hasNextDecision}
          title={editingSnapshotId || !hasNextDecision ? replayControlReason : undefined}><ChevronRight size={17} />下一笔决策</button>}
      </div>
      <div className="recall-capture recall-rail-actions">
        {editingSnapshotId ? <>
          <button type="button" className="primary recall-save-snapshot" onClick={() => void updateSnapshot()}><FileImage size={15} /><span>更新此快照</span></button>
          <button type="button" className="recall-leave-snapshot" onClick={leaveSnapshotEdit}><X size={15} /><span>返回工作图</span></button>
        </> : <>
          <button type="button" className="primary recall-save-snapshot" onClick={() => void saveCapture()} aria-busy={captureBusy} disabled={captureBusy || !selectedDecisionId || historyMode || Boolean(snapshotBlockReason)}
            aria-label="保存快照"
            aria-describedby={snapshotBlockReason ? "recall-snapshot-unmatched-help" : "recall-retained-count"}
            title={snapshotBlockReason ?? retainedLabel}>
            <Camera size={17}/><span>保存快照</span>
          </button>
          {acknowledged && !savedOpen && !moreOpen && <div className="recall-saved-receipt" role="status">
            已保存到{snapshotOwnerLabel(document.decisions, receipt.decisionId)} · 第 {visibleSnapshots.filter(item => item.decisionId === receipt.decisionId).indexOf(receipt) + 1} 张
            <button type="button" onClick={() => { setReceiptId(undefined); editSnapshot(receipt); }}>查看</button>
          </div>}
          <span className="sr-only" id="recall-retained-count" role="status">{retainedLabel}</span>
          {snapshotBlockReason && <span id="recall-snapshot-unmatched-help" className="sr-only">{snapshotBlockReason}</span>}
          <div className="recall-saved" data-open={savedOpen ? "true" : "false"}>
            <button ref={savedToggleRef} type="button" className="recall-saved-toggle" aria-label={`已存 ${visibleSnapshotCount} 张快照`} aria-expanded={savedOpen} aria-controls={`recall-saved-body-${episodeId}`} onClick={() => { if (moreOpen) toggleMore(); setSavedFilter("all"); setSavedOpen(open => !open); }} title="查看当前可见范围内已存快照">
              <Camera size={16}/><span>已存 {visibleSnapshotCount}</span>
            </button>
            <div id={`recall-saved-body-${episodeId}`} className="recall-saved-body" role="dialog" aria-label={`已存快照 · ${visibleSnapshotCount} 张`} hidden={!savedOpen}>
              <div className="recall-more-title"><span>已存快照 · {visibleSnapshotCount} 张</span><button type="button" aria-label="关闭已存快照" onClick={() => { setSavedOpen(false); window.requestAnimationFrame(() => savedToggleRef.current?.focus()); }}><X size={17}/></button></div>
              <div className="recall-saved-filters" role="group" aria-label="按阶段或记录筛选快照">
                {([["all", `全部 ${visibleSnapshotCount}`], ["owner", `当前 ${retainedCount}`], ["pre-entry", "入场前"],
                  ["holding", "持仓"], ["post-review", "事后"]] as const).map(([value, label]) =>
                  <button key={value} type="button" aria-pressed={savedFilter === value} onClick={() => setSavedFilter(value)}>{label}</button>)}
              </div>
              {deletedNotice && <div className="recall-delete-notice" role="status">已删除快照<button type="button" disabled={historyMode} onClick={undoDeleteSnapshot}>撤销</button></div>}
              {!savedOpen ? null : filteredSnapshots.length === 0 ? <p className="recall-empty">当前范围还没有快照。</p> : <ol className="recall-saved-list">
                {filteredSnapshots.map(snapshot => {
                  const index = visibleSnapshots.indexOf(snapshot);
                  const owner = snapshotOwnerLabel(document.decisions, snapshot.decisionId);
                  const time = snapshotMarketTime(snapshot, instrument.market);
                  const cutoff = snapshot.candles.length
                    ? `最后可见 K 线 ${marketZoneLabel(instrument.market)} ${time.split(" · ")[0]}`
                    : time;
                  const replayClock = `回放游标 ${replayClientZoneLabel()} ${formatReplayCursor(snapshot.cursor).split(" (")[0]}`;
                  const cutoffId = `recall-snapshot-time-${index}`;
                  return <li key={snapshot.id}>
                    <button type="button" aria-label={`查看第 ${index + 1} 张快照并编辑，${owner}`} aria-describedby={`${cutoffId} ${cutoffId}-cursor`} onClick={() => { setSavedOpen(false); editSnapshot(snapshot); }} title={`编辑${owner}快照`}>
                      <picture><img src={snapshot.imageDataUrl} alt="" loading="lazy" width={48} height={42} /></picture>
                      <span>
                        <strong>{owner}</strong>
                        <small>{snapshotTitle(snapshot, index, preEntryLabel)}</small>
                        <small className="saved-clock" id={cutoffId} title={time}>{cutoff}</small>
                        <small className="saved-clock" id={`${cutoffId}-cursor`}>{replayClock}</small>
                      </span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <button className="saved-delete" type="button" disabled={historyMode} aria-label={`删除第 ${index + 1} 张快照`}
                      onClick={() => removeSnapshot(snapshot)}><Trash2 size={15} /></button>
                  </li>;
                })}
              </ol>}
            </div>
          </div>
        </>}
        <button ref={planToggleRef} type="button" className="recall-plan-toggle" aria-label="写复盘" aria-expanded={planOpen} onClick={togglePlan} title="写复盘"><ClipboardPenLine size={16}/><span>写复盘</span></button>
      </div>

      <div className="recall-replay-more" data-open={moreOpen ? "true" : "false"} aria-label="更多操作">
        <button
          type="button"
          ref={moreToggleRef}
          className="recall-replay-more__summary"
          aria-label="更多"
          aria-expanded={moreOpen}
          aria-controls={`recall-replay-more-body-${episodeId}`}
          aria-describedby={`recall-replay-more-summary-${episodeId}`}
          title={`更多操作 · ${recordsLabel}`}
          onClick={() => { setSavedOpen(false); toggleMore(); }}
        ><Ellipsis size={18}/><span>更多</span></button>
        <span className="sr-only" id={`recall-replay-more-summary-${episodeId}`}>{recordsLabel}</span>
        <div id={`recall-replay-more-body-${episodeId}`} className="recall-replay-more__body" hidden={!moreOpen}>
          <div className="recall-more-title">更多操作<button type="button" aria-label="关闭更多操作" onClick={() => { toggleMore(); window.requestAnimationFrame(() => moreToggleRef.current?.focus()); }}><X size={17}/></button></div>
          <span className="recall-more-label">回放</span>
          <div className="recall-menu-actions" role="group" aria-label="更多回放与记录动作">
            <button type="button" onClick={toggleHistory} className={historyMode ? "active" : ""} disabled={Boolean(editingSnapshotId)} title={editingSnapshotId ? replayControlReason : undefined}>{historyMode ? <Undo2 size={15} /> : <History size={15} />}{historyMode ? "返回回放" : "查看完整历史"}</button>
            <span className="recall-more-label">复盘</span>
            <details className="recall-snapshot-panel recall-replay-more__panel" aria-label="三阶段代表图">
              <summary>选择总结用图</summary>
              {moreOpen && <RecallStoryboard market={instrument.market} executions={chartExecutions}
                document={document}
                visibleSnapshots={visibleSnapshots}
                canSeeSnapshot={records.canSeeSnapshot}
                disabled={historyMode || storyboardDisabled}
                onChangeDocument={onChangeDocument}
              />}
            </details>
            <button
              type="button"
              ref={completionButton}
              className="complete-button"
              data-completion-status={completionStatus}
              onClick={() => {
                if (completionBlocked) return;
                setConfirmFinish(true);
              }}
              aria-disabled={completionBlocked}
              aria-busy={inFlight}
            ><Check size={15} />完成本次复盘…</button>
            <span className="recall-completion-preview" role="status">
              {historyMode ? "请先返回回放再完成复盘" : completionIssue ?? completionPreview}
            </span>
            {!historyMode && records.locateMissing && <button type="button" onClick={records.locateMissing}>定位缺少快照的决策</button>}
            {confirmFinish && <div className="recall-completion-check" role="group" aria-label="确认完成复盘">
              <p>请检查入场前、持仓、事后的总结用图。确认后将显示完整历史，保存全局总结图并生成新的完成版本。</p>
              <button type="button" onClick={() => setConfirmFinish(false)}>取消</button>
              <button type="button" disabled={completionBlocked} onClick={() => { setConfirmFinish(false); void complete(); }}>保存并完成回合复盘</button>
            </div>}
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
            <summary>全部记录与快照（{visibleSnapshotCount}）</summary>
            <div className="recall-panel-heading"><div><strong>阶段快照</strong><small>{stageSnapshotCount} 份决策快照{visibleHasGlobalSnapshot ? " · 1 份全局总结" : ""}</small></div><span role="status">{snapshotEditWarning ?? saveStatus}</span></div>
            {deletedNotice && <div className="recall-delete-notice" role="status"><Undo2 size={14} />快照已删除<button type="button" disabled={historyMode} onClick={undoDeleteSnapshot}>撤销</button></div>}
            {!moreOpen ? null : visibleSnapshots.length === 0 ? <p className="recall-empty">选中一笔成交，在图表上完成标注后留存快照。</p> : <ol className="recall-snapshot-list">
              {visibleSnapshots.map((snapshot, index) => {
                const owner = snapshotOwnerLabel(document.decisions, snapshot.decisionId);
                const deleteWarning = editingSnapshotId === snapshot.id ? snapshotEditWarning : undefined;
                return <li key={snapshot.id} draggable={!historyMode}
                  onDragStart={(event) => event.dataTransfer.setData("text/recall-snapshot", snapshot.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => !historyMode && onSnapshotDrop(event, snapshot.id)}
                  className={editingSnapshotId === snapshot.id ? "editing" : ""}>
                  <span className="recall-drag-handle" aria-hidden="true"><GripVertical size={16} /></span>
                  <span className="recall-snapshot-owner"><strong>{owner}</strong><small>{snapshotTitle(snapshot, index, preEntryLabel)} · {snapshot.drawings.filter((drawing) => drawing.tool === "text").length} 段文字</small></span>
                  <span className="recall-snapshot-actions">
                    <button type="button" aria-label={`编辑${owner}快照`} disabled={Boolean(snapshotEditWarning)}
                      title={snapshotEditWarning ?? `编辑${owner}快照`} onClick={() => editSnapshot(snapshot)}><ClipboardPenLine size={14} />编辑</button>
                    <button type="button" aria-label={`删除${owner}快照`} disabled={historyMode || Boolean(deleteWarning)}
                      title={deleteWarning ?? `删除${owner}快照`} onClick={() => removeSnapshot(snapshot)}><Trash2 size={14} /></button>
                  </span>
                </li>;
              })}
            </ol>}
          </details>

          <span className="recall-more-label">帮助</span>
          <button type="button" className="recall-inline-help" aria-expanded={helpOpen} onClick={() => setHelpOpen(open => !open)}>操作说明</button>
          {helpOpen && <p className="recall-help-copy">← → 逐根回放，空格播放或暂停。L 查看成交，R 写复盘。保存快照会记录当前图表和标注，可从「已存」找回。按 ? 查看全部快捷键。</p>}
          {selectedExecution && sidebarPhase !== "pre-entry" && <p className="recall-selected-fill"><span>当前决策首笔成交</span> {executionLabel(selectedExecution)} · 成交事实来自导入记录</p>}
        </div>
      </div>

      {(showReplayControlReason || reviewingEarlier || showFirstCloseHint) && <div
        className={showReplayControlReason && candleCount > 0 ? "sr-only" : "recall-replay-bar__secondary"}
        role="status">
        {showFirstCloseHint && <span className="recall-control-note recall-earlier-note">点击「下一根 K 线」查看首根收盘价。</span>}
        {reviewingEarlier && <span className="recall-control-note recall-earlier-note">
          当前回看位置早于所选的决策。{visibleExecution ? "用「选择」工具点击图中已揭示的成交可切换决策。" : "推进回放后可查看成交。"}
        </span>}
        {showReplayControlReason && <span className="recall-control-note">{replayControlReason}</span>}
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
