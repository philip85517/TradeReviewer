"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { CashClientError } from "../../lib/cash/cash-client";
import {
  cashBaselineKey,
  normalizeCashBaselineDraft,
  normalizeCashBaselineState,
  type CashBaselineDraft,
  type CashBaselineRecord,
  type CashBaselineState,
  type CashNature,
} from "../../lib/cash/cash-model";
import type {
  CashBaselineHistoryRecord,
  CashBaselineMutation,
  CashBaselineMutationResult,
  CashBaselineStorageState,
} from "../../lib/cash/cash-baseline-contracts";
import styles from "./cash-baseline-panel.module.css";

type PanelState = CashBaselineState | CashBaselineStorageState;
type SaveResult = boolean | void | CashBaselineMutationResult | CashBaselineStorageState | CashBaselineState | CashBaselineRecord;

export type CashBaselinePanelProps = {
  /** The settings card supplies the section heading when embedded. */
  embedded?: boolean;
  state: PanelState;
  accounts: readonly { id: string; label: string }[];
  /** The shared account filter can change while the editor options stay the same. */
  scopeAccountIds?: readonly string[];
  nature: CashNature;
  simulationRunId: string | null;
  loading?: boolean;
  saving?: boolean;
  error?: string | null;
  /** Accepts the legacy boolean consumer and the typed CAS consumer. */
  onSave: (draft: CashBaselineMutation) => Promise<SaveResult>;
};

type Draft = Partial<CashBaselineDraft> & {
  source?: string;
  expectedRevision?: number | null;
};

type ConflictState = {
  record: CashBaselineRecord;
  scopeKey: symbol;
  generation: number;
};

const EMPTY_ACCOUNTS: readonly { id: string; label: string }[] = [];
const EMPTY_SCOPE_ACCOUNT_IDS: readonly string[] = [];
const SAVE_PENDING_RECOVERY_MESSAGE = "正在保存现金基准，请等待结果";

function emptyDraft(accountId = ""): Draft {
  return {
    accountId,
    currency: "CNY",
    balance: "",
    asOf: "",
    source: "",
    expectedRevision: null,
  };
}

function draftCacheKey(nature: CashNature, simulationRunId: string | null, accountId: string): string {
  return JSON.stringify([nature, simulationRunId, accountId]);
}

function hasDraftContent(draft: Draft): boolean {
  return Boolean(draft.balance?.trim() || draft.asOf?.trim() || draft.source?.trim() || draft.currency !== "CNY");
}

function draftFingerprint(draft: Draft): string {
  return JSON.stringify([
    draft.accountId ?? "",
    draft.currency ?? "CNY",
    draft.balance ?? "",
    draft.asOf ?? "",
    draft.source ?? "",
  ]);
}

function defaultAccountId(
  accounts: readonly { id: string; label: string }[],
  scopeAccountIds: readonly string[],
): string {
  if (scopeAccountIds.length === 1) {
    return accounts.some(account => account.id === scopeAccountIds[0]) ? scopeAccountIds[0] : "";
  }
  return accounts[0]?.id ?? "";
}

function recordRevision(record: CashBaselineRecord): number {
  return Number.isInteger(record.revision) ? record.revision as number : -1;
}

