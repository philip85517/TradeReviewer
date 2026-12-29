"use client";

/* Retained data-URL captures must be displayed verbatim, without image optimization. */
/* eslint-disable @next/next/no-img-element */

import {
  useMemo,
  useState,
  type DragEvent,
  type ReactElement,
} from "react";

import {
  canUseRecallDirectoryExport,
  chooseRecallDirectory,
  createRecallExportManifest,
  createRecallZipBlob,
  writeRecallExportDirectory,
  type RecallDirectoryExportResult,
  type RecallExportManifest,
  type RecallExportOrder,
  type RecallExportSource,
} from "../../lib/recall-export";
import type { RecallDocument } from "../../lib/recall/types";
import { NO_REVEALED_EXECUTIONS } from "../../lib/replay/recall-replay";
import type { TradeEpisode } from "../../lib/trades/types";
import { formalContentKey } from "../recall/recall-draft";
import { createRecallPptxManifest, recallPptxGlobalChoices } from "../../lib/recall-export/pptx-manifest";
import { createRecallPptxBlob } from "../../lib/recall-export/pptx";
import { formatLastVisibleCandle, formatReplayCursor } from "../../lib/recall/replay-clock";

export type RecallExportDialogProps = {
  document: RecallDocument;
  episode: TradeEpisode;
  onClose: () => void;
  /** The source is supplied so draft ordering cannot overwrite formal history. */
  onOrderChange?: (order: RecallExportOrder, source: RecallExportSource) => void;
  onExported?: (
    result: RecallDirectoryExportResult | { status: "zip" | "pptx"; fileName: string },
  ) => void;
  initialSource?: RecallExportSource;
  generatedAt?: string;
};

function moveItem<T>(items: readonly T[], from: number, to: number) {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function initialSourceFor(document: RecallDocument, requested: RecallExportSource | undefined) {
  return requested === "completed" && document.lastCompleted ? "completed" : "draft";
}

const phaseLabels = {
  "pre-entry": "入场前判断",
  holding: "持仓过程",
  "post-review": "事后复盘",
} as const;

function formatSourceDate(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(new Date(timestamp));
}

function decisionLabel(document: RecallDocument, decisionId: string) {
  if (decisionId === "global") return "全局总结";
  if (decisionId === "unassigned") return "待分配快照";
  const index = document.decisions.findIndex((decision) => decision.id === decisionId);
  return index >= 0 ? `决策 ${index + 1}` : "归属待确认";
}

function formatExecutionCutoff(cursor: string, episode: TradeEpisode) {
  if (!cursor) return "未记录";
  if (cursor === NO_REVEALED_EXECUTIONS) return "首笔成交前（尚未揭示成交）";
  const execution = episode.executions.find((candidate) => candidate.id === cursor);
  if (!execution) return `${cursor}（未找到对应成交记录）`;
  return `${cursor} · ${formatSourceDate(execution.executedAt)}`;
}

function latestGlobalSnapshot(document: RecallDocument) {
  return document.snapshots
    .filter((snapshot) => snapshot.decisionId === "global")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt))[0];
}

function errorName(reason: unknown) {
  return reason && typeof reason === "object" && "name" in reason
    ? String((reason as { name?: unknown }).name ?? "")
    : "";
}

function directoryResultLabel(result: RecallDirectoryExportResult) {
  if (result.status !== "partial") return "";
  if (errorName(result.error) === "NotAllowedError") {
    const path = result.displayPath ? ` · ${result.displayPath}` : "";
    return `未获得目录写入权限（${result.writtenFiles}/${result.totalFiles}），请重试或下载 ZIP${path}`;
  }
  return `目录导出未完成：${result.displayPath ?? "路径未知"}（${result.writtenFiles}/${result.totalFiles}）`;
}

