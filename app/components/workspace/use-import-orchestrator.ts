import { useRef, useState } from "react";
import { applyScopedMonthlyEvidence, scopeStatementParseResult, scopedRecords, supplementChangeSummary, supplementChanges, type SupplementScope } from "../../lib/import/scoped-supplement";
import type { StatementParseResult, TradingViewSimulationContext } from "../../lib/import/contracts";
import { enrichStatementImport, type EnrichedImportResult } from "../../lib/import/enrich-import";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../../lib/import/statement-evidence";
import { belongsToMonthlyDocument } from "../../lib/import/statement-identity";
import { assessMonthlyReimport } from "../../lib/import/monthly-reimport";
import type { StatementTimeOptions } from "../../lib/import/monthly-statement";
import { applyReconciliationDecisions, reconcileExecutions, type ReconciliationDecision } from "../../lib/import/execution-reconciliation";
import { createImportPreview, type ImportPreview } from "../../lib/import/import-preview";
import { mergeTradingViewReimports } from "../../lib/import/tradingview-reimport";
import { canonicalInstrumentId } from "../../lib/instruments/display-name";
import type { InstrumentMetadataRepository } from "../../lib/storage/instrument-metadata-repository";
import type { ImportHistoryEntry } from "../../lib/storage/import-history";
import type { TradeRevisionRequest } from "../../lib/storage/trade-revisions";
import { tradeRepairClient } from "../../lib/storage/trade-repair-client";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import type { ImportPhase } from "../review/episode-sidebar";
import { useScreenshotImport, type PreparedScreenshotImport, type ScreenshotImportDependencies } from "../import/use-screenshot-import";
import { mergeExecutions } from "../../lib/storage/import-library";
import { sortedEpisodes, marketRanges } from "./market-read";
import { requiredRangeExpanded } from "../../lib/market/sync-range";

import type { MarketDataUpdateOptions } from "./use-market-refresh-controller";

type ImportDependencies = {
  currentExecutionSnapshot: () => TradeExecution[];
  metadataRepository: InstrumentMetadataRepository;
  storageClient: SqliteHttpClient;
  reviewing: boolean;
  screenshotImportDependencies?: Partial<ScreenshotImportDependencies>;
  notify: (message: string) => void;
  setImportError: (message: string | null) => void;
  selectImportedSummary: (summary: InstrumentTradeSummary, episodeId?: string) => boolean;
  commitImportedExecutions: (executions: TradeExecution[]) => void;
  applyCorrectedExecutions: (executions: TradeExecution[]) => void;
  startMarketDataUpdate: (instrumentIds?: readonly string[], options?: MarketDataUpdateOptions) => Promise<boolean>;
};

