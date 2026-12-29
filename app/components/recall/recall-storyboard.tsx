"use client";

/* Retained data-URL captures must be displayed verbatim, without image optimization. */
/* eslint-disable @next/next/no-img-element */

import { useRef, useState } from "react";
import { getRecallStoryboard, selectRecallStageSnapshot, STORYBOARD_PHASE_LABELS, STORYBOARD_REASON_LABELS } from "../../lib/recall/storyboard";
import type { RecallDocument } from "../../lib/recall/types";
import { marketTimeLabel } from "../../lib/market/format-market-time";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import type { TradeExecution } from "../../lib/trades/types";
import { NO_REVEALED_EXECUTIONS } from "../../lib/replay/recall-replay";
import { formatReplayCursor, formatLastVisibleCandle } from "../../lib/recall/replay-clock";
import "./recall-storyboard.css";

export type RecallStoryboardProps = {
  document: RecallDocument;
  market?: string;
  executions?: TradeExecution[];
  canSeeSnapshot?: (item: RecallDocument["snapshots"][number]) => boolean;
  visibleSnapshots?: RecallDocument["snapshots"];
  /** Pass the existing optimistic/autosave document updater. No separate persistence channel. */
  onChangeDocument: (document: RecallDocument) => void;
  disabled?: boolean;
};

function snapshotDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date) : "留存时间未知";
}

function decisionLabel(document: RecallDocument, decisionId: string) {
  if (decisionId === "global") return "全局总结";
  if (decisionId === "unassigned") return "待分配快照";
  const index = document.decisions.findIndex((decision) => decision.id === decisionId);
  return index >= 0 ? `决策 ${index + 1}` : "归属待确认";
}

