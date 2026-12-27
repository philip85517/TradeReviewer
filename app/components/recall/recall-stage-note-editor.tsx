"use client";

import type { RecallNoteBoundary, RecallPhase, RecallStageNote } from "../../lib/recall/types";

import { formatMarketCursorShort } from "./recall-format";

export type RecallStageNoteEditorProps = {
  instrumentMarket?: string;
  phase: RecallPhase;
  commentSide?: "buy" | "sell";
  note?: RecallStageNote;
  readOnly?: boolean;
  hasSeenFuture?: boolean;
  knowledgeCutoff: RecallNoteBoundary;
  onChange?: (text: string) => void;
};

export const recallStagePrompt: Record<RecallPhase, string> = {
  "pre-entry": "准备在什么条件下入场？",
  holding: "接下来怎么管理仓位？",
  "post-review": "这次交易有按计划执行吗？",
};

const recallStageHint: Record<RecallPhase, string> = {
  "pre-entry": "记录你当时看到的条件与依据。",
  holding: "记录接下来如何管理仓位。",
  "post-review": "对照计划，记录执行情况与偏差。",
};

const placeholders: Record<RecallPhase, string> = {
  "pre-entry": "写下入场信号和放弃交易的条件…",
  holding: "写下加减仓、止损或退出的条件…",
  "post-review": "哪些操作符合计划？下次会怎么做？",
};

export function RecallStageNoteEditor({
  phase,
  commentSide,
  instrumentMarket,
  note,
  readOnly = false,
  hasSeenFuture = false,
  knowledgeCutoff,
  onChange,
}: RecallStageNoteEditorProps) {
  const action = commentSide === "buy" ? "买入" : "卖出";
  const question = commentSide ? `为什么在这里${action}？` : recallStagePrompt[phase];
  const supplement = note?.source === "supplement" || hasSeenFuture;
  const labelId = `recall-stage-note-label-${phase}`;
  return (
    <section className="recall-stage-note" aria-labelledby={labelId}>
      <span id={labelId} className="recall-stage-note__sr-only">阶段笔记</span>
      <div className="recall-stage-note__question-row">
        <p className="recall-stage-note__question">{question}</p>
        <span className={`recall-stage-note__source${supplement ? " is-supplement" : ""}`}>
          {supplement ? "补记" : "原始"}
        </span>
      </div>
      <p className="recall-stage-note__hint">{commentSide ? `评论会关联到这笔${action}成交。` : recallStageHint[phase]}</p>
      <textarea
        className="recall-stage-note__input"
        aria-label={`阶段笔记：${question}`}
        value={note?.text ?? ""}
        readOnly={readOnly || !onChange}
        rows={4}
        placeholder={readOnly ? "尚未记录" : commentSide ? `写下${action}信号、依据和当时的考虑…` : placeholders[phase]}
        onChange={(event) => onChange?.(event.target.value)}
      />
      <p className="recall-stage-note__boundary">
        {supplement
          ? "现在填写的内容会标为补记，原始判断不变。"
          : `基于当前已知行情 · ${instrumentMarket && Number.isFinite(Date.parse(knowledgeCutoff.cursor)) ? formatMarketCursorShort(knowledgeCutoff.cursor, instrumentMarket) : knowledgeCutoff.cursor}`}
      </p>
    </section>
  );
}