function inputDateTime(value: string | undefined): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  const milliseconds = parsed.getMilliseconds();
  const fraction = milliseconds > 0 ? `.${String(milliseconds).padStart(3, "0")}` : "";
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}${fraction}`;
}

function isoDateTime(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : value;
}

function scopeMatches(record: CashBaselineRecord, nature: CashNature, simulationRunId: string | null): boolean {
  return record.scope.nature === nature && record.scope.simulationRunId === (nature === "simulation" ? simulationRunId : null);
}

function recordToDraft(record: CashBaselineRecord): Draft {
  return {
    ...record,
    asOf: inputDateTime(record.asOf),
    source: record.source ?? "legacy",
    expectedRevision: record.revision ?? 0,
  };
}

function historyFor(state: PanelState): readonly CashBaselineHistoryRecord[] {
  return "history" in state ? state.history : [];
}

function conflictRecord(error: unknown): CashBaselineRecord | null {
  if (!(error instanceof CashClientError) || error.status !== 409) return null;
  const current = error.current;
  if (current === null || current === undefined) return null;
  const parsed = normalizeCashBaselineState({ version: 1, records: [current] });
  return parsed.records.length === 1 ? parsed.records[0] : null;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "现金基准保存失败，请稍后重试";
}

function isSaveSuccess(result: SaveResult): boolean {
  return result !== false;
}

export function useCashBaselinePanel(props: CashBaselinePanelProps | null, active: boolean): ReactElement | null {
  const embedded = props?.embedded ?? false;
  const state = props?.state;
  const accounts = props?.accounts ?? EMPTY_ACCOUNTS;
  const scopeAccountIds = props?.scopeAccountIds ?? EMPTY_SCOPE_ACCOUNT_IDS;
  const nature = props?.nature ?? "live";
  const simulationRunId = props?.simulationRunId ?? null;
  const loading = props?.loading;
  const saving = props?.saving;
  const error = props?.error;
  const hasScope = props !== null;
  const scopeIdentity = JSON.stringify([nature, simulationRunId, accounts.map((account) => account.id), [...scopeAccountIds].sort()]);
  // Returning to the same accounts starts a new edit session, even on A → B → A.
  const noScopeKey = useMemo(() => Symbol("no-cash-baseline-scope"), []);
  const scopeKey = useMemo(() => hasScope ? Symbol(scopeIdentity) : noScopeKey, [hasScope, noScopeKey, scopeIdentity]);
  const initialAccountId = defaultAccountId(accounts, scopeAccountIds);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(initialAccountId));
  const [draftScopeKey, setDraftScopeKey] = useState(scopeKey);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  // A 409 can arrive while the authoritative list is still empty or stale.
  // Keep the explicitly validated server row as part of this edit session only;
  // it is never treated as a fresh read or a new record.
  const [recoveredRecord, setRecoveredRecord] = useState<CashBaselineRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // New-record drafts are recoverable only for the same business account and
  // runtime. They intentionally never leave this mounted editor or enter the
  // persisted cash contract.
  const draftCache = useRef(new Map<string, Draft>());
  const draftRef = useRef(draft);
  const editingRef = useRef(editingId);
  const scopeContext = useRef({ nature, simulationRunId });
  const currentScopeKey = useRef(scopeKey);
  const knownScopeKey = useRef(scopeKey);
  const scopeGeneration = useRef(0);
  const mounted = useRef(true);
  const balanceInputRef = useRef<HTMLInputElement>(null);
  const conflictReloadButtonRef = useRef<HTMLButtonElement>(null);
  const saveInFlight = Boolean(saving || submitting);
  const recoveredDraftMessage = useCallback((accountId: string) => (
    `已恢复账户 ${accounts.find(account => account.id === accountId)?.label ?? accountId} 的未提交草稿`
  ), [accounts]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      scopeGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    draftRef.current = draft;
    editingRef.current = editingId;
  }, [draft, editingId]);

  useEffect(() => {
    const changed = knownScopeKey.current !== scopeKey;
    knownScopeKey.current = scopeKey;
    currentScopeKey.current = scopeKey;
    if (!changed) {
      scopeContext.current = { nature, simulationRunId };
      return;
    }

    const previousContext = scopeContext.current;
    // A new draft may follow a scope round-trip; an edit of a persisted row
    // must never be copied into another account or runtime.
    if (hasScope && editingRef.current === null && draftRef.current.accountId) {
      draftCache.current.set(
        draftCacheKey(previousContext.nature, previousContext.simulationRunId, draftRef.current.accountId),
        { ...draftRef.current },
      );
    }
    if (!hasScope) draftCache.current.clear();

    scopeGeneration.current += 1;
    const nextAccountId = hasScope ? defaultAccountId(accounts, scopeAccountIds) : "";
    const restored = nextAccountId
      ? draftCache.current.get(draftCacheKey(nature, simulationRunId, nextAccountId))
      : undefined;
    setDraft(restored ? { ...restored, accountId: nextAccountId } : emptyDraft(nextAccountId));
    setDraftScopeKey(scopeKey);
    setEditingId(null);
    setMessage(restored && hasDraftContent(restored) ? recoveredDraftMessage(nextAccountId) : null);
    setSubmitError(null);
    setConflict(null);
    setRecoveredRecord(null);
    setSubmitting(false);
    scopeContext.current = { nature, simulationRunId };
  }, [accounts, hasScope, nature, recoveredDraftMessage, scopeAccountIds, scopeKey, simulationRunId]);

  const accountIsInScope = useCallback(
    (accountId: string) =>
      accounts.some(account => account.id === accountId) &&
      (scopeAccountIds.length === 0 || scopeAccountIds.includes(accountId)),
    [accounts, scopeAccountIds],
  );
  const accountIsAvailable = (accountId: string) => accounts.some(account => account.id === accountId);
  const singleScopedAccountId = scopeAccountIds.length === 1 ? scopeAccountIds[0] : null;

  const records = useMemo(() => {
    const byKey = new Map<string, CashBaselineRecord>();
    for (const record of state?.records ?? []) byKey.set(cashBaselineKey(record), record);
    if (recoveredRecord) {
      const key = cashBaselineKey(recoveredRecord);
      const existing = byKey.get(key);
      if (!existing || recordRevision(recoveredRecord) >= recordRevision(existing)) byKey.set(key, recoveredRecord);
    }
    return [...byKey.values()];
  }, [recoveredRecord, state?.records]);

  const visible = useMemo(
    () => records.filter((record) => scopeMatches(record, nature, simulationRunId) && accountIsInScope(record.accountId)),
    [accountIsInScope, nature, records, simulationRunId],
  );
  const visibleKeys = useMemo(() => new Set(visible.map(cashBaselineKey)), [visible]);
  const history = useMemo(
    () => (state ? historyFor(state) : []).filter((record) => visibleKeys.has(cashBaselineKey(record))),
    [state, visibleKeys],
  );
  const scopeChanged = !props || draftScopeKey !== scopeKey;
  const activeDraft = scopeChanged ? emptyDraft(defaultAccountId(accounts, scopeAccountIds)) : draft;
  const effectiveEditingId = editingId && !scopeChanged && visible.some((record) => record.id === editingId) ? editingId : null;
  const editing = effectiveEditingId ? visible.find((record) => record.id === effectiveEditingId) : undefined;
  const activeMessage = scopeChanged ? null : saveInFlight ? SAVE_PENDING_RECOVERY_MESSAGE : message;
  const activeError = scopeChanged ? null : submitError ?? error;
  const busy = Boolean(loading || saving || submitting);
  const activeConflict = conflict?.scopeKey === scopeKey ? conflict.record : null;

  useEffect(() => {
    if (activeConflict) conflictReloadButtonRef.current?.focus();
  }, [activeConflict]);

  const update = (patch: Partial<Draft>) => {
    if (!props) return;
    const nextDraft = scopeChanged ? { ...activeDraft, ...patch } : { ...draft, ...patch };
    if (effectiveEditingId === null && nextDraft.accountId) {
      draftCache.current.set(draftCacheKey(nature, simulationRunId, nextDraft.accountId), { ...nextDraft });
    }
    setDraft(nextDraft);
    setDraftScopeKey(scopeKey);
    setMessage(null);
    setSubmitError(null);
    setConflict(null);
  };

  const selectAccount = (accountId: string) => {
    if (!props || effectiveEditingId !== null || (accountId && !accountIsAvailable(accountId))) return;
    // Account changes create a new draft session. Any in-flight result from
    // the previous account must not be allowed to reset this session.
    scopeGeneration.current += 1;
    const previousAccountId = activeDraft.accountId ?? "";
    if (previousAccountId) {
      draftCache.current.set(draftCacheKey(nature, simulationRunId, previousAccountId), { ...activeDraft });
    }
    const restored = accountId
      ? draftCache.current.get(draftCacheKey(nature, simulationRunId, accountId))
      : undefined;
    setDraft(restored ? { ...restored, accountId } : emptyDraft(accountId));
    setDraftScopeKey(scopeKey);
    setMessage(restored && hasDraftContent(restored) ? recoveredDraftMessage(accountId) : null);
    setSubmitError(null);
    setConflict(null);
  };

  const edit = (record: CashBaselineRecord) => {
    if (!props) return;
    setEditingId(record.id);
    setDraft(recordToDraft(record));
    setDraftScopeKey(scopeKey);
    setMessage(null);
    setSubmitError(null);
    setConflict(null);
  };

  const cancel = () => {
    const wasEditing = effectiveEditingId !== null;
    const cancelledAccountId = activeDraft.accountId ?? "";
    if (!wasEditing && cancelledAccountId) {
      draftCache.current.delete(draftCacheKey(nature, simulationRunId, cancelledAccountId));
    }
    const restored = wasEditing && cancelledAccountId
      ? draftCache.current.get(draftCacheKey(nature, simulationRunId, cancelledAccountId))
      : undefined;
    setEditingId(null);
    setDraft(restored ? { ...restored, accountId: cancelledAccountId } : emptyDraft(defaultAccountId(accounts, scopeAccountIds)));
    setDraftScopeKey(scopeKey);
    setMessage(restored && hasDraftContent(restored) ? recoveredDraftMessage(cancelledAccountId) : null);
    setSubmitError(null);
    setConflict(null);
    setRecoveredRecord(null);
  };

  const reloadConflict = () => {
    if (!conflict || conflict.scopeKey !== scopeKey || knownScopeKey.current !== scopeKey || conflict.generation !== scopeGeneration.current) return;
    if (!accountIsInScope(conflict.record.accountId) || !scopeMatches(conflict.record, nature, simulationRunId)) {
      setSubmitError("服务器当前值已不在当前范围内，请重新读取或取消");
      return;
    }
    setEditingId(conflict.record.id);
    setDraft(recordToDraft(conflict.record));
    setDraftScopeKey(scopeKey);
    setRecoveredRecord(conflict.record);
    setConflict(null);
    setSubmitError(null);
    setMessage("已载入服务器当前值，请核对后再保存");
    balanceInputRef.current?.focus();
  };

  const submit = async () => {
    if (!props || busy) return;
    const submitScopeKey = scopeKey;
    const submitGeneration = scopeGeneration.current;
    const submitNature = nature;
    const submitSimulationRunId = simulationRunId;
    const submittedDraftFingerprint = draftFingerprint(activeDraft);
    const source = activeDraft.source?.trim() ?? "";
    // Capture the revision when the user entered edit mode.  A refreshed
    // `state` prop may contain a newer record while this draft is still open;
    // saving against that newer revision would silently overwrite the change.
    const expectedRevision = effectiveEditingId === null
      ? null
      : (activeDraft.expectedRevision === undefined ? (editing?.revision ?? 0) : activeDraft.expectedRevision);
    const candidate = {
      ...activeDraft,
      id: effectiveEditingId ?? undefined,
      scope: { nature, simulationRunId },
      source,
      expectedRevision,
      asOf: activeDraft.asOf ? isoDateTime(activeDraft.asOf) : "",
    };
    const normalized = normalizeCashBaselineDraft(candidate);
    const accountIsAllowed = accountIsAvailable(normalized?.accountId ?? "") &&
      (scopeAccountIds.length === 0 || scopeAccountIds.includes(normalized?.accountId ?? ""));
    if (!normalized || !normalized.source || normalized.expectedRevision === undefined || !accountIsAllowed) {
      setSubmitError("请填写账户、有效金额和截至时间；来源也必须提供");
      setMessage(null);
      return;
    }
    const mutation: CashBaselineMutation = {
      ...(normalized.id ? { id: normalized.id } : {}),
      scope: normalized.scope,
      accountId: normalized.accountId,
      currency: normalized.currency,
      balance: normalized.balance,
      asOf: normalized.asOf,
      source: normalized.source,
      expectedRevision: normalized.expectedRevision,
    };
    setSubmitting(true);
    setSubmitError(null);
    setConflict(null);
    try {
      const result = await props.onSave(mutation);
      const requestIsCurrent = mounted.current
        && currentScopeKey.current === submitScopeKey
        && scopeGeneration.current === submitGeneration;
      if (isSaveSuccess(result) && effectiveEditingId === null) {
        // Do this even when the response is stale for the current view: the
        // server accepted the write, so the draft must not be resurrected by
        // a later account/scope round-trip.
        const cacheKey = draftCacheKey(submitNature, submitSimulationRunId, normalized.accountId);
        const cached = draftCache.current.get(cacheKey);
        if (!cached || draftFingerprint(cached) === submittedDraftFingerprint) draftCache.current.delete(cacheKey);
        // If the user returned to the submitted account without changing the
        // recovered draft, clear that visible draft too. A newer edit has a
        // different fingerprint and remains untouched.
        const currentDraft = draftRef.current;
        const currentContext = scopeContext.current;
        if (!requestIsCurrent
          && currentContext.nature === submitNature
          && currentContext.simulationRunId === submitSimulationRunId
          && editingRef.current === null
          && currentDraft.accountId === normalized.accountId
          && draftFingerprint(currentDraft) === submittedDraftFingerprint) {
          setDraft(emptyDraft(currentDraft.accountId));
          setDraftScopeKey(currentScopeKey.current);
          setMessage("已保存现金基准");
        }
      }
      if (isSaveSuccess(result) && requestIsCurrent) {
        setMessage(effectiveEditingId ? "已更新现金基准" : "已保存现金基准");
        setEditingId(null);
        setDraft(emptyDraft(defaultAccountId(accounts, scopeAccountIds)));
        setDraftScopeKey(submitScopeKey);
        setRecoveredRecord(null);
      }
    } catch (reason) {
      const requestIsCurrent = mounted.current
        && currentScopeKey.current === submitScopeKey
        && scopeGeneration.current === submitGeneration;
      if (!requestIsCurrent) return;
      setSubmitError(errorText(reason));
      const current = conflictRecord(reason);
      setConflict(current ? { record: current, scopeKey: submitScopeKey, generation: submitGeneration } : null);
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  if (!props || !active) return null;

  return (
    <section className={styles.panel} aria-label={embedded ? undefined : "现金基准"}>
      <header>
        <div>
          <span>{nature === "simulation" ? `模拟运行：${simulationRunId ?? "全部来源（run-null）"}` : "实盘"}</span>
          {!embedded && <h2>现金基准</h2>}
          <p>按账户、原币和截至时间修正真实现金余额；后续只叠加成交变化，不等于参考分配资本。</p>
        </div>
        {loading && <span>正在读取</span>}
      </header>

      <div className={styles.form} role="group" aria-label={editing ? "编辑现金基准" : "新增现金基准"}>
        <label>账户
            <select disabled={Boolean(loading || saving) || Boolean(editing) || singleScopedAccountId !== null} value={activeDraft.accountId ?? ""} onChange={(event) => selectAccount(event.target.value)}>
            <option value="">请选择账户</option>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.label}</option>)}
          </select>
        </label>
        <label>原币
          <select disabled={busy || Boolean(editing)} value={activeDraft.currency ?? "CNY"} onChange={(event) => update({ currency: event.target.value as CashBaselineDraft["currency"] })}>
            <option value="CNY">CNY</option>
            <option value="USD">USD</option>
            <option value="HKD">HKD</option>
          </select>
        </label>
        <label>余额
          <input ref={balanceInputRef} aria-label="余额" disabled={Boolean(loading || saving)} type="number" step="any" inputMode="decimal" value={activeDraft.balance ?? ""} onChange={(event) => update({ balance: event.target.value })} />
        </label>
        <label>截至时间
          <input aria-label="截至时间" disabled={Boolean(loading || saving)} step="0.001" type="datetime-local" value={activeDraft.asOf ?? ""} onChange={(event) => update({ asOf: event.target.value })} onInput={(event) => update({ asOf: event.currentTarget.value })} onBlur={(event) => update({ asOf: event.currentTarget.value })} />
        </label>
        <label>来源
          <input aria-label="来源" disabled={Boolean(loading || saving)} type="text" value={activeDraft.source ?? ""} onChange={(event) => update({ source: event.target.value })} />
        </label>
        <div className={styles.formActions}>
          {editing && <span className={styles.revision}>当前版本 {activeDraft.expectedRevision ?? 0}</span>}
          <button type="button" disabled={Boolean(loading) && !saveInFlight} aria-disabled={busy || undefined} aria-busy={saveInFlight || undefined} onClick={() => void submit()}>{editing ? "保存修改" : "保存现金基准"}</button>
          <button type="button" disabled={busy} onClick={cancel}>{editing ? "取消编辑" : "重置草稿"}</button>
        </div>
      </div>

      {activeConflict && (
        <div className={styles.conflict} role="alert">
          <strong>服务器当前值已变化，已保留你的草稿</strong>
          {submitError && <span>{submitError}</span>}
          <span>服务器当前值：{activeConflict.currency} {activeConflict.balance} · 截至 {activeConflict.asOf} · 来源 {activeConflict.source ?? "legacy"} · 版本 {activeConflict.revision ?? 0}</span>
          <button ref={conflictReloadButtonRef} type="button" disabled={busy} onClick={reloadConflict}>重新载入当前值</button>
        </div>
      )}
      {activeMessage && !activeConflict && <p role="status">{activeMessage}</p>}
      {activeError && !activeConflict && <p role="alert">{activeError}</p>}

      <div className={styles.tableWrap} role="region" aria-label="现金基准记录表格，可横向滚动" tabIndex={0}>
      <table>
        <caption>当前范围现金基准</caption>
        <thead><tr><th>账户</th><th>原币</th><th>截至时间</th><th>余额</th><th>来源</th><th>版本</th><th /></tr></thead>
        <tbody>
          {visible.map((record) => (
            <tr key={record.id}>
              <td>{accounts.find((account) => account.id === record.accountId)?.label ?? record.accountId}</td>
              <td>{record.currency}</td>
              <td>{record.asOf}</td>
              <td>{record.balance}</td>
              <td>{record.source ?? "legacy"}</td>
              <td>{record.revision ?? 0}</td>
              <td><button type="button" disabled={busy} onClick={() => edit(record)}>编辑</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {!busy && !scopeChanged && !activeError && !activeConflict && visible.length === 0 && (
        <p className={styles.empty}>当前范围还没有现金基准记录。</p>
      )}
      {history.length > 0 && (
        <details className={styles.history} role="group" aria-label="现金基准修订历史">
          <summary>查看历史（{history.length} 条旧版本）</summary>
          <ul>
            {history.map((record, index) => <li key={`${record.id}:${record.revision}:${index}`}>
              <strong>{record.currency} {record.balance}</strong>
              <span>截至 {record.asOf} · 来源 {record.source} · 版本 {record.revision} · 记录于 {record.recordedAt}</span>
            </li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

export function CashBaselinePanel(props: CashBaselinePanelProps) {
  return useCashBaselinePanel(props, true);
}
