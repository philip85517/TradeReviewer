"use client";

import type { GlobalMarketRefreshSummary } from "../lib/market/refresh-summary";
import type { GlobalMarketRefreshState } from "./global-market-refresh";
import type { MarketRecoveryActions } from "./workspace/market-refresh-recovery";
import styles from "./market-recovery-panel.module.css";

type RecoveryStage =
  | "reading"
  | "read-failed"
  | "unconfirmed"
  | "checking-result"
  | "confirming"
  | "stale"
  | "verified"
  | "running"
  | "success"
  | "stopped"
  | "idle";

export type RecoveryPanelProps = {
  state: GlobalMarketRefreshState;
  summary: GlobalMarketRefreshSummary;
  recovery?: MarketRecoveryActions;
  legacyRecover?: () => void;
};

function recoveryAction(
  recovery: MarketRecoveryActions | undefined,
  action: "read" | "confirm" | "exit",
) {
  if (!recovery) return undefined;
  if (action === "read") return recovery.start;
  if (action === "confirm") return recovery.confirm;
  return recovery.exit;
}

function uniqueIds(ids: readonly string[] | undefined) {
  return [...new Set(ids ?? [])];
}

function difference(ids: readonly string[], excluded: ReadonlySet<string>) {
  return ids.filter(id => !excluded.has(id));
}

function getStage(
  state: GlobalMarketRefreshState,
  recovery: MarketRecoveryActions | undefined,
): RecoveryStage {
  if (recovery?.phase === "preparing" || recovery?.phase === "reading") return "reading";
  if (recovery?.phase === "read-failed") return "read-failed";
  if (recovery?.phase === "unconfirmed") return "unconfirmed";
  if (recovery?.phase === "checking-result") return "checking-result";
  if (recovery?.phase === "confirming") return "confirming";
  if (recovery?.phase === "stale") return "stale";
  if (recovery?.phase === "verified") return "verified";
  if (recovery?.phase === "running") return "running";
  if (recovery?.phase === "completed") return "success";
  if (recovery?.phase === "cancelled") return "stopped";
  if (state.running) return "running";
  if (state.cancelled) return "stopped";
  return "idle";
}

function RecoveryList({ ids, noJob, added }: {
  ids: readonly string[];
  noJob?: ReadonlySet<string>;
  added?: ReadonlySet<string>;
}) {
  if (!ids.length) return <span>无</span>;
  return (
    <ul className={styles.codes}>
      {ids.map(id => (
        <li key={id}>
          <span>{id}</span>
          {noJob?.has(id) && <span className={styles.evidenceTag}>无任务记录 · 仍执行</span>}
          {added?.has(id) && <span className={styles.evidenceTag}>仅在新名单</span>}
        </li>
      ))}
    </ul>
  );
}

function invoke(action: (() => unknown) | undefined, fallback?: () => unknown) {
  if (action) void action();
  else fallback?.();
}

