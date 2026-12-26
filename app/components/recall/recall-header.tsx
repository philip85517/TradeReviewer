"use client";

import {
  BarChart3,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import type { ComponentProps, ReactNode, Ref } from "react";

import type { Instrument, TradeEpisode, TradeNature } from "../../lib/trades/types";
import type { RecallDocument, RecallPhase } from "../../lib/recall/types";
import { ChartToolbar } from "../chart/chart-toolbar";
import type { useEvidenceSummary } from "./use-evidence-summary";

export type RecallHeaderConfirmRequest = {
  message: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
};

export type RecallHeaderProps = {
  tradeNature: TradeNature;
  instrument: Instrument;
  document: RecallDocument;
  episode: TradeEpisode;
  episodes: TradeEpisode[];
  roundNumber: (episode: TradeEpisode, index: number) => number;
  toolbar: Omit<ComponentProps<typeof ChartToolbar>, "symbol" | "instrumentName" | "market">;
  evidenceSummary: ReturnType<typeof useEvidenceSummary>;
  evidencePublicationAvailable: boolean;
  editingSnapshot: boolean;
  blindEpisodeSelection: boolean;
  conflict: boolean;
  phase: RecallPhase;
  snapshotPhase?: RecallPhase;
  preEntryLabel: string;
  navOpen: boolean;
  focusMode: boolean;
  statsOpen: boolean;
  shortcutsOpen: boolean;
  dirty: boolean;
  hasFormalDraft: boolean;
  saveStatus: string;
  draftFailure: string | null;
  reviewFailure?: string | null | false;
  onOpenConfirm: (request: RecallHeaderConfirmRequest) => void;
  onReloadEpisode: () => void | Promise<void>;
  onRetryDraft: () => void;
  onRetryReview?: () => void;
  onPhaseChange: (phase: RecallPhase) => void | Promise<void>;
  onEpisodeChange: (episodeId: string) => void;
  onToggleNavigation: () => void;
  onToggleStats: () => void;
  onOpenExport: () => void;
  onCloseShortcuts: () => void;
  navToggleRef: Ref<HTMLButtonElement>;
  shortcutCloseRef: Ref<HTMLButtonElement>;
  showHoldingAccount?: boolean;
  headerActions?: ReactNode;
};

export function RecallHeader({
  tradeNature,
  instrument,
  document,
  episode,
  episodes,
  roundNumber,
  toolbar,
  evidenceSummary,
  evidencePublicationAvailable,
  editingSnapshot,
  blindEpisodeSelection,
  conflict,
  phase,
  snapshotPhase,
  preEntryLabel,
  navOpen,
  focusMode,
  statsOpen,
  shortcutsOpen,
  dirty,
  hasFormalDraft,
  saveStatus,
  draftFailure,
  reviewFailure,
  onOpenConfirm,
  onReloadEpisode,
  onRetryDraft,
  onRetryReview,
  onPhaseChange,
  onEpisodeChange,
  onToggleNavigation,
  onToggleStats,
  onOpenExport,
  onCloseShortcuts,
  navToggleRef,
  shortcutCloseRef,
  showHoldingAccount,
  headerActions,
}: RecallHeaderProps) {
  const phaseOptions: ReadonlyArray<readonly [RecallPhase, string]> = [
    ["pre-entry", preEntryLabel],
    ["holding", "持仓过程"],
    ["post-review", "事后复盘"],
  ];
  const hasCurrentDraftChanges = dirty || hasFormalDraft;
  const statusLabel = document.status === "completed"
    ? hasCurrentDraftChanges ? "草稿 · 基于上次完成版" : "已完成"
    : document.status === "needs-confirmation"
      ? "草稿 · 待重新确认"
      : hasCurrentDraftChanges ? "草稿 · 有草稿修改" : "草稿";

  return (
    <>
      <header className="recall-header recall-frame-header">
        <div className="recall-heading">
          <span className="eyebrow">{tradeNature === "simulation" ? "TradingView · 模拟盘" : "导入交易 · 回忆复盘"}</span>
          {showHoldingAccount ? (
            <h1 className="recall-holding-title" title={`${instrument.name} · ${instrument.symbol} · ${episode.accountLabel} · ${episode.accountId}`}>
              <span>{instrument.name}</span>{" "}
              <small><bdi>{episode.accountLabel || episode.accountId}</bdi></small>
            </h1>
          ) : <h1 title={`${instrument.name} · ${instrument.symbol}`}>{instrument.name} <small>{instrument.symbol}</small></h1>}
          <span className="recall-status" data-status={document.status}>
            {conflict && <span className="recall-save-error" role="alert">
              <span>版本冲突 · 当前编辑已保留</span>
              <button type="button" onClick={() => onOpenConfirm({
                message: "重新载入将用服务端版本替换本地未保存的计划、图形、快照和回放位置。取消可继续保留当前编辑。确定重新载入？",
                confirmLabel: "重新载入",
                onConfirm: onReloadEpisode,
              })}>重新载入</button>
            </span>}
            {draftFailure && <span className="recall-save-error" role="alert">
              <span title={draftFailure}>复盘草稿保存失败 · {draftFailure}</span>
              <button type="button" aria-label="重试保存复盘草稿" onClick={onRetryDraft}>重试</button>
            </span>}
            {reviewFailure && <span className="recall-save-error" role="alert">
              <span>复盘状态保存失败 · {reviewFailure}</span>
              <button type="button" aria-label="重试保存复盘状态" onClick={onRetryReview}>重试</button>
            </span>}
            <span className="recall-save-context" data-version-state={document.status === "completed" && hasCurrentDraftChanges ? "draft-after-completion" : document.status}>
              {statusLabel}
            </span>
            {!conflict && !draftFailure && !reviewFailure && <span role="status"> · {saveStatus}</span>}
            {!editingSnapshot && <span className="recall-save-summary" role="status"> · <span>
            {evidenceSummary.status === "ready"
              ? evidenceSummary.executionCount === episode.executions.length ? "交易摘要已就绪" : "交易摘要与当前成交不一致，请重新读取"
              : evidenceSummary.status === "loading" ? "交易摘要准备中"
              : evidenceSummary.status === "unavailable" ? "交易摘要不可用"
              : evidenceSummary.reason === "background-not-ready" ? "交易摘要后台未就绪"
              : evidenceSummary.reason === "stale-facts" ? "交易事实已变化，请重新读取"
              : `交易摘要读取失败：${evidenceSummary.reason}`}
            </span>
            </span>}
          </span>
        </div>
        <ChartToolbar
          {...toolbar}
          symbol={instrument.symbol}
          instrumentName={instrument.name}
          market={instrument.market}
        />
        <nav className="recall-phases recall-frame-actions" aria-label="复盘阶段">
          {phaseOptions.map(([value, label]) => <button type="button" key={value} aria-pressed={(snapshotPhase ?? phase) === value} disabled={editingSnapshot} onClick={() => void onPhaseChange(value)}>{label}</button>)}
        </nav>
        <div className="recall-header-controls recall-frame-more">
          {!editingSnapshot && evidenceSummary.status === "failed" && evidenceSummary.reason !== "stale-facts" && <button type="button" className="recall-header-action" onClick={evidenceSummary.retry}>重试交易摘要</button>}
          {!editingSnapshot && evidencePublicationAvailable && (evidenceSummary.status === "failed" || (evidenceSummary.status === "ready" && evidenceSummary.executionCount !== episode.executions.length)) && <button type="button" className="recall-header-action" onClick={evidenceSummary.reload}>重新读取交易事实</button>}
          <label>
            <span>交易回合</span>
            <select aria-label="交易回合" value={episode.id} onChange={(event) => onEpisodeChange(event.target.value)}>
              {episodes.map((item, index) => {
                const label = `第 ${roundNumber(item, index)} 次`;
                return <option key={item.id} value={item.id}>{blindEpisodeSelection ? label : `${label} · ${item.status === "closed" ? "已平仓" : "持仓中"}`}</option>;
              })}
            </select>
          </label>
          <button type="button" className="recall-icon-button" title={focusMode ? "切换到标准布局" : "切换到专注布局"} aria-label={focusMode ? "展开复盘导航，切换到标准布局" : "收起复盘导航，切换到专注布局"} ref={navToggleRef} aria-expanded={navOpen} onClick={onToggleNavigation}>
            {navOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
          </button>
          <button type="button" className="recall-icon-button" aria-label="统计" aria-pressed={statsOpen} onClick={onToggleStats}><BarChart3 size={17} /></button>
          <button type="button" className="recall-export-button" title="导出已留存内容" onClick={onOpenExport}><Download size={15} />导出</button>
          {headerActions}
        </div>
      </header>

      {shortcutsOpen && (
        <div className="recall-shortcut-popover" role="dialog" aria-label="快捷键说明">
          <div className="recall-shortcut-popover__header">
            <h2>快捷键说明</h2>
            <button ref={shortcutCloseRef} type="button" aria-label="关闭快捷键说明" onClick={onCloseShortcuts}>×</button>
          </div>
          <dl>
            <div><dt>?</dt><dd>打开或关闭此说明</dd></div>
            <div><dt>← / →</dt><dd>回看或揭示下一根 K 线</dd></div>
            <div><dt>K</dt><dd>揭示下一笔决策</dd></div>
            <div><dt>T</dt><dd>进入 Text 标注工具</dd></div>
            <div><dt>⌘ / Ctrl + Z</dt><dd>撤销绘图操作</dd></div>
          </dl>
        </div>
      )}
    </>
  );
}