export function RecallStoryboard({ document, market, executions, visibleSnapshots, canSeeSnapshot, onChangeDocument, disabled = false }: RecallStoryboardProps) {
  const [source, setSource] = useState<"draft" | "formal">("draft");
  const storyboardRef = useRef<HTMLElement | null>(null);
  const formal = source === "formal" && !!document.lastCompleted;
  const sourceDocument = formal ? document.lastCompleted! : document;
  // An updated draft may reuse the ID of a formal image. Never infer the
  // formal image's visibility from an ID alone.
  const previewDocument = !visibleSnapshots ? sourceDocument : {
    ...sourceDocument,
    snapshots: formal ? sourceDocument.snapshots.filter(item => canSeeSnapshot ? canSeeSnapshot(item) : visibleSnapshots.some(visible =>
      visible.id === item.id && visible.cursor === item.cursor && visible.executionCursor === item.executionCursor))
      : visibleSnapshots,
  };
  const stages = getRecallStoryboard(previewDocument);
  const describeTime = (time: string) => market && Number.isFinite(Date.parse(time))
    ? marketTimeLabel(time, market) : snapshotDate(time);
  const describeExecution = (cursor: string) => {
    if (cursor === NO_REVEALED_EXECUTIONS) return "首笔成交前（尚未揭示成交）";
    const execution = executions?.find(fill => fill.id === cursor);
    if (execution) return executionHasExactTime(execution)
      ? describeTime(execution.executedAt) : `${execution.executedAt.slice(0, 10)}（仅日期）`;
    return Number.isFinite(Date.parse(cursor)) ? describeTime(cursor) : "暂无可核对的成交时间";
  };
  const legacyCount = previewDocument.snapshots.filter((snapshot) => !snapshot.phase).length;
  const sourceLabel = formal ? "正式版本" : "当前草稿";
  const hasWorkingContent = document.working.drawings.length > 0
    || (document.working.editingContext?.drawings.length ?? 0) > 0
    || (document.working.decisionDrafts ?? []).some((draft) => draft.drawings.length > 0);
  const scrollStoryboardIntoView = () => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(max-width: 900px)").matches) return;
    const storyboard = storyboardRef.current;
    const heading = storyboard?.querySelector<HTMLElement>(".recall-storyboard-heading");
    const scroller = storyboard?.closest<HTMLElement>(".recall-replay-more__body");
    if (!heading || !scroller || scroller.scrollHeight <= scroller.clientHeight) return;
    const alignHeading = () => {
      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const desiredScrollTop = scroller.scrollTop + heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
      scroller.scrollTop = Math.max(0, Math.min(maxScrollTop, desiredScrollTop));
    };
    window.requestAnimationFrame(alignHeading);
  };
  const changeSource = (next: "draft" | "formal") => {
    if (next === source) return;
    setSource(next);
    scrollStoryboardIntoView();
  };

  return <section ref={storyboardRef} className="recall-storyboard" aria-label="三阶段导出画板">
    <header className="recall-storyboard-heading">
      <div><h2>三阶段导出画板</h2><p>选择已留存原图，按判断、持仓、复盘讲述这次交易。</p></div>
      <div className="recall-storyboard-version-switch" role="group" aria-label="画板版本来源">
        <button type="button" aria-pressed={!formal} onClick={() => changeSource("draft")}>当前草稿</button>
        <button type="button" disabled={!document.lastCompleted} aria-pressed={formal} onClick={() => changeSource("formal")}>正式版本</button>
      </div>
    </header>
    <p className="recall-storyboard-notice">导出不含当前未留存编辑</p>
    <p className="recall-storyboard-meta">{formal ? "正式留存版本 · 只读预览" : "草稿画板 · 选择随复盘保存，不会自动完成回合"}。保留原构图，不按后续行情重算早期价格轴。</p>
    {!formal && hasWorkingContent && <p className="recall-storyboard-notice">当前工作图存在编辑状态；下方缩略图仅来自已留存原图，不以工作图推断图源。</p>}
    {legacyCount > 0 && <p className="recall-storyboard-notice">{legacyCount} 张旧快照未记录阶段，未自动归入入场前判断。</p>}
    <div className="recall-storyboard-grid">
      {stages.map((stage, index) => {
        const label = STORYBOARD_PHASE_LABELS[stage.phase];
        const candidates = previewDocument.snapshots.filter((snapshot) => snapshot.phase === stage.phase);
        const explicit = previewDocument.storyboard?.[stage.phase]?.snapshotId;
        const invalid = explicit && !candidates.some((snapshot) => snapshot.id === explicit);
        return <article className="recall-storyboard-card" key={stage.phase} aria-label={`${label} · ${sourceLabel}`}>
          <h3><span>{String(index + 1).padStart(2, "0")}</span>{label}<small>{sourceLabel} · {stage.snapshot ? (stage.selection === "default" ? "自动推荐" : "已选代表图") : "缺少已留存原图"}</small></h3>
          <label className="recall-storyboard-label">代表快照
            <select aria-label={`${label}代表快照`} value={explicit ?? ""} disabled={disabled || formal} onChange={(event) => onChangeDocument(selectRecallStageSnapshot(document, stage.phase, event.target.value || null))}>
              <option value="">自动推荐（仅已知阶段）</option>
              {invalid && <option value={explicit}>原选择已失效</option>}
              {candidates.map((snapshot) => <option key={snapshot.id} value={snapshot.id}>{snapshot.decisionId === "global" ? "全局" : snapshot.decisionId === "unassigned" ? "归属待确认" : previewDocument.decisions.some((decision) => decision.id === snapshot.decisionId) ? `决策 ${previewDocument.decisions.findIndex((decision) => decision.id === snapshot.decisionId) + 1}` : "归属待确认"} · {snapshot.timeframe} · {snapshotDate(snapshot.createdAt)}</option>)}
            </select>
          </label>
          <div className="recall-storyboard-frame">
            {stage.snapshot ? <img src={stage.snapshot.imageDataUrl} alt={`${label}已留存原图`} /> : <p>缺少已留存原图，未生成快照预览</p>}
          </div>
          {stage.snapshot && <dl className="recall-storyboard-snapshot-source">
            <div><dt>图源</dt><dd>{stage.selection === "default" ? "自动推荐" : "已选代表图"} · {decisionLabel(previewDocument, stage.snapshot.decisionId)} · 第 {previewDocument.snapshots.findIndex(image => image.id === stage.snapshot?.id) + 1} 张</dd></div>
            <div><dt>周期</dt><dd>{stage.snapshot.timeframe}</dd></div>
            <div><dt>最后可见 K 线</dt><dd>{market ? formatLastVisibleCandle(stage.snapshot, market) : stage.snapshot.candles.length ? describeTime(stage.snapshot.candles.at(-1)!.knowledgeAt ?? stage.snapshot.candles.at(-1)!.time) : "暂无已收盘行情"}</dd></div>
            <div><dt>回放游标（客户端时区）</dt><dd>{formatReplayCursor(stage.snapshot.cursor)}</dd></div>
            <div><dt>成交截止</dt><dd>{describeExecution(stage.snapshot.executionCursor)}</dd></div>
            <div><dt>留存时间</dt><dd>{snapshotDate(stage.snapshot.createdAt)}</dd></div>
            {stage.snapshot.hasSeenFuture && <div><dt>边界</dt><dd>已看过后续行情 · 复盘补记</dd></div>}
          </dl>}
          {stage.reasons.length > 0 && <ul className="recall-storyboard-reasons">{stage.reasons.map((reason) => <li key={reason}>{STORYBOARD_REASON_LABELS[reason]}</li>)}</ul>}
        </article>;
      })}
    </div>
    <p className="recall-storyboard-meta">此处预览三张代表图。全部决策与附加快照仍保留，可继续在复盘中查看。</p>
  </section>;
}