export function useImportOrchestrator({
  currentExecutionSnapshot, metadataRepository, storageClient, reviewing, screenshotImportDependencies,
  notify, setImportError, selectImportedSummary, commitImportedExecutions,
  applyCorrectedExecutions, startMarketDataUpdate,
}: ImportDependencies) {
  const supplementScopeRef = useRef<SupplementScope | null>(null);
  const [supplementScope, setSupplementScope] = useState<SupplementScope | null>(null);
  const [supplementExcluded, setSupplementExcluded] = useState(0);
  const supplementSaving = useRef(false);
  const supplementRequestRef = useRef<TradeRevisionRequest | null>(null);
  const [savingSupplement, setSavingSupplement] = useState(false);
  const screenshotExcludedRef = useRef(0);
  function clearSupplement() { supplementRequestRef.current = null; supplementScopeRef.current = null; setSupplementScope(null); setSupplementExcluded(0); }
  const [pendingImport, setPendingImport] = useState<ImportPreview | null>(
    null,
  );
  const [pendingTradingViewFile, setPendingTradingViewFile] =
    useState<File | null>(null);
  const [pendingParsedImport, setPendingParsedImport] =
    useState<StatementParseResult | null>(null);
  const [monthlyReview, setMonthlyReview] = useState<{ file: File; parsed: StatementParseResult } | null>(null);
  const [monthlyConflictDecisions, setMonthlyConflictDecisions] = useState<ReadonlyMap<string, ReconciliationDecision>>(new Map());
  const importFileQueue = useRef<File[]>([]);
  const [pendingEnrichedImport, setPendingEnrichedImport] =
    useState<EnrichedImportResult | null>(null);
  const [pendingImportOriginalExecutions, setPendingImportOriginalExecutions] =
    useState<TradeExecution[] | null>(null);
  const [pendingImportMergeBase, setPendingImportMergeBase] =
    useState<TradeExecution[] | null>(null);
  const [pendingScreenshotDecisions, setPendingScreenshotDecisions] =
    useState<ReadonlyMap<string, ReconciliationDecision> | null>(null);
  const [importHistory, setImportHistory] = useState<ImportHistoryEntry[]>(
    [],
  );
  const [showImportHistory, setShowImportHistory] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPhase, setImportPhase] = useState<ImportPhase>("idle");
  const [savingImport, setSavingImport] = useState(false);
  const [retryingUnresolved, setRetryingUnresolved] = useState(false);
  const importRequestSequence = useRef(0);

  function previewForImport(
    fileName: string,
    enriched: EnrichedImportResult,
    screenshotMetadata?: {
      captureCount: number;
      duplicateTradeCount: number;
      conflictTradeCount: number;
    },
    options?: { allowIncompleteMonthlyReimport?: boolean },
  ) {
    const basePreview = createImportPreview(
      fileName,
      enriched,
      screenshotMetadata
        ? {
            sourceKind: "screenshot",
            captureCount: screenshotMetadata.captureCount,
            duplicateTradeCount: screenshotMetadata.duplicateTradeCount,
            conflictTradeCount: screenshotMetadata.conflictTradeCount,
          }
        : undefined,
    );
    if (screenshotMetadata) return basePreview;
    const incompleteReplacement = Boolean(
      enriched.monthly &&
        !options?.allowIncompleteMonthlyReimport &&
        (enriched.unresolved.length > 0 ||
          enriched.exclusions.some(
            (exclusion) => exclusion.category === "invalid-row",
          )) &&
        currentExecutionSnapshot().some((execution) =>
          belongsToMonthlyDocument(execution, enriched.monthly!),
        ),
    );
    const current = currentExecutionSnapshot().filter(
      (execution) =>
        !enriched.monthly ||
        !belongsToMonthlyDocument(execution, enriched.monthly),
    );
    const tradingViewMerge = enriched.broker === "tradingview"
      ? mergeTradingViewReimports(current, enriched.importable)
      : undefined;
    const merged = tradingViewMerge?.merged ?? (
      tradingViewMerge
        ? current
        : mergeExecutions(current, enriched.importable)
    );
    const retainedIncomingCount = Math.max(
      0,
      merged.length - current.length,
    );
    const libraryDuplicateCount = tradingViewMerge
      ? tradingViewMerge.reconciliation.duplicates.length
      : Math.max(
          0,
          enriched.importable.length - retainedIncomingCount,
        );
    const tradingViewConflicts = tradingViewMerge?.reconciliation.conflicts ?? [];
    return {
      ...basePreview,
      ...(incompleteReplacement ? { blocked: true, blockingReason: "同一月结单仍有证券分类未完成，暂不替换已存成交。请重试分类或取消；旧记录保持不变。" } : {}),
      ...(tradingViewConflicts.length > 0
        ? {
            blocked: true,
            blockingReason: "同一 TradingView 来源的已有成交与本次导入财务字段不一致，已阻止导入；请核对原文件。",
            conflictTradeCount: tradingViewConflicts.reduce(
              (total, conflict) => total + conflict.incoming.length,
              0,
            ),
          }
        : {}),
      duplicateTradeCount:
        basePreview.duplicateTradeCount + libraryDuplicateCount,
    };
  }

  function previewForScopedSupplement(
    preview: ImportPreview,
    before: TradeExecution[],
    scope: SupplementScope,
    parserDuplicateTradeCount: number,
  ): ImportPreview {
    const monthlyDocumentId = preview.monthly?.documentId;
    const monthlyHistory = monthlyDocumentId && preview.monthly
      ? selectMonthlyEvidenceHistory([
          ...importHistory.filter((entry) => entry.monthly?.documentId === monthlyDocumentId),
          { id: preview.id, importedAt: new Date().toISOString(), monthly: preview.monthly },
        ])
      : [];
    const mergedExecutions = mergeExecutions(before, preview.records);
    const after = applyScopedMonthlyEvidence(mergedExecutions, monthlyHistory, scope);
    const changeSummary = supplementChangeSummary(before, preview.records, after, scope);
    return {
      ...preview,
      duplicateTradeCount: parserDuplicateTradeCount + changeSummary.unchangedTradeCount,
      supplementChangeSummary: changeSummary,
    };
  }

  async function prepareScreenshotImport(
    prepared: PreparedScreenshotImport,
  ) {
    const requestId = ++importRequestSequence.current;
    const originalExecutions = currentExecutionSnapshot();
    if (supplementScopeRef.current) setSupplementExcluded(screenshotExcludedRef.current);
    const { incomingToMerge } =
      applyReconciliationDecisions(
        originalExecutions,
        prepared.reconciliation,
        prepared.decisions,
      );
    const incomingInstrumentIds = new Set(
      incomingToMerge.map(({ instrument }) => instrument.id),
    );
    const parsed: StatementParseResult = {
      ...prepared.parsed,
      records: incomingToMerge,
      candidates: prepared.parsed.candidates.filter((candidate) =>
        incomingInstrumentIds.has(
          canonicalInstrumentId(candidate.symbol, candidate.market),
        ),
      ),
    };
    const conflictTradeCount = prepared.reconciliation.conflicts.reduce(
      (total, conflict) => total + conflict.incoming.length,
      0,
    );
    setImporting(true);
    setImportPhase("classifying");
    setImportError(null);
    setPendingImport(null);
    setPendingParsedImport(parsed);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(originalExecutions);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(prepared.decisions);
    try {
      await Promise.resolve();
      setImportPhase("resolving");
      const rawEnriched = await enrichStatementImport(parsed, {
        repository: metadataRepository,
      });
      if (requestId !== importRequestSequence.current) return;
      const survivorReconciliation = reconcileExecutions(
        originalExecutions,
        rawEnriched.importable,
      );
      const { currentAfterReplacements, incomingToMerge: survivors } =
        applyReconciliationDecisions(
          originalExecutions,
          survivorReconciliation,
          prepared.decisions,
        );
      const enriched = { ...rawEnriched, importable: survivors };
      const preview = previewForImport(prepared.fileName, enriched, {
        captureCount: prepared.captureCount,
        duplicateTradeCount: prepared.reconciliation.duplicates.length,
        conflictTradeCount,
      });
      setPendingEnrichedImport(enriched);
      setPendingImportMergeBase(currentAfterReplacements);
      setPendingImport(preview);
      setImportPhase("ready");
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      setImportError(
        error instanceof Error
          ? error.message
          : "截图成交补全失败，请检查后重试。",
      );
      setImportPhase("idle");
      setPendingImportOriginalExecutions(null);
      setPendingImportMergeBase(null);
      setPendingScreenshotDecisions(null);
      throw error;
    } finally {
      if (requestId === importRequestSequence.current) {
        setImporting(false);
      }
    }
  }

  async function prepareStatementPreview(file: File, parsed: StatementParseResult, requestId: number) {
    setMonthlyConflictDecisions(new Map());
    setPendingParsedImport(parsed);
    setImportPhase("resolving");
    const rawEnriched = await enrichStatementImport(parsed, { repository: metadataRepository });
    if (requestId !== importRequestSequence.current) return;
    if (parsed.monthly) {
      const current = currentExecutionSnapshot();
      const reimport = assessMonthlyReimport(
        current,
        parsed.records,
        rawEnriched,
        parsed.monthly,
      );
      setPendingImportOriginalExecutions(current);
      setPendingImportMergeBase(
        reimport.idempotent
          ? current
          : current.filter((e) => !belongsToMonthlyDocument(e, parsed.monthly!)),
      );
      setPendingEnrichedImport(reimport.enriched);
      const preview = previewForImport(file.name, reimport.enriched, undefined, {
          allowIncompleteMonthlyReimport: reimport.idempotent,
      });
      const scope = supplementScopeRef.current;
      setPendingImport(scope
        ? previewForScopedSupplement(
            preview,
            current,
            scope,
            reimport.enriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
          )
        : preview);
      setImportPhase("ready");
      return;
    }
    setPendingImportMergeBase(null);
    setPendingEnrichedImport(rawEnriched);
    const preview = previewForImport(file.name, rawEnriched);
    const scope = supplementScopeRef.current;
    setPendingImport(scope
      ? previewForScopedSupplement(
          preview,
          currentExecutionSnapshot(),
          scope,
          rawEnriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
        )
      : preview);
    setImportPhase("ready");
  }

  async function continueMonthlyReview() {
    if (!monthlyReview || monthlyReview.parsed.blocked) return;
    const requestId = ++importRequestSequence.current;
    setImporting(true);
    try {
      await prepareStatementPreview(monthlyReview.file, monthlyReview.parsed, requestId);
      if (requestId === importRequestSequence.current) setMonthlyReview(null);
    } catch (error) {
      if (requestId === importRequestSequence.current) {
        setImportError(error instanceof Error ? error.message : "月结单分类失败，请重试");
        setImportPhase("idle");
      }
    } finally { if (requestId === importRequestSequence.current) setImporting(false); }
  }

  function startStatementBatch(files: File[]) {
    const [first, ...rest] = [...files].sort((a, b) => a.name.localeCompare(b.name));
    importFileQueue.current = rest;
    if (first) void parseImport(first);
  }

  async function parseImport(file: File, timeOptions: StatementTimeOptions = {}, tradingViewContext?: TradingViewSimulationContext) {
    setPendingTradingViewFile(null);
    screenshotImport.cancel();
    const requestId = ++importRequestSequence.current;
    setImporting(true);
    setImportPhase("detecting");
    setImportError(null);
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    setMonthlyReview(null);
    let parserModuleLoaded = false;
    try {
      const { parseBrokerStatement } = await import("../../lib/import/dispatcher");
      parserModuleLoaded = true;
      if (requestId !== importRequestSequence.current) return;
      setImportPhase("parsing");
      const parsedResult = tradingViewContext
        ? await parseBrokerStatement(file, { ...timeOptions, tradingViewContext })
        : Object.keys(timeOptions).length > 0
          ? await parseBrokerStatement(file, timeOptions)
          : await parseBrokerStatement(file);
      if (requestId !== importRequestSequence.current) return;
      const scope = supplementScopeRef.current;
      const parsed = scope && parsedResult.broker !== "unknown"
        ? scopeStatementParseResult(parsedResult, scope)
        : parsedResult;
      if (scope && parsed.broker !== "unknown") {
        setSupplementExcluded(parsedResult.records.length - parsed.records.length);
        setPendingImportOriginalExecutions(currentExecutionSnapshot());
        // A monthly statement can add evidence to an existing target fill even
        // when this parse contributes no new execution. Keep that path open;
        // only a file with neither target fills nor monthly evidence is empty.
        if (!parsed.records.length && !parsed.monthly) throw new Error("文件中没有当前股票和账户的成交，范围外记录已排除。");
        if (parsed.records.length && reconcileExecutions(currentExecutionSnapshot(), parsed.records).conflicts.length) throw new Error("当前账户存在冲突成交，请先在数据检查中核对修订，再补充导入。未覆盖原记录。");
      }
      if (requestId !== importRequestSequence.current) return;
      if (parsed.broker !== "unknown" && parsed.monthly) {
        setMonthlyReview({ file, parsed });
        setImportPhase("ready");
        return;
      }
      if (parsed.broker === "unknown" || parsed.blocked) {
        const missingTradingViewContext = parsed.diagnostics.some(
          (diagnostic) =>
            diagnostic.code === "tradingview-missing-instrument-context",
        );
        if (missingTradingViewContext && !tradingViewContext) {
          setPendingTradingViewFile(file);
          setImporting(false);
          setImportPhase("idle");
          return;
        }
        const message = parsed.diagnostics.find(
          (diagnostic) => diagnostic.severity === "error",
        )?.message;
        throw new Error(message ?? "暂时无法识别这个交易记录");
      }
      if (parsed.broker === "tradingview") {
        const incoming = parsed.records[0];
        const contextConflict = currentExecutionSnapshot().some(
          (existing) =>
            existing.source.platform === "tradingview" &&
            existing.source.fileFingerprint === incoming.source.fileFingerprint &&
            existing.instrument.id !== incoming.instrument.id,
        );
        if (contextConflict) {
          throw new Error("同一 CSV 已关联到另一证券，已停止导入。请核对原导入记录与本次证券代码。");
        }
      }
      setImportPhase("classifying");
      await Promise.resolve();
      await prepareStatementPreview(file, parsed, requestId);
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      // A failed selection must not resume after an unrelated file is confirmed.
      importFileQueue.current = [];
      setImportError(
        !parserModuleLoaded
          ? "导入组件加载失败，请刷新页面后重试。"
          : error instanceof Error
            ? error.message
            : "暂时无法识别这个文件。请确认它来自富途、Tiger 或 A股招商证券格式。",
      );
      setImportPhase("idle");
    } finally {
      if (requestId === importRequestSequence.current) {
        setImporting(false);
      }
    }
  }

  async function retryUnresolved(instrumentIds: string[]) {
    if (
      instrumentIds.length === 0 ||
      !pendingParsedImport ||
      !pendingEnrichedImport ||
      !pendingImport
    ) {
      return;
    }
    const requestId = ++importRequestSequence.current;
    setRetryingUnresolved(true);
    setImportError(null);
    try {
      const rawEnriched = await enrichStatementImport(pendingParsedImport, {
        repository: metadataRepository,
        forceRefresh: true,
        onlyInstrumentIds: instrumentIds,
        previous: pendingEnrichedImport,
      });
      if (requestId !== importRequestSequence.current) return;
      let enriched = rawEnriched;
      const screenshotDuplicateTradeCount = pendingImport.duplicateTradeCount;
      let screenshotConflictTradeCount = pendingImport.conflictTradeCount ?? 0;
      if (
        pendingImport.sourceKind === "screenshot" &&
        pendingImportOriginalExecutions &&
        pendingScreenshotDecisions
      ) {
        const survivorReconciliation = reconcileExecutions(
          pendingImportOriginalExecutions,
          rawEnriched.importable,
        );
        const { currentAfterReplacements, incomingToMerge } =
          applyReconciliationDecisions(
            pendingImportOriginalExecutions,
            survivorReconciliation,
            pendingScreenshotDecisions,
          );
        enriched = { ...rawEnriched, importable: incomingToMerge };
        setPendingImportMergeBase(currentAfterReplacements);
        screenshotConflictTradeCount = survivorReconciliation.conflicts.reduce(
          (total, conflict) => total + conflict.incoming.length,
          0,
        );
      }
      const preview = previewForImport(
        pendingImport.fileName,
        enriched,
        pendingImport.sourceKind === "screenshot"
          ? {
              captureCount: pendingImport.captureCount ?? 0,
              duplicateTradeCount: screenshotDuplicateTradeCount,
              conflictTradeCount: screenshotConflictTradeCount,
            }
          : undefined,
      );
      const scope = supplementScopeRef.current;
      const scopedPreview = scope && pendingImportOriginalExecutions
        ? previewForScopedSupplement(
            preview,
            pendingImportOriginalExecutions,
            scope,
            pendingImport.sourceKind === "screenshot"
              ? screenshotDuplicateTradeCount
              : enriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
          )
        : preview;
      setPendingEnrichedImport(enriched);
      setPendingImport(scopedPreview);
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      setImportError(
        error instanceof Error
          ? error.message
          : "重新查询证券名称失败，请稍后再试。",
      );
    } finally {
      if (requestId === importRequestSequence.current) {
        setRetryingUnresolved(false);
      }
    }
  }

  async function confirmImport() {
    if (!pendingImport || pendingImport.blocked || retryingUnresolved || savingImport) {
      return;
    }
    if (supplementScopeRef.current) {
      if (supplementSaving.current) return;
      const scope = supplementScopeRef.current;
      supplementSaving.current = true; setSavingSupplement(true);
      setImportError(null);
      try {
        const before = pendingImportOriginalExecutions ?? currentExecutionSnapshot();
        const mergedExecutions = mergeExecutions(before, pendingImport.records);
        const pendingMonthly = pendingImport.monthly;
        const monthlyDocumentId = pendingMonthly?.documentId;
        const monthlyHistory = monthlyDocumentId && pendingMonthly
          ? selectMonthlyEvidenceHistory([
              ...importHistory.filter((entry) => entry.monthly?.documentId === monthlyDocumentId),
              { id: pendingImport.id, importedAt: new Date().toISOString(), monthly: pendingMonthly },
            ])
          : [];
        const evidenceEnrichedExecutions = applyScopedMonthlyEvidence(
          mergedExecutions,
          monthlyHistory,
          scope,
        );
        const changes = supplementChanges(before, evidenceEnrichedExecutions, scope);
        const hasStoredMonthlyHistory = monthlyDocumentId
          ? importHistory.some((entry) => entry.monthly?.documentId === monthlyDocumentId)
          : false;
        if (changes.length === 0 && pendingImport.monthly && !hasStoredMonthlyHistory) {
          throw new Error("本次月结单没有产生可审计的目标证据变更，未标记为已保存。");
        }
        if (changes.length) {
          const batchId = `supplement:${crypto.randomUUID()}`;
          const request = supplementRequestRef.current ?? {
            id: batchId,
            instrumentId: scope.instrumentId,
            accountId: scope.accountId,
            reason: `补充导入：${pendingImport.fileName}`,
            changes: changes.map(change => ({
              ...change,
              after: change.after
                ? {
                    ...change.after,
                    source: {
                      ...change.after.source,
                      batchId: change.after.source.batchId ?? batchId,
                    },
                  }
                : null,
            })),
            importHistory: {
              ...(pendingImport.monthly ? { monthly: pendingImport.monthly } : {}),
              id: batchId,
              fileName: pendingImport.fileName,
              sourceLabel: pendingImport.sourceLabel,
              importedAt: new Date().toISOString(),
              tradeCount: changes.filter(change => change.before === null && change.after !== null).length,
              instrumentCount: 1,
              excludedInstrumentCount: pendingImport.excludedInstrumentCount,
              excludedRecordCount: supplementExcluded,
              duplicateTradeCount: pendingImport.duplicateTradeCount,
              unresolvedInstrumentCount: pendingImport.unresolvedInstrumentCount,
            },
            expectedScope: before.filter(e => e.instrument.id === scope.instrumentId && e.accountId === scope.accountId),
          };
          supplementRequestRef.current = request;
          const result = await tradeRepairClient.revise(request);
          applyCorrectedExecutions(result.executions);
          if (request.importHistory) setImportHistory(history => [request.importHistory!, ...history.filter(entry=>entry.id !== request.importHistory!.id)]);
        }
        setPendingImport(null); setPendingParsedImport(null); setPendingEnrichedImport(null); setPendingImportOriginalExecutions(null); setPendingImportMergeBase(null); setPendingScreenshotDecisions(null); setImportPhase("idle"); clearSupplement();
      } catch (error) { setImportError(error instanceof Error ? error.message : "补充导入未保存，请重试。"); } finally { supplementSaving.current = false; setSavingSupplement(false); }
      return;
    }
    importRequestSequence.current += 1;
    const currentExecutions =
      pendingImportOriginalExecutions ?? currentExecutionSnapshot();
    const mergeBase = pendingImport.monthly
      ? pendingImportMergeBase ??
        currentExecutionSnapshot().filter(
          (e) => !belongsToMonthlyDocument(e, pendingImport.monthly!),
        )
      : pendingImportMergeBase ?? currentExecutions;
    const importBatchId = pendingImport.id;
    const recordsForStorage = pendingImport.records.map((execution) => ({
      ...execution,
      source: {
        ...execution.source,
        batchId: importBatchId,
      },
    }));
    const previousSummaries = new Map(
      buildInstrumentTradeSummaries(currentExecutions).map((item) => [
        item.instrument.id,
        item,
      ]),
    );
    const reconciliation = pendingImport.monthly ? reconcileExecutions(mergeBase, recordsForStorage) : null;
    if (reconciliation?.conflicts.some(c => !monthlyConflictDecisions.has(c.id))) return;
    const resolvedMonthly = reconciliation ? applyReconciliationDecisions(mergeBase, reconciliation, monthlyConflictDecisions) : null;
    const tradingViewMerge = pendingImport.sourceKind === "tradingview"
      ? mergeTradingViewReimports(mergeBase, recordsForStorage)
      : undefined;
    if (tradingViewMerge?.reconciliation.conflicts.length) {
      setImportError("同一 TradingView 来源的已有成交与本次导入财务字段不一致，已阻止导入；请核对原文件。");
      return;
    }
    const tradingViewNoOp = Boolean(
      tradingViewMerge &&
      recordsForStorage.length > 0 &&
      tradingViewMerge.reconciliation.acceptedIncoming.length === 0 &&
      tradingViewMerge.reconciliation.automaticReplacementIds.length === 0 &&
      tradingViewMerge.reconciliation.duplicates.length >= recordsForStorage.length,
    );
    if (tradingViewNoOp) {
      notify("本次 TradingView 文件中的成交均已存在，未新增记录。");
      setPendingImport(null);
      setPendingParsedImport(null);
      setPendingEnrichedImport(null);
      setPendingImportOriginalExecutions(null);
      setPendingImportMergeBase(null);
      setPendingScreenshotDecisions(null);
      setImportPhase("idle");
      return;
    }
    const mergedBeforeEvidence = tradingViewMerge?.merged ?? mergeExecutions(
        resolvedMonthly?.currentAfterReplacements ?? mergeBase,
        resolvedMonthly?.incomingToMerge ?? recordsForStorage,
      );
    const evidenceUpdated = applyMonthlyHistoryEvidence(mergedBeforeEvidence, [
      ...selectMonthlyEvidenceHistory(importHistory.filter(
        entry => entry.monthly?.documentId !== pendingImport.monthly?.documentId,
      )),
      ...(pendingImport.monthly ? [pendingImport.monthly] : []),
    ]);
    // Compare both overlays on the same merged set: only the changed
    // statement may alter existing evidence, including account-wide evidence.
    const priorEvidenceUpdated = applyMonthlyHistoryEvidence(
      mergedBeforeEvidence,
      selectMonthlyEvidenceHistory(importHistory),
    );
    const mergedExecutions = evidenceUpdated.map((execution, index) =>
      pendingImport.monthly && !belongsToMonthlyDocument(execution, pendingImport.monthly) &&
      JSON.stringify(priorEvidenceUpdated[index]) === JSON.stringify(execution)
        ? mergedBeforeEvidence[index]
        : execution,
    );
    const mergedIds = new Set(mergedExecutions.map((execution) => execution.id));
    // Reinsert explicitly retained conflicting rows together, so storage cannot
    // reinterpret the user's keep-both decision as an unresolved conflict.
    const decidedExistingIds = new Set(reconciliation?.conflicts.flatMap(c => c.existing.map(e => e.id)) ?? []);
    const replaceExecutionIds = currentExecutions
      .filter((execution) => !mergedIds.has(execution.id) || decidedExistingIds.has(execution.id) || Boolean(pendingImport.monthly && belongsToMonthlyDocument(execution, pendingImport.monthly)))
      .map((execution) => execution.id);
    const summaries = buildInstrumentTradeSummaries(mergedExecutions);
    const importedAt = new Date().toISOString();
    const historyEntry: ImportHistoryEntry = {
      ...(pendingImport.monthly ? { monthly: pendingImport.monthly } : {}),
      id: pendingImport.id,
      fileName: pendingImport.fileName,
      sourceLabel: pendingImport.sourceLabel,
      importedAt,
      firstTradeAt: pendingImport.firstTradeAt,
      lastTradeAt: pendingImport.lastTradeAt,
      tradeCount: pendingImport.tradeCount,
      instrumentCount: pendingImport.instrumentCount,
      excludedInstrumentCount: pendingImport.excludedInstrumentCount,
      excludedRecordCount: pendingImport.exclusionGroups.reduce(
        (total, group) => total + group.count,
        0,
      ),
      duplicateTradeCount: pendingImport.duplicateTradeCount,
      ...(pendingImport.tradeNature
        ? { tradeNature: pendingImport.tradeNature }
        : {}),
      ...(pendingImport.simulationRunId
        ? { simulationRunId: pendingImport.simulationRunId }
        : {}),
      ...(pendingImport.sourceKind === "screenshot"
        ? {
            sourceKind: "screenshot" as const,
            captureCount: pendingImport.captureCount ?? 0,
            conflictTradeCount: pendingImport.conflictTradeCount ?? 0,
          }
        : pendingImport.sourceKind === "tradingview"
          ? { sourceKind: "tradingview" as const }
        : {}),
      unresolvedInstrumentCount:
        pendingImport.unresolvedInstrumentCount,
    };
    setSavingImport(true);
    setImportError(null);
    try {
      // Save the affected rows only. Revalidating and rewriting the entire
      // library makes an unrelated legacy row block a statement-only update.
      // Send explicitly retained rows too, so keep-both cannot become a deletion.
      const currentById = new Map(currentExecutions.map(execution => [execution.id, execution]));
      const replacementIds = new Set(replaceExecutionIds);
      const changedExecutions = mergedExecutions.filter(execution =>
        replacementIds.has(execution.id) ||
        JSON.stringify(currentById.get(execution.id)) !== JSON.stringify(execution),
      );
      // Existing evidence-only updates are duplicates to reconciliation unless
      // explicitly replaced. Keep this limited to the computed changed rows.
      for (const execution of changedExecutions) {
        if (currentById.has(execution.id) && !replacementIds.has(execution.id)) {
          replaceExecutionIds.push(execution.id);
          replacementIds.add(execution.id);
        }
      }
      const changedInstrumentIds = new Set(changedExecutions.map(execution => execution.instrument.id));
      await storageClient.mergeExecutions({
        executions: changedExecutions,
        instruments: summaries.filter(({ instrument }) => changedInstrumentIds.has(instrument.id)).map(({ instrument }) => instrument),
        importHistory: [historyEntry],
        ...(replaceExecutionIds.length > 0 ? {
          replaceExecutionIds,
          expectedReplacements: replaceExecutionIds.map(id => currentById.get(id)!),
        } : {}),
      });
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code === "execution-identity-conflict") {
        setImportError("成交与已存记录不一致，本次未保存。请取消导入，刷新后核对账户、成交和原始文件。");
      } else if (code === "conflict") {
        setImportError("同一 CSV 已关联另一证券，请核对已有导入记录。当前预览尚未保存。");
      } else {
        setImportError("SQLite 未能保存这次导入，请检查服务状态后重试。");
      }
      return;
    } finally {
      setSavingImport(false);
    }
    commitImportedExecutions(mergedExecutions);
    setImportHistory([
      historyEntry,
      ...importHistory.filter((entry) => entry.id !== historyEntry.id),
    ]);
    const importedIds = pendingImport.instruments.map(
      (item) => item.instrument.id,
    );
    for (const evidence of [...(pendingImport.monthly?.positions ?? []), ...(pendingImport.monthly?.events ?? [])]) {
      if (evidence.market && evidence.symbol) importedIds.push(canonicalInstrumentId(evidence.symbol, evidence.market));
    }
    const automaticSyncIds = summaries
      .filter((summary) => importedIds.includes(summary.instrument.id))
      .filter((summary) => {
        const previous = previousSummaries.get(summary.instrument.id);
        const range = marketRanges(summary).daily;
        const previousRange = previous
          ? marketRanges(previous).daily
          : undefined;
        const newestEpisode = sortedEpisodes(summary)[0];
        const previousNewestEpisode = sortedEpisodes(previous)[0];
        const episodeShape = (episode: TradeEpisode | undefined) =>
          episode
            ? `${episode.startedAt}|${episode.endedAt ?? ""}|${episode.status}`
            : "";
        return (
          requiredRangeExpanded(previousRange, range) ||
          episodeShape(newestEpisode) !== episodeShape(previousNewestEpisode)
        );
      })
      .map((summary) => summary.instrument.id);
    const firstImported = summaries.find((item) =>
      importedIds.includes(item.instrument.id),
    );
    if (firstImported && reviewing) {
      const importedEpisode = sortedEpisodes(buildInstrumentTradeSummaries(pendingImport.records).find(item=>item.instrument.id===firstImported.instrument.id))[0];
      selectImportedSummary(firstImported, importedEpisode?.id);
    }
    void startMarketDataUpdate(automaticSyncIds, {
      executions: mergedExecutions,
      automaticImport: true,
      batch: automaticSyncIds.length > 1,
    });
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    setImportPhase("idle");
    const nextFile = importFileQueue.current.shift();
    if (nextFile) void parseImport(nextFile);
  }


  const screenshotImport = useScreenshotImport({
    currentExecutions: currentExecutionSnapshot,
    onPrepared: prepareScreenshotImport,
    transformRecords: records => {
      const filtered = supplementScopeRef.current ? scopedRecords(records, supplementScopeRef.current) : records;
      screenshotExcludedRef.current = records.length - filtered.length; return filtered;
    },
    dependencies: screenshotImportDependencies,
  });


  function beginSupplement(scope: SupplementScope) {
    supplementScopeRef.current = scope;
    setSupplementScope(scope);
  }

  function startTradingViewImport(file: File) {
    screenshotImport.cancel();
    importRequestSequence.current += 1;
    setPendingImport(null);
    setImportError(null);
    void parseImport(file);
  }

  function startScreenshotImport(files: File[]) {
    importRequestSequence.current += 1;
    setImportError(null);
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    void screenshotImport.start(files).catch(error => {
      setImportError(error instanceof Error ? error.message : "截图识别失败");
    });
  }

  function cancelMonthlyReview() {
    importRequestSequence.current += 1;
    importFileQueue.current = [];
    setMonthlyReview(null);
    setImporting(false);
    setImportPhase("idle");
  }

  function cancelImport() {
    if (savingImport || supplementSaving.current) return;
    clearSupplement();
    importRequestSequence.current += 1;
    importFileQueue.current = [];
    setImportError(null);
    setRetryingUnresolved(false);
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    setImportPhase("idle");
  }

  function cancelScreenshotImport() {
    if (savingImport || supplementSaving.current) return;
    clearSupplement();
    importRequestSequence.current += 1;
    screenshotImport.cancel();
    setImporting(false);
    setImportPhase("idle");
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
  }

  return {
    supplementScope, supplementExcluded, savingSupplement, beginSupplement, clearSupplement,
    pendingImport, pendingTradingViewFile, monthlyReview, monthlyConflictDecisions,
    importHistory, showImportHistory, importing, importPhase, savingImport, retryingUnresolved,
    setImportHistory, setShowImportHistory, setPendingTradingViewFile, setMonthlyConflictDecisions,
    startStatementBatch, parseImport, continueMonthlyReview, retryUnresolved, confirmImport,
    screenshotImport, startScreenshotImport, startTradingViewImport,
    cancelMonthlyReview, cancelImport, cancelScreenshotImport,
  };
}