// The screen is evidence only. The controller revalidates unfinishedIds
// before execution, including inventory entries without a prior job.
export function RecoveryPanel({
  state,
  recovery,
  legacyRecover,
}: RecoveryPanelProps) {
  const stage = getStage(state, recovery);
  if (!recovery && !(state.cancelled && state.unfinishedDetails?.length)) return null;

  const snapshot = recovery?.snapshot;
  const targets = uniqueIds(snapshot?.unfinishedIds);
  const unsavedSet = new Set(snapshot?.unsavedIds);
  const temporary = uniqueIds(snapshot?.temporaryIds ?? state.unfinishedDetails?.map(item => item.instrumentId));
  const excluded = difference(temporary, new Set(targets));
  const added = new Set(temporary.length ? difference(targets, new Set(temporary)) : []);
  const read = recoveryAction(recovery, "read");
  const confirm = recoveryAction(recovery, "confirm");
  const exit = recoveryAction(recovery, "exit");
  const readFailed = stage === "unconfirmed" || stage === "read-failed" || stage === "stale";
  const alert = state.unfinishedDetails?.some(item => item.cancellationNotSaved || item.attemptedWithoutSave) ?? false;
  const sameCountDifferentSet = targets.length === temporary.length && excluded.length > 0;

  if (stage === "idle") return null;
  if (state.running || stage === "running" || recovery?.phase === "cancelling") return null;

  return (
    <section className={styles.recoveryPanel} data-recovery-panel data-recovery-stage={stage}>
      {stage === "stopped" && (
        <div role="status" className={styles.recoveryWarning} data-alert={alert ? "true" : undefined}>
          <div className={styles.recoveryCopy}>
            <strong tabIndex={-1}>
              {alert ? "已停止本次更新 · 取消状态未保存" : "已停止本次更新"}
            </strong>
            <div className={styles.recoveryFacts} aria-label="停止后的恢复状态">
              <span>已保存的行情缓存仍可使用</span>
            </div>
            <span className={styles.recoveryNextStep}>停止时的名单仅供查阅。先重新读取，再确认要恢复的标的。</span>
          </div>
          <button type="button" className={styles.recoveryPrimary} onClick={() => invoke(read, legacyRecover)}>
            重新读取名单
          </button>
        </div>
      )}

      {(stage === "confirming" || stage === "checking-result") && (
        <div role="status" className={styles.recoveryWaiting}>
          <strong tabIndex={-1}>
            {stage === "confirming" ? "正在比对名单和任务版本…" : "正在回读本批保存结果…"}
          </strong>
        </div>
      )}

      {stage === "reading" && (
        <div className={styles.recoveryWaiting} role="status">
          <strong tabIndex={-1}>正在读取已保存名单…</strong>
          <span>读取期间不会启动行情任务。</span>
        </div>
      )}

      {readFailed && (
        <div className={styles.recoveryError} role="alert">
          <div className={styles.recoveryCopy}>
            <strong tabIndex={-1}>
              {stage === "unconfirmed" ? "恢复结果未确认" : stage === "stale" ? "名单已变化，不能按旧范围恢复" : "读取失败"}
            </strong>
            <div className={styles.recoveryFacts} aria-label="读取状态">
              {alert && <span>取消状态未保存，原有行情缓存已保留</span>}
            </div>
            <span>{recovery?.error ?? "上次已知名单仍可查阅，当前范围尚未核实。"}</span>
          </div>
          <div className={styles.recoveryActions}>
            <button type="button" className={styles.recoveryPrimary} onClick={() => invoke(read, legacyRecover)}>
              重试读取名单
            </button>
            {exit && <button type="button" className={styles.recoverySecondary} onClick={() => invoke(exit)}>退出核对</button>}
          </div>
        </div>
      )}

      {stage === "verified" && (
        <div className={styles.recoveryVerified} role="status">
          <div className={styles.recoveryCopy}>
            <strong tabIndex={-1}>已核实恢复范围</strong>
            <span>{alert && "取消状态未保存。"}重读名单确认 {targets.length} 只未完成，确认后才执行。</span>
            {sameCountDifferentSet && (
              <span className={styles.recoveryNote}>数量相同但标的身份已变化，不能仅凭数量确认恢复范围。</span>
            )}
            <div className={styles.recoverySets}>
              <div>
                <h3>执行（{targets.length}）</h3>
                <RecoveryList ids={targets} noJob={unsavedSet} added={added} />
              </div>
              <div>
                <h3>排除（{excluded.length}）</h3>
                {excluded.length ? <RecoveryList ids={excluded} /> : <span>无</span>}
              </div>
            </div>
          </div>
          <div className={styles.recoveryActions}>
            <button type="button" className={styles.recoverySecondary} onClick={() => invoke(exit)}>暂不恢复</button>
            <button type="button" className={styles.recoveryPrimary} onClick={() => invoke(confirm, legacyRecover)} disabled={!targets.length}>
              恢复已核对的 {targets.length} 只
            </button>
          </div>
        </div>
      )}

      {stage === "success" && (
        <div className={styles.recoveryWaiting}>
          <strong tabIndex={-1}>
            {targets.length ? `已回读 ${targets.length} 只执行结果，请核对完成、部分可用及失败数` : "没有未完成的任务，无须恢复"}
          </strong>
          {exit && <button type="button" className={styles.recoverySecondary} onClick={() => invoke(exit)}>返回概览</button>}
        </div>
      )}
    </section>
  );
}
