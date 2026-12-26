"use client";

import { useEffect, useMemo, useRef, useState, type RefObject, type SyntheticEvent } from "react";

import {
  createTradingViewAccountMigrationClient,
  type TradingViewAccountMigrationClient,
  type TradingViewMigrationCommitRequest,
  type TradingViewMigrationCommitResult,
  type TradingViewMigrationRollbackPreview,
  type TradingViewAccountMigrationAlias,
} from "../../lib/storage/tradingview-account-migration-client";
import { StorageHttpError } from "../../lib/storage/sqlite-http-client";
import type {
  TradingViewMigrationBlocker,
  TradingViewReferenceMigrationPlanRow,
} from "../../lib/storage/tradingview-account-migration-plan";
import type { TradingViewMigrationPreview } from "../../lib/storage/tradingview-account-migration-contracts";
import type { TradingViewMigrationRollbackPreviewBlocker } from "../../lib/storage/tradingview-account-migration-contracts";
import type { TradingViewSnapshotAdapterBlocker } from "../../lib/storage/tradingview-account-migration-snapshot";
import styles from "./tradingview-account-migration-panel.module.css";

type MigrationClient = Pick<
  TradingViewAccountMigrationClient,
  | "preview"
  | "retryPreview"
  | "commit"
  | "retryCommit"
  | "rollbackPreview"
  | "retryRollbackPreview"
  | "getActiveAliases"
>;

export type TradingViewAccountMigrationPanelProps = {
  /** Dependency injection keeps the UI at the accepted migration client seam. */
  client?: MigrationClient;
  /** Tests may provide a stable UUID; production uses crypto.randomUUID. */
  createOperationId?: () => string;
  /** Workspace reloads SQLite data and browser aliases after a committed migration. */
  onCommitted?: () => Promise<void>;
  /** Workspace-owned aliases avoid a duplicate read when settings is opened. Omit for standalone use. */
  activeAliases?: readonly TradingViewAccountMigrationAlias[] | null;
};

type PreviewState = "idle" | "loading" | "ready" | "error";
type CommitState = "idle" | "guard" | "loading" | "error" | "stale" | "committed" | "refreshing" | "refresh-error" | "refreshed";
type RollbackState = "idle" | "loading" | "ready" | "error";

function operationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tradingview-preview-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof StorageHttpError && error.code === "invalid-response") {
    return "预览响应无效，请稍后重试。";
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return "无法读取迁移预览，请稍后重试。";
}

function commitErrorMessage(error: unknown): { message: string; stale: boolean } {
  if (error instanceof StorageHttpError && error.status === 409) {
    if (error.code === "migration-stale") return { message: "预览已过期，请重新读取预览后再提交。", stale: true };
    if (error.code === "migration-idempotency-conflict") return { message: "提交请求与已有操作不一致，请重新读取预览。", stale: true };
    return { message: "当前数据已变化，请重新读取预览后再提交。", stale: true };
  }
  return { message: errorMessage(error), stale: false };
}

function commitRequestFor(preview: TradingViewMigrationPreview): TradingViewMigrationCommitRequest {
  return {
    operationId: preview.operationId,
    idempotencyKey: `${preview.operationId}:commit`,
    planDigest: preview.planDigest,
    baseSnapshotDigest: preview.baseSnapshotDigest,
    provisionalPrincipalAction: preview.provisionalPrincipal.action === "no-op" ? "no-op" : "create-if-absent",
  };
}

function sourceAccounts(preview: TradingViewMigrationPreview) {
  const accounts = new Map<string, { label: string; runs: Set<string>; instruments: Set<string>; executions: number }>();
  for (const row of preview.executionPlan) {
    if (row.beforeAccountId === row.afterAccountId) continue;
    const current = accounts.get(row.beforeAccountId) ?? {
      label: row.beforeAccountLabel,
      runs: new Set<string>(),
      instruments: new Set<string>(),
      executions: 0,
    };
    current.runs.add(row.sourceRunId);
    current.instruments.add(row.instrumentId);
    current.executions += 1;
    accounts.set(row.beforeAccountId, current);
  }
  return [...accounts.entries()].sort(([left], [right]) => left.localeCompare(right));
}

function migrationDirection(scope: ReturnType<typeof migrationScope>, preview: TradingViewMigrationPreview) {
  if (scope.changedExecutions === 0) {
    return `实际改户 0 条；没有来源账户需要转到 ${preview.canonicalAccountLabel}。`;
  }
  const sourceIds = scope.sourceAccounts.map(([accountId]) => accountId);
  const visibleSources = sourceIds.slice(0, 2).join("、");
  const sourceSummary = sourceIds.length > 2 ? `${visibleSources} 等 ${sourceIds.length} 个来源标识` : visibleSources;
  return `来源标识 ${sourceSummary} → 目标账户 ${preview.canonicalAccountLabel}；实际改户 ${scope.changedExecutions} 条。`;
}

function referenceRows(preview: TradingViewMigrationPreview): TradingViewReferenceMigrationPlanRow[] {
  return [...preview.referencePlan, ...preview.browserStatePlan];
}

function migrationScope(preview: TradingViewMigrationPreview) {
  const existingExecutions = preview.executionPlan.filter(
    (row) => row.beforeAccountId === preview.canonicalAccountId && row.afterAccountId === preview.canonicalAccountId,
  ).length;
  const changedExecutions = preview.executionPlan.filter((row) => row.beforeAccountId !== row.afterAccountId).length;
  const references = referenceRows(preview);
  return {
    existingExecutions,
    changedExecutions,
    sourceAccounts: sourceAccounts(preview),
    mappedReferences: references.filter((row) => row.status === "mapped").length,
    preservedReferences: references.filter((row) => row.status === "preserved").length,
    blockedReferences: references.filter((row) => row.status === "blocked").length,
  };
}

function plannedAliasCount(preview: TradingViewMigrationPreview, episodeMap = preview.episodeMap) {
  const accountAliases = new Set(
    preview.executionPlan
      .map((row) => row.beforeAccountId)
      .filter((accountId) => accountId !== preview.canonicalAccountId),
  ).size;
  return accountAliases + episodeMap.length;
}

type MigrationHistory = {
  operationId: string;
  aliases: TradingViewAccountMigrationAlias[];
};

function migrationHistories(value: readonly TradingViewAccountMigrationAlias[] | null) {
  const groups = new Map<string, MigrationHistory>();
  for (const alias of value ?? []) {
    if (!alias?.operationId?.trim() || !alias.kind || !alias.oldId?.trim() || !alias.newId?.trim()) continue;
    const current: MigrationHistory = groups.get(alias.operationId) ?? { operationId: alias.operationId, aliases: [] };
    current.aliases.push(alias);
    groups.set(alias.operationId, current);
  }
  return [...groups.values()];
}