export function RecallExportDialog({
  document,
  episode,
  onClose,
  onOrderChange,
  onExported,
  initialSource,
  generatedAt,
}: RecallExportDialogProps): ReactElement {
  const [source, setSource] = useState<RecallExportSource>(() => initialSourceFor(document, initialSource));
  const [order, setOrder] = useState<RecallExportOrder | undefined>();
  const [draggingSnapshotId, setDraggingSnapshotId] = useState<string | null>(null);
  const [draggingText, setDraggingText] = useState<{ snapshotId: string; key: string } | null>(null);
  const [directoryResult, setDirectoryResult] = useState<RecallDirectoryExportResult | null>(null);
  const [zipDownloaded, setZipDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [pptxBusy, setPptxBusy] = useState(false);
  const [pptxDownloaded, setPptxDownloaded] = useState(false);
  const [globalBundleId, setGlobalBundleId] = useState<string | undefined>();
  const globalChoices = useMemo(() => recallPptxGlobalChoices(document, source), [document, source]);

  const manifestState = useMemo<{ manifest: RecallExportManifest | null; error: string | null }>(() => {
    try {
      return { manifest: createRecallExportManifest(document, episode, {
        source,
        order,
        ...(generatedAt ? { generatedAt } : {}),
      }), error: null };
    } catch (reason) {
      return { manifest: null, error: reason instanceof Error ? reason.message : "导出清单无效" };
    }
  }, [document, episode, generatedAt, order, source]);
  const manifest = manifestState.manifest;
  const selectedDocument = source === "completed" ? document.lastCompleted : document;
  const textByKey = new Map(manifest?.textEntries.map((entry) => [entry.key, entry]));
  const stageImageCount = manifest?.snapshots.filter((snapshot) => snapshot.decisionId !== "global").length ?? 0;
  const globalImageCount = manifest?.snapshots.filter((snapshot) => snapshot.decisionId === "global").length ?? 0;
  const hasDraftAfterCompletion = Boolean(
    document.lastCompleted && formalContentKey(document) !== formalContentKey(document.lastCompleted),
  );
  const currentSourceIsCompleted = document.status === "completed" && !hasDraftAfterCompletion;
  const currentSourceLabel = currentSourceIsCompleted ? "当前完成版本" : "当前草稿（已留存内容）";
  const selectedSourceLabel = source === "draft" ? currentSourceLabel : "上次完成版本";
  const selectedSourceNote = source === "draft"
    ? currentSourceIsCompleted
      ? "当前完成版本的已留存快照；ZIP 与目录不会包含未留存编辑。"
      : "当前草稿的已留存快照。ZIP 和目录不包含未留存的编辑。"
    : "最近一次完成时的已留存快照，不包含当前草稿或未留存编辑。";
  const hasWorkingContent = document.working.drawings.length > 0
    || (document.working.editingContext?.drawings.length ?? 0) > 0
    || (document.working.decisionDrafts ?? []).some((draft) => draft.drawings.length > 0);
  const globalComparison = source === "draft" && document.lastCompleted
    ? (() => {
      const current = latestGlobalSnapshot(document);
      const completed = latestGlobalSnapshot(document.lastCompleted);
      if (!current || !completed) return null;
      return current.imageDataUrl === completed.imageDataUrl
        ? "与上次完成相比：最近留存的全局总结图原图一致。"
        : "与上次完成相比：最近留存的全局总结图原图不同（请以缩略图和图源明细核对，未按张数推断）。";
    })()
    : null;
  const visibleWarnings = manifest?.warnings.filter((warning) => !(
    warning.code === "working-content-excluded" && hasWorkingContent
  )) ?? [];

  const directorySupported = canUseRecallDirectoryExport();
  const controlsLocked = directoryBusy || pptxBusy;

  const clearExportFeedback = () => {
    setDirectoryResult(null);
    setZipDownloaded(false);
    setPptxDownloaded(false);
    setError(null);
  };

  const commitOrder = (next: RecallExportOrder) => {
    if (controlsLocked) return;
    clearExportFeedback();
    setOrder(next);
    onOrderChange?.(next, source);
  };

  const changeSource = (next: RecallExportSource) => {
    if (controlsLocked) return;
    clearExportFeedback();
    setSource(next);
    setOrder(undefined);
    setGlobalBundleId(undefined);
  };

  const orderForManifest = (nextSnapshots: RecallExportManifest["snapshots"]): RecallExportOrder => ({
    snapshotIds: nextSnapshots.map((snapshot) => snapshot.id),
    textIdsBySnapshot: Object.fromEntries(
      nextSnapshots.map((snapshot) => [
        snapshot.id,
        snapshot.textIds.map((key) => textByKey.get(key)!.drawingId),
      ]),
    ),
  });

  const onSnapshotDrop = (event: DragEvent<HTMLLIElement>, targetId: string) => {
    event.preventDefault();
    if (controlsLocked) return;
    if (!manifest || !draggingSnapshotId || draggingSnapshotId === targetId) return;
    const from = manifest.snapshots.findIndex((snapshot) => snapshot.id === draggingSnapshotId);
    const to = manifest.snapshots.findIndex((snapshot) => snapshot.id === targetId);
    if (from < 0 || to < 0) return;
    commitOrder(orderForManifest(moveItem(manifest.snapshots, from, to)));
    setDraggingSnapshotId(null);
  };

  const onTextDrop = (event: DragEvent<HTMLLIElement>, targetSnapshotId: string, targetKey: string) => {
    event.preventDefault();
    if (controlsLocked) return;
    if (!manifest || !draggingText || draggingText.snapshotId !== targetSnapshotId || draggingText.key === targetKey) return;
    const snapshot = manifest.snapshots.find((candidate) => candidate.id === targetSnapshotId);
    if (!snapshot) return;
    const from = snapshot.textIds.indexOf(draggingText.key);
    const to = snapshot.textIds.indexOf(targetKey);
    if (from < 0 || to < 0) return;
    const nextSnapshots = manifest.snapshots.map((candidate) =>
      candidate.id === targetSnapshotId
        ? { ...candidate, textIds: moveItem(candidate.textIds, from, to) }
        : candidate,
    );
    commitOrder(orderForManifest(nextSnapshots));
    setDraggingText(null);
  };

  const downloadZip = () => {
    if (!manifest || typeof window === "undefined") return;
    setDirectoryResult(null);
    setZipDownloaded(false);
    setError(null);
    try {
      const blob = createRecallZipBlob(manifest);
      const href = window.URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = href;
      anchor.download = `${manifest.folderName}.zip`;
      anchor.click();
      window.setTimeout(() => window.URL.revokeObjectURL(href), 0);
      setZipDownloaded(true);
      onExported?.({ status: "zip", fileName: anchor.download });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ZIP 生成失败");
    }
  };

  const exportDirectory = () => {
    if (!manifest || !directorySupported || controlsLocked) return;
    const frozenManifest = manifest;
    setDirectoryBusy(true);
    setDirectoryResult(null);
    setZipDownloaded(false);
    setError(null);
    // Keep picker invocation in this click handler: browsers require a user
    // gesture before showDirectoryPicker can request authorization.
    const picker = chooseRecallDirectory();
    void picker.then((root) => {
      if (!root) {
        const cancelled: RecallDirectoryExportResult = {
          status: "cancelled",
          writtenFiles: 0,
          totalFiles: frozenManifest.files.length,
        };
        setDirectoryResult(cancelled);
        onExported?.(cancelled);
        return;
      }
      return writeRecallExportDirectory(frozenManifest, root).then((result) => {
        setDirectoryResult(result);
        onExported?.(result);
      });
    }).catch((reason) => {
      const partial: RecallDirectoryExportResult = {
        status: "partial",
        writtenFiles: 0,
        totalFiles: frozenManifest.files.length,
        error: reason,
      };
      const namedReason = errorName(reason);
      setError(namedReason === "NotAllowedError"
        ? null
        : `目录导出失败：${reason instanceof Error ? reason.message : "请重试"}`);
      setDirectoryResult(partial);
      onExported?.(partial);
    }).finally(() => setDirectoryBusy(false));
  };

  const downloadPptx = async () => {
    if (controlsLocked) return;
    setError(null); setPptxBusy(true); setPptxDownloaded(false);
    try {
      // Freeze synchronously at the click; async generation cannot absorb later edits.
      const frozen = createRecallPptxManifest(document, { source, globalBundleId, ...(generatedAt ? { generatedAt } : {}) });
      const blob = await createRecallPptxBlob(frozen);
      const href = window.URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = href; anchor.download = frozen.fileName; anchor.click();
      window.setTimeout(() => window.URL.revokeObjectURL(href), 0);
      setPptxDownloaded(true);
      onExported?.({ status: "pptx", fileName: frozen.fileName });
    } catch (reason) {
      setError(`PPTX 导出失败：${reason instanceof Error ? reason.message : "请重试"}。复盘内容未改变。`);
    } finally { setPptxBusy(false); }
  };

  return (
    <section className="recall-export-dialog" role="dialog" aria-modal="true" aria-label="导出复盘">
      <div className="recall-export-context">
        <header>
          <div>
            <h2>导出复盘</h2>
            <p>{manifest?.folderName ?? "无法生成导出清单"}</p>
          </div>
          <button type="button" aria-label="关闭导出" onClick={onClose}>×</button>
        </header>

        <div className="recall-export-source" role="group" aria-label="导出版本">
          <button type="button" className={source === "draft" ? "active" : ""} aria-pressed={source === "draft"} aria-disabled={controlsLocked} onClick={() => changeSource("draft")}>
            {currentSourceLabel}{document.status === "needs-confirmation" && " · 待重新确认"}
          </button>
          {document.lastCompleted && (
            <button type="button" className={source === "completed" ? "active" : ""} aria-pressed={source === "completed"} aria-disabled={controlsLocked} onClick={() => changeSource("completed")}>
              上次完成版本
            </button>
          )}
        </div>
        {document.lastCompleted && <p className="recall-export-source-history">
          “上次完成版本”指最近一次完成（{formatSourceDate(document.lastCompleted.completedAt)}）。再次完成会替换它，这里无法导出更早版本。
        </p>}
      </div>

      {(error ?? manifestState.error) && <p role="alert">{error ?? manifestState.error}</p>}
      {manifest && <p className="recall-export-selection" role="status">
        {selectedSourceLabel} · ZIP／目录含 {manifest.snapshots.length} 张图（阶段 {stageImageCount} · 全局总结 {globalImageCount}）和 1 份复盘文档。
      </p>}
      <p className="recall-export-source-note"><strong>图源：</strong>{selectedSourceNote}</p>
      {globalComparison && <p className="recall-export-comparison" role="status">{globalComparison}</p>}
      {hasWorkingContent && <p className="recall-export-draft-boundary" role="status">
        当前工作图存在编辑状态；下载清单只使用下方已留存原图，不以工作图推断导出内容。若要导出这次编辑，请先留存当前快照，再重新核对缩略图。
      </p>}
      <div className="recall-export-pptx">
        <p>PPTX 仅含三阶段代表图和总结表，缺失项会标明。所有格式均不含未留存的编辑。</p>
        {globalChoices.length > 1 && <label>总结表版本
            <select aria-label="总结表版本" value={globalBundleId ?? globalChoices[0]?.bundleId} onChange={event => { setGlobalBundleId(event.target.value); setPptxDownloaded(false); setError(null); }} disabled={controlsLocked}>
            {globalChoices.map(choice => <option key={choice.bundleId} value={choice.bundleId}>{choice.retainedAt} · 修订 {choice.revision} · {choice.snapshotId}</option>)}
          </select>
        </label>}
        {globalChoices.length === 0 && <p>缺少已留存全局版本组合：PPTX 会明确标记总结缺失。</p>}
        <button type="button" onClick={() => void downloadPptx()} aria-disabled={controlsLocked}>{pptxBusy ? "正在生成 PPTX…" : "下载 PPTX"}</button>
        {pptxDownloaded && <span role="status">PPTX 已开始下载</span>}
      </div>
      {manifest && (
        <>
          <p>预览只包含已留存快照；拖动快照或文字可调整导出顺序。</p>
          {visibleWarnings.length > 0 && (
            <ul className="recall-export-warnings" aria-label="导出提示">
              {visibleWarnings.map((warning) => <li key={`${warning.code}-${warning.decisionId ?? ""}`}>{warning.message}</li>)}
            </ul>
          )}
          <ol className="recall-export-snapshots" aria-label="快照顺序">
            {manifest.snapshots.map((snapshot, index) => {
              const retained = selectedDocument?.snapshots.find((candidate) => candidate.id === snapshot.id);
              const label = decisionLabel(selectedDocument ?? document, snapshot.decisionId);
              return (
                <li
                  key={snapshot.id}
                  draggable={!controlsLocked}
                  onDragStart={() => { if (!controlsLocked) setDraggingSnapshotId(snapshot.id); }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => onSnapshotDrop(event, snapshot.id)}
                >
                  <strong>{label} · 快照 {index + 1}</strong>
                  <span>{snapshot.timeframe} · {snapshot.imagePath}</span>
                  <div className="recall-export-snapshot-evidence">
                    {retained ? <img
                      src={retained.imageDataUrl}
                      alt={`${label}已留存原图预览`}
                      loading="lazy"
                    /> : <p role="alert">找不到对应的留存原图，已停止把文件名当作图源依据。</p>}
                    <div>
                        <p className="recall-export-snapshot-summary">
                          <strong>{label}</strong> · {retained?.phase ? phaseLabels[retained.phase] : "未记录阶段"} · 最后可见 K 线 {retained ? formatLastVisibleCandle(retained, episode.instrument.market) : "未知"} · 回放游标 {retained ? formatReplayCursor(retained.cursor) : "未知"}
                          {retained ? ` · 该原图留存 ${retained.drawings.length} 条画线` : ""}
                        </p>
                      <details className="recall-export-snapshot-details">
                        <summary>查看快照明细</summary>
                        <dl>
                          <div><dt>快照 ID</dt><dd>{retained?.id ?? snapshot.id}</dd></div>
                          <div><dt>留存时间</dt><dd>{retained ? formatSourceDate(retained.createdAt) : "未知"}</dd></div>
                          <div><dt>最后可见 K 线</dt><dd>{retained ? formatLastVisibleCandle(retained, episode.instrument.market) : "未知"}</dd></div>
                          <div><dt>回放游标（客户端时区）</dt><dd>{retained ? formatReplayCursor(retained.cursor) : "未知"}</dd></div>
                          <div><dt>成交截止</dt><dd>{retained ? formatExecutionCutoff(retained.executionCursor, episode) : "未知"}</dd></div>
                          <div><dt>阶段</dt><dd>{retained?.phase ? phaseLabels[retained.phase] : "未记录阶段"}</dd></div>
                          <div><dt>留存画线</dt><dd>{retained?.drawings.length ?? "未知"} 条（仅统计该原图）</dd></div>
                        </dl>
                      </details>
                    </div>
                  </div>
                  {snapshot.textIds.length > 0 && (
                    <ol className="recall-export-texts" aria-label={`${snapshot.id}文字顺序`}>
                      {snapshot.textIds.map((key) => {
                        const entry = textByKey.get(key);
                        if (!entry) return null;
                        return (
                          <li
                            key={key}
                            draggable={!controlsLocked}
                            onDragStart={(event) => {
                              event.stopPropagation();
                              if (!controlsLocked) setDraggingText({ snapshotId: snapshot.id, key });
                            }}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => onTextDrop(event, snapshot.id, key)}
                          >
                            <span aria-hidden="true">⋮⋮</span> <pre>{entry.text}</pre>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </li>
              );
            })}
          </ol>
          <footer>
            <small className="recall-export-footer-source">导出来源：{selectedSourceLabel}</small>
            <button type="button" onClick={downloadZip} disabled={!manifest || controlsLocked}>下载 ZIP</button>
            <button type="button" onClick={exportDirectory} disabled={!manifest || !directorySupported} aria-disabled={controlsLocked}>
              {directoryBusy ? "正在导出目录…" : "导出到本地目录"}
            </button>
            {directoryBusy && <span role="status" aria-live="polite">正在写入目录，请勿切换导出版本或顺序…</span>}
            {!directorySupported && <small>当前浏览器不支持安全目录写入，请下载 ZIP。</small>}
            {zipDownloaded && <span role="status">ZIP 已开始下载</span>}
            {directoryResult?.status === "success" && <span role="status">已写入 {directoryResult.displayPath}</span>}
            {directoryResult?.status === "partial" && <span role="alert">{directoryResultLabel(directoryResult)}</span>}
            {directoryResult?.status === "cancelled" && <span role="status">已取消目录选择</span>}
          </footer>
        </>
      )}
    </section>
  );
}

export default RecallExportDialog;
