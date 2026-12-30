"use client";

import { ThemeToggle } from "../theme/theme-toggle";
import {
  BarChart3, ChartNoAxesColumn, ChartSpline, LocateFixed, Ellipsis,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useState, useEffect, useRef, type ComponentProps, type ReactNode, type Ref } from "react";

import type { Instrument, TradeEpisode, TradeNature } from "../../lib/trades/types";
import type { RecallDocument } from "../../lib/recall/types";
import { ChartToolbar } from "../chart/chart-toolbar";
import type { useEvidenceSummary } from "./use-evidence-summary";
import "./recall-b-header.css";

export type RecallHeaderConfirmRequest = {
  message: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
};

export type RecallHeaderProps = {
  density: 180 | 200 | 220;
  onDensity: (density: 180 | 200 | 220) => void;
  showMA: boolean;
  onToggleMA: () => void;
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
  onEpisodeChange: (episodeId: string) => void;
  onToggleNavigation: () => void;
  onToggleStats: () => void;
  onOpenExport: () => void;
  onCloseShortcuts: () => void;
  shortcutCloseRef: Ref<HTMLButtonElement>;
  showHoldingAccount?: boolean;
  returnAction?: ReactNode;
  headerActions?: ReactNode;
};

export function RecallHeader({
  density, onDensity, showMA, onToggleMA, tradeNature,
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
  onEpisodeChange,
  onToggleNavigation,
  onToggleStats,
  onOpenExport,
  onCloseShortcuts,
  shortcutCloseRef,
  showHoldingAccount,
  returnAction, headerActions,
}: RecallHeaderProps) {
  const [menu, setMenu] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    function outside(e: Event) {
      if (!actions.current?.contains(e.target as Node)) setMenu(false);
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("focusin", outside);
    };
  }, [menu]);
  const evidenceStatus = !editingSnapshot && <span className="recall-save-summary" role="status"><span>
            {evidenceSummary.status === "ready"
              ? evidenceSummary.executionCount === episode.executions.length ? "交易摘要已就绪" : "交易摘要与当前成交不一致，请重新读取"
              : evidenceSummary.status === "loading" ? "交易摘要准备中"
              : evidenceSummary.status === "unavailable" ? "交易摘要不可用"
              : evidenceSummary.reason === "background-not-ready" ? "交易摘要后台未就绪"
              : evidenceSummary.reason === "stale-facts" ? "交易事实已变化，请重新读取"
              : "交易摘要读取失败，请重试或重新读取交易事实"}
            </span>
            </span>;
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
            {!menu && <span className="sr-only">{evidenceStatus}</span>}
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
            {!conflict && !draftFailure && !reviewFailure && <span role="status" aria-label={saveStatus}> · {saveStatus}</span>}
          </span>
        </div>
        {returnAction}
        <span className="recall-brand"><b>TR</b> 交易复盘</span>
        <ChartToolbar
          {...toolbar}
          onFitAll={undefined}
          symbol={instrument.symbol}
          instrumentName={instrument.name}
          market={instrument.market}
          recallMode
        />
        <div className="recall-indicators">
          <button type="button" aria-pressed={showMA} onClick={onToggleMA}><ChartSpline size={17}/>均线</button>
          <button type="button" aria-pressed={toolbar.settings.showVolume}
            onClick={() => toolbar.onSettingsChange({ ...toolbar.settings, showVolume: !toolbar.settings.showVolume })}>
            <ChartNoAxesColumn size={17}/>成交量
          </button>
        </div>
        <div className="recall-density" role="group" aria-label="同屏 K 线根数">
          {([180, 200, 220] as const).map(value =>
            <button type="button" key={value} aria-pressed={density === value} onClick={() => onDensity(value)}>{value}</button>)}
        </div>
        <button type="button" className="recall-locate" aria-label="回到当前" title="回到当前" onClick={() => onDensity(density)}>
          <LocateFixed size={17}/><span>回到当前</span>
        </button>
        <div className="recall-header-controls recall-frame-more">
          <label>
            <span>交易回合</span>
            <select aria-label="交易回合" value={episode.id} onChange={(event) => onEpisodeChange(event.target.value)}>
              {episodes.map((item, index) => {
                const label = `第 ${roundNumber(item, index)} 回合`;
                return <option key={item.id} value={item.id}>{blindEpisodeSelection ? label : `${label} · ${item.status === "closed" ? "已平仓" : "持仓中"}`}</option>;
              })}
            </select>
          </label>
          <div className="recall-actions-menu" ref={actions} onKeyDown={event => {
            if (event.key !== "Escape" || !menu) return;
            event.preventDefault();
            setMenu(false);
            trigger.current?.focus();
          }}>
            <button type="button" ref={trigger} aria-label="复盘工具" title="复盘工具" data-warning={evidenceSummary.status === "failed" || (evidenceSummary.status === "ready" && evidenceSummary.executionCount !== episode.executions.length)} aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={19}/></button>
            <div className="recall-actions-list" hidden={!menu} onClick={event => {
              if ((event.target as Element).closest("button")) {
                trigger.current?.focus({ preventScroll: true });
                setMenu(false);
              }
            }}>
            {menu && evidenceStatus}
          {!editingSnapshot && evidenceSummary.status === "failed" && evidenceSummary.reason !== "stale-facts" && <button type="button" className="recall-header-action" onClick={evidenceSummary.retry}>重试交易摘要</button>}
          {!editingSnapshot && evidencePublicationAvailable && (evidenceSummary.status === "failed" || (evidenceSummary.status === "ready" && evidenceSummary.executionCount !== episode.executions.length)) && <button type="button" className="recall-header-action" onClick={evidenceSummary.reload}>重新读取交易事实</button>}
          {toolbar.onFitAll && <button type="button" className="recall-header-action" onClick={toolbar.onFitAll}>适应全部</button>}
          <button type="button" className="recall-header-action" onClick={onToggleNavigation}>
            {focusMode ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            {focusMode ? "标准布局" : "专注图表"}
          </button>
          <button type="button" className="recall-header-action" aria-label="统计" aria-pressed={statsOpen} onClick={onToggleStats}><BarChart3 size={17} />统计</button>
          <button type="button" className="recall-export-button" title="导出已留存内容" onClick={onOpenExport}><Download size={15} />导出</button>
              {headerActions}
              <ThemeToggle className="recall-header-action" showLabel />
            </div>
          </div>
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
            <div><dt>空格</dt><dd>播放或暂停</dd></div>
            <div><dt>L</dt><dd>开合交易列表</dd></div>
            <div><dt>H / P</dt><dd>水平线 / 平行通道</dd></div>
            <div><dt>R / Esc</dt><dd>开合复盘记录 / 关闭当前面板</dd></div>
            <div><dt>J</dt><dd>上一笔决策</dd></div>
            <div><dt>K</dt><dd>揭示下一笔决策</dd></div>
            <div><dt>T</dt><dd>添加图上文字</dd></div>
            <div><dt>⌘ / Ctrl + Z</dt><dd>撤销绘图，按住 Shift 重做</dd></div>
          </dl>
        </div>
      )}
    </>
  );
}