function historyObjectLines(history: MigrationHistory): string[] {
  const accounts = history.aliases.filter((alias) => alias.kind === "account");
  const episodes = history.aliases.filter((alias) => alias.kind === "episode");
  const scopes = history.aliases.filter((alias) => alias.kind === "scope");
  const lines = accounts.slice(0, 2).map((alias) => `账户：${alias.oldId} → ${alias.newId}`);
  if (accounts.length > 2) lines.push(`账户映射：${accounts.length} 个`);
  if (episodes.length > 0) lines.push(`回合映射：${episodes.length} 个（展开查看原文）`);
  if (scopes.length > 0) lines.push(`范围映射：${scopes.length} 个（展开查看原文）`);
  return lines.length > 0 ? lines : ["对象字段未提供"];
}

function MigrationHistoryCard({
  history,
  result,
  index,
  busy,
  onRollbackPreview,
}: {
  history: MigrationHistory;
  result: string | null;
  index: number;
  busy: boolean;
  onRollbackPreview: (operationId: string) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);

  function keepHistoryContextVisible(event: SyntheticEvent<HTMLDetailsElement>) {
    const card = cardRef.current;
    const details = event.currentTarget;
    if (!card || !details.open) return;
    // The desktop history layout is the only approved scope for this assistive
    // scroll; keep narrow-screen expansion behavior unchanged.
    if (typeof window !== "undefined" && window.innerWidth < 760) return;

    const revealFirstRow = () => {
      const firstRow = details.querySelector<HTMLElement>("li");
      if (!firstRow) return;
      const workspace = card.closest<HTMLElement>(".workspace");
      const workspaceBounds = workspace?.getBoundingClientRect();
      const visibleBottom = Math.min(
        typeof window !== "undefined" ? window.innerHeight : Number.POSITIVE_INFINITY,
        workspaceBounds?.bottom ?? Number.POSITIVE_INFINITY,
      );
      const bottom = firstRow.getBoundingClientRect().bottom;
      const delta = bottom - (visibleBottom - 16);
      if (delta <= 0) return;

      // Scroll only the measured overflow. This keeps an already visible card
      // heading and summary in place while exposing the first object row.
      if (workspace && typeof workspace.scrollBy === "function") {
        workspace.scrollBy({ top: delta, behavior: "auto" });
      } else if (workspace) {
        workspace.scrollTop += delta;
      } else if (typeof window !== "undefined" && typeof window.scrollBy === "function") {
        window.scrollBy({ top: delta, behavior: "auto" });
      } else if (typeof firstRow.scrollIntoView === "function") {
        firstRow.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
      }
    };

    if (typeof requestAnimationFrame === "function") requestAnimationFrame(revealFirstRow);
    else revealFirstRow();
  }

  return (
    <article ref={cardRef} className={styles.historyCard} aria-label={`迁移历史 ${index + 1}`}>
      <div className={styles.historyHeader}>
        <div>
          <strong>迁移历史 {index + 1}</strong>
          <span role="status" aria-live="polite">{result ? `迁移历史 ${index + 1}：${result}` : "已提交"}</span>
        </div>
        <code>{history.operationId}</code>
      </div>
      <dl className={styles.historyMeta}>
        <div><dt>时间</dt><dd>未提供</dd></div>
        <div><dt>对象</dt><dd className={styles.historyObjects}>{historyObjectLines(history).map((line) => <span key={line}>{line}</span>)}</dd></div>
        <div><dt>别名</dt><dd>{history.aliases.length} 条</dd></div>
      </dl>
      <details className={styles.historyDetails} onToggle={keepHistoryContextVisible}>
        <summary tabIndex={0}>查看原文对象 ID</summary>
        <ul>
          {history.aliases.map((alias, aliasIndex) => (
            <li key={`${alias.kind}:${alias.oldId}:${aliasIndex}`}>
              <span>{alias.kind}</span>
              <code>{alias.oldId}</code>
              <span aria-hidden="true">→</span>
              <code>{alias.newId}</code>
            </li>
          ))}
        </ul>
      </details>
      <button
        type="button"
        className={styles.secondaryButton}
        onClick={() => onRollbackPreview(history.operationId)}
        disabled={busy}
      >
        迁移历史 {index + 1}：恢复只读回退预检
      </button>
    </article>
  );
}

function referenceIdentity(fields: Readonly<Record<string, unknown>>): string {
  const account = fields.accountId ?? fields.account_id;
  const episode = fields.episodeId ?? fields.episode_id;
  const scope = fields.scopeId ?? fields.scope_id;
  const parts = [
    typeof account === "string" ? `账户：${account}` : null,
    typeof episode === "string" ? `回合：${episode}` : null,
    typeof scope === "string" ? `范围：${scope}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : "未发现账户/回合范围字段";
}

type BlockerLike = (TradingViewMigrationBlocker | TradingViewSnapshotAdapterBlocker | TradingViewMigrationRollbackPreviewBlocker) & {
  executionId?: string;
  oldEpisodeId?: string;
  newEpisodeId?: string;
  fieldPath?: string;
  owner?: string;
};

type BlockerPresentation = {
  title: string;
  reason: string;
  risk: string;
  nextStep: string;
};

function blockerPresentation(blocker: BlockerLike): BlockerPresentation {
  const generic: BlockerPresentation = {
    title: "迁移前检查未通过",
    reason: "系统无法确认这项数据可以安全处理。",
    risk: "为避免覆盖或误改数据，提交会保持关闭。",
    nextStep: "处理提示对象后重新读取预检。",
  };
  if (blocker.code === "migration-rollback-stale" && blocker.table) {
    const source = blocker.table === "reviews" ? "复盘记录"
      : blocker.table === "recall_documents" ? "回合复盘文档" : null;
    if (source) {
      // The guard shares a code across several causes. Only label a new reference on an exact match.
      const added = blocker.message === `A new ${blocker.table} reference points at an identity created by the migration.`;
      return {
        title: added ? `${source}新增了引用` : `${source}已变化`,
        reason: added ? "新记录使用了这次归并生成的账户或回合。" : "当前记录与归并时的内容不一致。",
        risk: added ? "回退后，新记录可能找不到原来的账户或回合。" : "现在回退可能覆盖新的修改，因此不会执行。",
        nextStep: "保留现有记录，按对象标识核对对应回合。需要处理时，提供操作 ID 和技术详情。",
      };
    }
  }
  const presentations: Partial<Record<string, BlockerPresentation>> = {
    "duplicate-execution-id": { title: "发现重复成交", reason: "同一成交出现了不止一次。", risk: "继续处理可能重复计算成交。", nextStep: "先保留唯一成交记录，再重新读取预检。" },
    "invalid-decimal": { title: "成交金额无法核对", reason: "数量、价格或费用不是可计算的数字。", risk: "数量和费用守恒无法确认。", nextStep: "修正这条成交的数字字段，再重新读取预检。" },
    "live-execution": { title: "存在仍在进行的成交", reason: "这条成交尚未成为稳定的历史记录。", risk: "迁移可能与正在进行的更新冲突。", nextStep: "等待成交结束或先完成来源处理，再重新读取预检。" },
    "unknown-nature": { title: "成交类型无法识别", reason: "系统无法确认这条成交属于哪种业务类型。", risk: "无法判断它是否属于本次迁移范围。", nextStep: "补齐成交类型后重新读取预检。" },
    "nature-conflict": { title: "成交类型互相冲突", reason: "同一成交携带了不一致的类型信息。", risk: "可能把不应归并的记录放入同一账户。", nextStep: "确认唯一业务类型后重新读取预检。" },
    "platform-mismatch": { title: "来源平台不一致", reason: "这条成交不是来自本次要处理的 TradingView 来源。", risk: "可能误改其他来源的数据。", nextStep: "移除非目标来源或确认迁移范围后重试。" },
    "missing-account-id": { title: "缺少账户信息", reason: "这条成交没有可确认的来源账户。", risk: "无法安全确定它应从哪里迁移。", nextStep: "补齐来源账户后重新读取预检。" },
    "missing-source-run": { title: "缺少来源报告/批次", reason: "这条成交没有可追溯的来源报告或批次。", risk: "迁移后可能无法追溯原始来源。", nextStep: "补齐来源报告/批次后重新读取预检。" },
    "source-run-conflict": { title: "来源报告/批次不一致", reason: "同一成交的来源信息互相矛盾。", risk: "可能把记录归入错误的来源批次。", nextStep: "核对来源信息后重新读取预检。" },
    "canonical-account-conflict": { title: "目标账户已有冲突", reason: "目标账户中的现有数据与本次归并不兼容。", risk: "继续处理可能覆盖目标账户已有内容。", nextStep: "先解决目标账户冲突，再重新读取预检。" },
    "ambiguous-episode": { title: "回合无法唯一对应", reason: "旧回合找不到唯一且安全的新回合。", risk: "复盘和成交可能被连接到错误的回合。", nextStep: "核对回合与成交的对应关系后重新读取预检。" },
    "unknown-reference": { title: "关联记录无法确认", reason: "某条复盘或来源引用指向了未知对象。", risk: "迁移后可能留下断开的引用。", nextStep: "确认关联对象仍然存在后重新读取预检。" },
    "principal-conflict": { title: "暂定本金存在冲突", reason: "找到了多个或不一致的暂定本金记录。", risk: "迁移可能改变现金基准的含义。", nextStep: "保留唯一、明确的本金记录后重新读取预检。" },
    "domain-run-grouping": { title: "来源报告无法分组", reason: "系统无法把成交稳定地归入来源报告/批次。", risk: "迁移后的来源追溯可能不完整。", nextStep: "核对来源报告/批次字段后重试预检。" },
    "invalid-execution-row": { title: "成交记录不完整", reason: "读取到的成交缺少迁移所需的信息。", risk: "数量、来源或账户边界无法确认。", nextStep: "补齐成交记录后重新读取预检。" },
    "invalid-json": { title: "关联记录格式无法读取", reason: "某条关联记录的内容格式不正确。", risk: "复盘或设置引用可能无法安全保留。", nextStep: "修正关联记录格式后重新读取预检。" },
    "table-read-error": { title: "关联数据暂时无法读取", reason: "系统读取某个关联数据表时遇到问题。", risk: "当前结果不完整，不能据此提交。", nextStep: "确认数据可读后重试预检。" },
    "migration-rollback-stale": { title: "发现迁移后的数据已变化", reason: "迁移完成后，受影响对象或其关联记录又被修改了。", risk: "现在回退可能覆盖新的修改，因此不会执行。", nextStep: "先核对变化对象；确认范围后再单独决定是否回退。" },
    "migration-rollback-conflict": { title: "这次操作不能回退", reason: "这条操作记录不是可回退的已提交迁移。", risk: "强行回退可能破坏操作历史。", nextStep: "返回操作记录，确认正确的已提交迁移后再预检。" },
    "migration-operation-not-found": { title: "找不到这次迁移", reason: "系统没有找到对应的已提交操作记录。", risk: "无法确认回退对象，当前不会执行任何操作。", nextStep: "刷新已提交操作列表后重新进行只读预检。" },
    "migration-unsupported-reference": { title: "存在无法安全处理的关联", reason: "发现了当前回退流程不支持的关联记录。", risk: "回退可能留下断开的引用。", nextStep: "核对关联记录并单独确认回退范围。" },
    "migration-primary-key-conflict": { title: "回退目标已被占用", reason: "回退需要恢复的对象标识已经被其他记录占用。", risk: "回退可能覆盖另一条记录。", nextStep: "核对冲突对象后再单独决定是否回退。" },
  };
  return presentations[blocker.code] ?? generic;
}

function blockerObject(blocker: BlockerLike, full = false): string | null {
  const compactIdentifier = (value: string) => !full && value.length > 88
    ? `${value.slice(0, 42)}…${value.slice(-32)}`
    : value;
  const objects = [
    blocker.table && blocker.primaryKey ? `${blocker.table} / ${compactIdentifier(blocker.primaryKey)}` : null,
    blocker.executionId ? `成交 ${compactIdentifier(blocker.executionId)}` : null,
    blocker.oldEpisodeId ? `旧回合 ${compactIdentifier(blocker.oldEpisodeId)}` : null,
    blocker.newEpisodeId ? `目标回合 ${compactIdentifier(blocker.newEpisodeId)}` : null,
    blocker.fieldPath ? `字段 ${compactIdentifier(blocker.fieldPath)}` : null,
    blocker.owner ? `持有者 ${compactIdentifier(blocker.owner)}` : null,
  ].filter((value): value is string => Boolean(value));
  return objects.length > 0 ? objects.join(" · ") : null;
}

function BlockerNotice({ blocker }: { blocker: BlockerLike }) {
  const presentation = blockerPresentation(blocker);
  const object = blockerObject(blocker);
  const technicalObject = blockerObject(blocker, true);
  return (
    <li className={styles.blockerItem}>
      <strong>{presentation.title}</strong>
      {object && <span className={styles.blockerObject}>对象：{object}</span>}
      <span>{presentation.reason}</span>
      <span className={styles.blockerRisk}>风险：{presentation.risk}</span>
      <span className={styles.blockerNext}>下一步：{presentation.nextStep}</span>
      <details className={styles.technicalDetails}>
        <summary>查看技术详情</summary>
        <span>{blocker.code}：{blocker.message}</span>
        {technicalObject && <code>{technicalObject}</code>}
      </details>
    </li>
  );
}

function SummaryValue({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.summaryValue}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function AccountMapping({ preview }: { preview: TradingViewMigrationPreview }) {
  const accounts = sourceAccounts(preview);
  const { existingExecutions, changedExecutions } = migrationScope(preview);
  return (
    <details className={styles.mappingDetails}>
      <summary>来源账户 → 目标账户</summary>
      <div className={styles.mappingBody}>
        <div className={styles.targetAccount}>
          <span>目标账户</span>
          <strong>{preview.canonicalAccountLabel}</strong>
          <code>{preview.canonicalAccountId}</code>
        </div>
        <ul className={styles.mappingList}>
          {accounts.length === 0 ? (
            <li>没有外部来源账户；目标账户已有 {existingExecutions} 条成交，本次实际改户 {changedExecutions} 条。</li>
          ) : accounts.map(([accountId, account]) => (
            <li key={accountId}>
              <strong>{account.label}</strong>
              <code>{accountId}</code>
              <span>{account.executions} 条成交 · {account.runs.size} 个来源报告/批次 · {account.instruments.size} 个标的</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function EpisodeMapping({ preview }: { preview: TradingViewMigrationPreview }) {
  return (
    <details className={styles.mappingDetails}>
      <summary>旧回合 → 新回合</summary>
      <div className={styles.mappingBody}>
        {preview.episodeMap.length === 0 ? (
          <p className={styles.empty}>预览没有回合映射。</p>
        ) : (
          <ul className={styles.mappingList}>
            {preview.episodeMap.map((row) => (
              <li key={`${row.oldEpisodeId}:${row.newEpisodeId}`}>
                <div className={styles.mappingPair}>
                  <code>{row.oldEpisodeId}</code>
                  <span aria-hidden="true">→</span>
                  <code>{row.newEpisodeId}</code>
                </div>
                <span>{row.instrumentId} · {row.direction === "long" ? "多头" : "空头"} · {row.executionIds.length} 条成交</span>
                {row.sourceRunId && <small>来源报告/批次：{row.sourceRunId}</small>}
                <small>映射摘要：{row.beforeDigest} → {row.afterDigest}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function ReferenceMapping({ preview }: { preview: TradingViewMigrationPreview }) {
  const rows = referenceRows(preview);
  return (
    <details className={styles.mappingDetails}>
      <summary>复盘与来源引用</summary>
      <div className={styles.mappingBody}>
        {rows.length === 0 ? (
          <p className={styles.empty}>没有发现需要重写的复盘或浏览器引用。</p>
        ) : (
          <ul className={styles.mappingList}>
            {rows.map((row, index) => (
              <li key={`${row.table}:${row.primaryKey}:${index}`}>
                <div className={styles.mappingPair}>
                  <strong>{row.table}</strong>
                  <code>{row.primaryKey}</code>
                  <span className={row.status === "blocked" ? styles.blockedText : styles.mappedText}>
                    {row.status === "mapped" ? "映射" : row.status === "preserved" ? "保留" : "阻塞"}
                  </span>
                </div>
                <span>迁移前：{referenceIdentity(row.before)}</span>
                <span>迁移后：{referenceIdentity(row.after)}</span>
                <small>来源摘要保留；摘要：{row.beforeDigest} → {row.afterDigest}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function PreviewResult({ preview }: { preview: TradingViewMigrationPreview }) {
  const blockers = [...preview.blockers, ...preview.adapterBlockers];
  const invalidDecimalBlockers = blockers.filter((blocker) => blocker.code === "invalid-decimal");
  const financialTotalsUnavailable = invalidDecimalBlockers.length > 0;
  const invalidDecimalReason = invalidDecimalBlockers.map((blocker) => blocker.message).join("；");
  const { counts, conservation, provisionalPrincipal } = preview;
  const scope = migrationScope(preview);
  return (
    <div className={styles.result}>
      <div className={styles.resultNotice} role="status" aria-live="polite">
        <strong>{preview.status === "blocked" ? "存在阻塞项，当前只能查看预览" : "已生成只读迁移预览"}</strong>
        <span>预览和回退预检只读；确认提交前不会写入</span>
      </div>
      <p className={styles.directionSummary} aria-label="迁移方向摘要">{migrationDirection(scope, preview)}</p>

      {blockers.length > 0 && (
        <div className={styles.blockers} role="alert" aria-label="迁移预览阻塞项">
          <strong>需要先处理以下问题</strong>
          <span>当前只能查看预检；预检不会修改账户、成交或关联数据。</span>
          <ul className={styles.blockerList}>
            {blockers.map((blocker, index) => <BlockerNotice key={`${blocker.code}:${index}`} blocker={blocker} />)}
          </ul>
        </div>
      )}

      <dl className={styles.summaryGrid} aria-label="迁移预览摘要">
        <SummaryValue label="成交" value={`${counts.executions} 条成交`} />
        <SummaryValue label="来源账户" value={`${counts.oldAccounts} 个来源账户`} />
        <SummaryValue label="目标已有" value={`${scope.existingExecutions} 条成交`} />
        <SummaryValue label="实际改户" value={`${scope.changedExecutions} 条成交`} />
        <SummaryValue label="来源报告/批次" value={`${counts.sourceRuns} 个来源报告/批次`} />
        <SummaryValue label="标的" value={`${counts.instruments} 个标的`} />
        <SummaryValue label="回合映射" value={`${preview.episodeMap.length} 个回合映射`} />
        <SummaryValue label="复盘引用" value={`${counts.reviews} 条复盘引用`} />
        <SummaryValue label="数量" value={financialTotalsUnavailable ? "不可核对" : `${counts.quantity}（守恒）`} />
        <SummaryValue label="费用" value={financialTotalsUnavailable ? "不可核对" : `${counts.fee}（守恒）`} />
      </dl>

      <section className={styles.operationScope} aria-label="本次实际操作范围">
        <h3>本次实际操作范围</h3>
        <p>
          本次核对 {counts.executions} 条成交：目标已有 {scope.existingExecutions} 条，实际改户 {scope.changedExecutions} 条。
          {scope.changedExecutions > 0
            ? `仅将实际改户的成交从 ${scope.sourceAccounts.length} 个来源账户转到 ${preview.canonicalAccountLabel}。`
            : "没有成交需要转入目标账户；目标账户中的成交不会重复转入。"}
        </p>
        <p>
          成交数量 {financialTotalsUnavailable ? "不可核对" : counts.quantity}、费用 {financialTotalsUnavailable ? "不可核对" : counts.fee} 是全部核对对象的守恒总额，不等于本次拟转入金额。
        </p>
        <ul>
          <li>
            复盘与浏览器引用：{scope.mappedReferences} 条需映射、{scope.preservedReferences} 条保留、{scope.blockedReferences} 条阻塞；设置引用 {counts.settingsRows} 条，检索引用 {counts.recallRows} 条。
          </li>
          <li>
            暂定本金动作：{provisionalPrincipal.action === "no-op" ? "保持已有记录" : "不存在时创建一份"}；提交仍可能写入操作记录、别名和依赖，零改户不代表零写入。
          </li>
        </ul>
      </section>

      <section className={styles.accountSummary} aria-label="账户迁移方向">
        <div>
          <span>来源账户</span>
          <strong>{counts.oldAccounts} 个 TradingView 来源账户</strong>
        </div>
        <span className={styles.arrow} aria-hidden="true">→</span>
        <div>
          <span>目标账户</span>
          <strong>{preview.canonicalAccountLabel}</strong>
          <code>{preview.canonicalAccountId}</code>
        </div>
      </section>

      <section className={styles.conservation} aria-label="守恒核对">
        <h3>守恒核对</h3>
        {financialTotalsUnavailable ? (
          <>
            <p className={styles.unavailable}>数量暂不可核对：检测到无效数字，未将占位 0 视为守恒。</p>
            <p className={styles.unavailable}>费用暂不可核对：检测到无效数字，未将占位 0 视为守恒。</p>
            <p className={styles.unavailableReason}>原因：{invalidDecimalReason}</p>
          </>
        ) : (
          <>
            <p>数量守恒：{conservation.quantityBefore} → {conservation.quantityAfter}</p>
            <p>费用守恒：{conservation.feeBefore} → {conservation.feeAfter}</p>
          </>
        )}
        <p>{conservation.executionIdsPreserved ? "成交 ID 已保留" : "成交 ID 守恒未通过"} · {conservation.sourceRunsPreserved ? "来源报告/批次已保留" : "来源报告/批次守恒未通过"}</p>
      </section>

      <section className={styles.principal} aria-label="暂定本金与现金基准">
        <div>
          <span>暂定本金</span>
          <strong>{provisionalPrincipal.currency} {provisionalPrincipal.amount}</strong>
          <small>{provisionalPrincipal.status === "provisional" ? "暂定，来源：用户默认" : "已确认"}</small>
        </div>
        <div>
          <span>日期</span>
          <strong>{provisionalPrincipal.asOf ?? "日期未提供"}</strong>
        </div>
        <div className={styles.cashMissing}>
          <span>现金基准</span>
          <strong>现金基准缺失，尚未完成对账</strong>
          <small>不会从暂定本金推算现金余额或账户净值。</small>
        </div>
      </section>

      <div className={styles.mappingStack}>
        <AccountMapping preview={preview} />
        <EpisodeMapping preview={preview} />
        <ReferenceMapping preview={preview} />
      </div>

    </div>
  );
}

function CommitGuard({
  preview,
  request,
  busy,
  onConfirm,
  onCancel,
  headingRef,
}: {
  preview: TradingViewMigrationPreview;
  request: TradingViewMigrationCommitRequest;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const scope = migrationScope(preview);
  return (
    <section className={styles.commitGuard} aria-label="提交守卫">
      <h3 ref={headingRef} tabIndex={-1}>确认本次账户与成交归并</h3>
      <p>{migrationDirection(scope, preview)}</p>
      <p>
        本次核对 {preview.counts.executions} 条成交：目标已有 {scope.existingExecutions} 条，实际改户 {scope.changedExecutions} 条。
        {scope.changedExecutions > 0
          ? `将实际改户的成交归并到 ${preview.canonicalAccountLabel}。`
          : "没有成交需要改账户归并；目标账户中的成交不会重复转入。"}
        网络重试会复用同一提交请求。
      </p>
      <p>
        确认提交会写入归并记录；只有实际改户的成交会转到目标账户，改户为 0 时也会留下记录。
      </p>
      <p>
        成交数量 {preview.counts.quantity}、费用 {preview.counts.fee} 是全部核对对象的总额，不等于要转入的金额。相关记录见下方摘要。
      </p>
      <details className={styles.digestDetails}>
        <summary>查看提交请求摘要</summary>
        <dl className={styles.digestList}>
          <div><dt>操作 ID</dt><dd><code>{request.operationId}</code></dd></div>
          <div><dt>幂等键</dt><dd><code>{request.idempotencyKey}</code></dd></div>
          <div><dt>计划摘要</dt><dd><code>{request.planDigest}</code></dd></div>
          <div><dt>前态摘要</dt><dd><code>{request.baseSnapshotDigest}</code></dd></div>
          <div><dt>暂定本金动作</dt><dd>{preview.provisionalPrincipal.action === "no-op" ? "保持已有记录" : "不存在时创建一份"}</dd></div>
        </dl>
      </details>
      <div className={styles.guardActions}>
        <button type="button" className={styles.commitButton} onClick={onConfirm} disabled={busy}>
          {busy ? "正在提交归并…" : "确认提交归并"}
        </button>
        <button type="button" className={styles.secondaryButton} onClick={onCancel} disabled={busy}>返回预览</button>
      </div>
    </section>
  );
}

function CommitReceipt({
  preview,
  result,
  state,
  error,
  receiptRef,
  onRefresh,
  onRollbackPreview,
  onNewPreview,
}: {
  preview: TradingViewMigrationPreview;
  result: TradingViewMigrationCommitResult;
  state: CommitState;
  error: string | null;
  receiptRef: RefObject<HTMLDivElement | null>;
  onRefresh: () => void;
  onRollbackPreview: () => void;
  onNewPreview: () => void;
}) {
  const refreshFailed = state === "refresh-error";
  const refreshPending = state === "refreshing";
  const scope = migrationScope(preview);
  const aliasCount = plannedAliasCount(preview, result.episodeMap);
  return (
    <section className={styles.commitReceipt} aria-label="迁移提交回执">
      <div ref={receiptRef} tabIndex={-1} className={refreshFailed ? styles.refreshFailure : styles.receiptNotice} role={refreshFailed ? "alert" : "status"} aria-live="polite">
        <strong>{refreshFailed ? "归并已提交，页面数据尚未刷新" : state === "refreshed" ? "归并已提交，页面数据已重新读取" : "归并已提交"}</strong>
        {refreshFailed && error && <span>{error}</span>}
        {state === "committed" && <span>请让工作区重读 canonical account 与活动 aliases。</span>}
        {state === "refreshing" && <span>正在重读页面数据…</span>}
      </div>
      <p className={styles.receiptScope}>
        本次核对成交 {result.executionCount} 条，实际改户 {scope.changedExecutions} 条。
        业务数据行、操作记录、别名和依赖快照分别说明，零改户不代表零写入。
      </p>
      <dl className={styles.receiptGrid}>
        <div><dt>业务数据行变更</dt><dd><span>{result.affectedRows} 行</span><small>仅含回执快照中的成交、引用和暂定本金</small></dd></div>
        <div><dt>核对成交</dt><dd><span>核对范围：{result.executionCount} 条</span><small>实际改户：{scope.changedExecutions} 条</small></dd></div>
        <div><dt>核对数量总额</dt><dd><span>核对数量：{result.quantity}</span><small>全部核对对象总额</small></dd></div>
        <div><dt>核对费用总额</dt><dd><span>核对费用：{result.fee}</span><small>全部核对对象总额</small></dd></div>
        <div><dt>复盘映射</dt><dd>{result.episodeMap.length} 个回合映射</dd></div>
        <div><dt>操作记录</dt><dd><span>已记录</span><small>操作 ID 已生成</small></dd></div>
        <div><dt>别名与依赖</dt><dd><span>已纳入提交</span><small>计划 {aliasCount} 条别名；依赖快照已写入（可为空）</small></dd></div>
        <div><dt>幂等</dt><dd>{result.idempotent ? "本次请求为幂等重试" : "首次提交"}</dd></div>
      </dl>
      <p className={styles.operationId}>已提交操作 ID：<code>{result.operationId}</code></p>
      <div className={styles.receiptActions}>
        {refreshFailed && <button type="button" className={styles.secondaryButton} onClick={onRefresh}>重读页面数据</button>}
        <button type="button" className={styles.secondaryButton} onClick={onRollbackPreview}>预检只读回退</button>
        <button type="button" className={styles.secondaryButton} onClick={onNewPreview} disabled={refreshPending || refreshFailed}>开始新的预览</button>
      </div>
    </section>
  );
}

function RollbackPreviewResult({
  preview,
  error,
  onRetry,
}: {
  preview: TradingViewMigrationRollbackPreview | null;
  error: string | null;
  onRetry: (() => void) | null;
}) {
  if (!preview) {
    return error ? (
      <div className={styles.error} role="alert">
        <span>{error}</span>
        {onRetry && <button type="button" className={styles.secondaryButton} onClick={onRetry}>重试回退预检</button>}
      </div>
    ) : null;
  }
  const blocked = preview.status === "blocked" || preview.blockers.length > 0;
  return (
    <section className={styles.rollbackPreview} aria-label="只读回退预检">
      <div className={blocked ? styles.refreshFailure : styles.receiptNotice} role={blocked ? "alert" : "status"} aria-live="polite">
        <strong>{blocked ? "只读回退预检被阻塞" : "只读回退预检可用"}</strong>
        <span>预检只核对归并后的数据和关联关系，不会执行回退。</span>
        <code>操作 {preview.operationId}</code>
      </div>
      <dl className={styles.rollbackScope}>
        <div><dt>{blocked ? "涉及业务数据行" : "可回退业务数据行"}</dt><dd>{preview.affectedRows} 行</dd></div>
        <div><dt>活动别名（账户和回合映射）</dt><dd>{preview.aliases.length} 条</dd></div>
        <div><dt>不计入业务数据行</dt><dd>操作记录、别名和依赖快照另行核对</dd></div>
      </dl>
      {preview.blockers.length > 0 && (
        <ul className={styles.blockerList}>
          {preview.blockers.map((blocker, index) => <BlockerNotice key={`${blocker.code}:${index}`} blocker={blocker} />)}
        </ul>
      )}
      <details className={styles.technicalDetails}>
        <summary>查看操作 ID 与校验值</summary>
        <code>操作 ID：{preview.operationId}</code>
        <code>归并后的数据摘要：{preview.expectedAfterSnapshotDigest}</code>
      </details>
    </section>
  );
}

export function TradingViewAccountMigrationPanel(props: TradingViewAccountMigrationPanelProps) {
  return useMigrationPanel(props, true);
}

// Keep pending preview and commit receipts alive independently of the settings DOM.
export function useMigrationPanel({
  client,
  createOperationId = operationId,
  onCommitted,
  activeAliases,
}: TradingViewAccountMigrationPanelProps, active: boolean, enabled = true) {
  const [migrationClient] = useState<MigrationClient>(() => client ?? createTradingViewAccountMigrationClient());
  const [state, setState] = useState<PreviewState>("idle");
  const [preview, setPreview] = useState<TradingViewMigrationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [commitState, setCommitState] = useState<CommitState>("idle");
  const [commitError, setCommitError] = useState<string | null>(null);
  const [commitResult, setCommitResult] = useState<TradingViewMigrationCommitResult | null>(null);
  const [rollbackState, setRollbackState] = useState<RollbackState>("idle");
  const [rollbackPreview, setRollbackPreview] = useState<TradingViewMigrationRollbackPreview | null>(null);
  const [rollbackError, setRollbackError] = useState<string | null>(null);
  const [standaloneAliases, setStandaloneAliases] = useState<TradingViewAccountMigrationAlias[]>([]);
  const [standaloneAliasState, setStandaloneAliasState] = useState<"loading" | "ready" | "unavailable">("loading");
  const recoveredAliases = activeAliases === undefined ? standaloneAliases : activeAliases;
  const migrationHistory = migrationHistories(recoveredAliases);
  const migrationHistoryReady = activeAliases !== undefined || standaloneAliasState !== "loading";
  const [commitRequest, setCommitRequest] = useState<TradingViewMigrationCommitRequest | null>(null);
  const [rollbackOperation, setRollbackOperation] = useState<string | null>(null);
  const operationRef = useRef<string | null>(null);
  const commitFlightRef = useRef(false);
  const requestVersionRef = useRef(0);
  const mountedRef = useRef(true);
  const guardHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const previewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const guardTriggerRef = useRef<HTMLButtonElement | null>(null);
  const guardEntryRef = useRef<HTMLButtonElement | null>(null);
  const guardScrollTopRef = useRef<number | null>(null);
  const restoreGuardFocusRef = useRef(false);
  const receiptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = enabled;
    return () => {
      mountedRef.current = false;
      requestVersionRef.current += 1;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    if (activeAliases !== undefined) return;
    const aliasesRead = migrationClient?.getActiveAliases?.();
    void Promise.resolve(aliasesRead).then((result) => {
      if (!current || !mountedRef.current) return;
      if (!result || !Array.isArray(result.aliases)) {
        setStandaloneAliasState("unavailable");
        return;
      }
      setStandaloneAliases(result.aliases);
      setStandaloneAliasState("ready");
    }).catch(() => {
      // Alias recovery is an optional resume affordance.  The current preview
      // path remains usable if the read is unavailable.
      if (current && mountedRef.current) setStandaloneAliasState("unavailable");
    });
    return () => {
      current = false;
    };
  }, [activeAliases, enabled, migrationClient]);

  useEffect(() => {
    if (commitState !== "guard") return;
    guardHeadingRef.current?.focus();
  }, [commitState]);

  useEffect(() => {
    if (!commitResult || typeof document === "undefined") return;

    // The confirm button is removed when the receipt mounts. Only take the
    // keyboard user's focus when the browser naturally fell back to BODY;
    // preserve any deliberate focus move to a still-mounted control.
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    receiptRef.current?.focus({ preventScroll: true });
  }, [commitResult]);

  useEffect(() => {
    if (commitState !== "idle" || !restoreGuardFocusRef.current) return;
    restoreGuardFocusRef.current = false;
    const trigger = guardTriggerRef.current;
    const heading = previewHeadingRef.current;
    const workspace = trigger?.closest<HTMLElement>(".workspace");
    const scrollTop = guardScrollTopRef.current;
    const restore = () => {
      if (workspace && scrollTop !== null) workspace.scrollTop = scrollTop;
      const target = trigger?.isConnected
        ? trigger
        : guardEntryRef.current?.isConnected
          ? guardEntryRef.current
          : heading;
      target?.focus({ preventScroll: true });
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(restore);
    else restore();
  }, [commitState]);

  const actionLabel = useMemo(() => {
    if (state === "loading") return "正在读取预览…";
    if (state === "error") return "重试预览";
    if (state === "ready") return "重新读取预览";
    return "读取只读预览";
  }, [state]);

  function isCurrent(version: number, currentOperation: string): boolean {
    return mountedRef.current && requestVersionRef.current === version && operationRef.current === currentOperation;
  }

  function resetCommitAndRollback() {
    setCommitRequest(null);
    setRollbackOperation(null);
    setCommitState("idle");
    setCommitError(null);
    setCommitResult(null);
    setRollbackState("idle");
    setRollbackPreview(null);
    setRollbackError(null);
  }

  async function readPreview() {
    if (state === "loading") return;
    const isRetry = state === "error" && operationRef.current !== null;
    const currentOperation = isRetry ? operationRef.current as string : createOperationId();
    const version = ++requestVersionRef.current;
    operationRef.current = currentOperation;
    setOperation(currentOperation);
    setState("loading");
    setError(null);
    setPreview(null);
    resetCommitAndRollback();
    try {
      const result = isRetry
        ? await migrationClient.retryPreview(currentOperation)
        : await migrationClient.preview({ operationId: currentOperation });
      if (!isCurrent(version, currentOperation)) return;
      setPreview(result);
      operationRef.current = result.operationId;
      setOperation(result.operationId);
      setState("ready");
    } catch (reason) {
      if (!isCurrent(version, currentOperation)) return;
      setState("error");
      setError(errorMessage(reason));
    }
  }

  function previewHasBlockers(value: TradingViewMigrationPreview): boolean {
    return value.status === "blocked" || value.blockers.length > 0 || value.adapterBlockers.length > 0;
  }

  function openCommitGuard(trigger?: HTMLButtonElement) {
    if (!preview || previewHasBlockers(preview) || commitResult) return;
    guardTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
    guardScrollTopRef.current = guardTriggerRef.current?.closest<HTMLElement>(".workspace")?.scrollTop ?? null;
    setCommitRequest(commitRequestFor(preview));
    setCommitError(null);
    setCommitState("guard");
  }

  function cancelCommitGuard() {
    restoreGuardFocusRef.current = true;
    setCommitState("idle");
  }

  async function submitCommit(retry = false) {
    if (commitFlightRef.current || !preview || previewHasBlockers(preview) || commitState === "loading" || commitResult) return;
    const currentOperation = preview.operationId;
    const version = requestVersionRef.current;
    const request = commitRequest ?? commitRequestFor(preview);
    setCommitRequest(request);
    commitFlightRef.current = true;
    setCommitState("loading");
    setCommitError(null);
    try {
      const result = retry
        ? await migrationClient.retryCommit(currentOperation)
        : await migrationClient.commit(request);
      if (!isCurrent(version, currentOperation)) return;
      setCommitResult(result);
      setRollbackPreview(null);
      setRollbackError(null);
      setRollbackState("idle");
      if (!onCommitted) {
        setCommitState("committed");
        return;
      }
      setCommitState("refreshing");
      try {
        await onCommitted();
        if (!isCurrent(version, currentOperation)) return;
        setCommitState("refreshed");
      } catch (refreshReason) {
        if (!isCurrent(version, currentOperation)) return;
        setCommitState("refresh-error");
        setCommitError(errorMessage(refreshReason));
      }
    } catch (reason) {
      if (!isCurrent(version, currentOperation)) return;
      const failure = commitErrorMessage(reason);
      setCommitState(failure.stale ? "stale" : "error");
      setCommitError(failure.message);
    } finally {
      commitFlightRef.current = false;
    }
  }

  async function refreshAfterCommit() {
    if (!onCommitted || !commitResult || commitState === "refreshing") return;
    const currentOperation = commitResult.operationId;
    const version = requestVersionRef.current;
    setCommitState("refreshing");
    setCommitError(null);
    try {
      await onCommitted();
      if (!isCurrent(version, currentOperation)) return;
      setCommitState("refreshed");
    } catch (refreshReason) {
      if (!isCurrent(version, currentOperation)) return;
      setCommitState("refresh-error");
      setCommitError(errorMessage(refreshReason));
    }
  }

  function startNewPreview() {
    if (!commitResult || commitState === "refreshing" || commitState === "refresh-error") return;
    resetCommitAndRollback();
    void readPreview();
  }

  async function readRollbackPreview(currentOperation: string, expectedAfterSnapshotDigest?: string, retry = false) {
    if (rollbackState === "loading") return;
    const version = requestVersionRef.current;
    setRollbackOperation(currentOperation);
    setRollbackState("loading");
    setRollbackPreview(null);
    setRollbackError(null);
    try {
      const result = retry
        ? await migrationClient.retryRollbackPreview(currentOperation)
        : await migrationClient.rollbackPreview({
          operationId: currentOperation,
          ...(expectedAfterSnapshotDigest ? { expectedAfterSnapshotDigest } : {}),
        });
      if (!mountedRef.current || requestVersionRef.current !== version) return;
      setRollbackPreview(result);
      setRollbackState("ready");
    } catch (reason) {
      if (!mountedRef.current || requestVersionRef.current !== version) return;
      setRollbackState("error");
      setRollbackError(errorMessage(reason));
    }
  }

  const historyResult = rollbackState === "loading" ? "正在只读预检…"
    : rollbackState === "error" ? "预检失败，请重试"
    : rollbackPreview
      ? rollbackPreview.status === "blocked" || rollbackPreview.blockers.length > 0
        ? "预检受阻 · 见下方原因" : "预检通过 · 未执行回退"
      : null;
  if (!active || !enabled) return null;
  const confirmation = {
    guard: ["确认写入", "请核对下方范围。确认提交后会写入账户与交易数据。"],
    loading: ["正在写入", "正在提交，请等待回执。"],
    error: ["提交异常", "尚未取得成功回执。请查看下方提示后再重试。"],
    stale: ["请求已失效", "请重新读取预览，再核对本次写入范围。"],
  } as const;
  const pending = commitState === "guard" || commitState === "loading" || commitState === "error" || commitState === "stale"
    ? confirmation[commitState]
    : null;
  const stageLabel = rollbackState !== "idle"
    ? "回退预检 · 只读"
    : commitResult
      ? "第 3 步 · 写入回执"
      : pending
        ? `第 2 步 · ${pending[0]}`
        : preview ? "第 1 步 · 只读预览结果" : "第 1 步 · 只读预览";
  return (
    <section className={styles.panel} aria-label="TradingView 迁移预览与提交" aria-busy={state === "loading" || commitState === "loading" || commitState === "refreshing" || rollbackState === "loading"}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>{stageLabel}</span>
          <h3 ref={previewHeadingRef} tabIndex={-1}>{preview ? `${preview.counts.oldAccounts} 个来源账户归并到 ${preview.canonicalAccountLabel}` : "单一模拟账户迁移"}</h3>
          <p>{preview
            ? `本次只读预览涵盖 ${preview.counts.oldAccounts} 个来源账户、${preview.counts.executions} 条成交和 ${preview.counts.reviews} 条复盘引用。原始成交和来源信息会保留。`
            : "先读取只读预览，核对来源账户、成交和复盘影响；预览和回退预检不会写入，确认提交才会写入归并记录。"}</p>
        </div>
        {operation && <span className={styles.operationBadge}>操作已编号</span>}
      </header>

          <div className={styles.actionRow}>
        <button
          type="button"
          className={styles.previewButton}
          onClick={() => void readPreview()}
          disabled={state === "loading" || commitState === "loading" || commitState === "refreshing" || Boolean(commitResult)}
        >
          {actionLabel}
        </button>
        <span className={styles.actionHint}>
          {commitResult
            ? commitState === "refreshing"
              ? "提交已完成，正在重读页面数据；提交回执会保留。"
              : commitState === "refresh-error"
                ? "提交已完成，但页面重读失败；请先重读页面数据成功，再开始新的预览。"
              : "提交已完成；如需新的请求，请使用回执中的“开始新的预览”。"
            : pending?.[1] ?? "读取预览只用于核对，不会修改账户或成交。"}
        </span>
      </div>

      {state === "loading" && <p className={styles.loading} role="status" aria-live="polite">正在读取迁移预览…</p>}
      {state === "error" && (
        <div className={styles.error} role="alert">
          <span>{error}</span>
          {operation && <small>操作 ID：{operation}；重试会复用相同操作。</small>}
        </div>
      )}
      {state === "ready" && preview && (
        <>
          <PreviewResult preview={preview} />
          {!previewHasBlockers(preview) && !commitResult && commitState === "idle" && (
            <div className={styles.commitActions}>
              <button ref={guardEntryRef} type="button" className={styles.commitButton} onClick={(event) => openCommitGuard(event.currentTarget)}>查看提交守卫</button>
              <span>请先核对改户范围和相关记录，再确认提交。</span>
            </div>
          )}
          {!previewHasBlockers(preview) && (commitState === "guard" || commitState === "loading") && commitRequest && (
            <CommitGuard
              preview={preview}
              request={commitRequest}
              busy={commitState === "loading"}
              onConfirm={() => void submitCommit()}
              onCancel={cancelCommitGuard}
              headingRef={guardHeadingRef}
            />
          )}
          {commitState === "loading" && <p className={styles.loading} role="status" aria-live="polite">正在提交归并…</p>}
          {(commitState === "error" || commitState === "stale") && commitError && (
            <div className={styles.error} role="alert">
              <span>{commitError}</span>
              {commitState === "error" && <button type="button" className={styles.secondaryButton} onClick={() => void submitCommit(true)}>重试提交</button>}
              {commitState === "stale" && <small>当前提交请求已失效；请重新读取预览，不能复用旧 commit key。</small>}
            </div>
          )}
          {commitResult && (
            <CommitReceipt
              preview={preview}
              result={commitResult}
              state={commitState}
              error={commitError}
              receiptRef={receiptRef}
              onRefresh={() => void refreshAfterCommit()}
              onRollbackPreview={() => void readRollbackPreview(commitResult.operationId, commitResult.afterSnapshotDigest)}
              onNewPreview={startNewPreview}
            />
          )}
        </>
      )}
      {migrationHistoryReady && (
        <section className={styles.recovery} aria-label="已提交操作恢复">
          <strong>已提交的迁移历史</strong>
          <p className={styles.historyIntro}>历史只用于查看原对象和发起只读回退预检，不提供直接回退。</p>
          {activeAliases === null || (standaloneAliasState === "unavailable" && activeAliases === undefined) ? (
            <p className={styles.historyEmpty}>迁移历史暂时无法读取，请稍后重试。</p>
          ) : migrationHistory.length === 0 ? (
            <p className={styles.historyEmpty}>暂无可恢复的迁移记录。</p>
          ) : (
            <div className={styles.historyList}>
              {migrationHistory.map((history, index) => (
                <MigrationHistoryCard
                  key={history.operationId}
                  history={history}
                  result={rollbackOperation === history.operationId ? historyResult : null}
                  index={index}
                  busy={rollbackState === "loading"}
                  onRollbackPreview={(currentOperation) => void readRollbackPreview(currentOperation)}
                />
              ))}
            </div>
          )}
        </section>
      )}
      {rollbackState !== "idle" && (
        <RollbackPreviewResult
          preview={rollbackPreview}
          error={rollbackError}
          onRetry={rollbackState === "error" && rollbackOperation
            ? () => void readRollbackPreview(rollbackOperation, undefined, true)
            : null}
        />
      )}
    </section>
  );
}
