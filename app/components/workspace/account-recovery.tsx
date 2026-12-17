"use client";

import { useEffect, useRef } from "react";
import { renderWorkspaceConnecting } from "../workspace-connecting";
import styles from "./account-recovery.module.css";

type Props = {
  message: string;
  retrying: boolean;
  onRetry: () => void;
  onCancel: () => void;
  library: boolean;
  kind: "account" | "storage";
  onReadFull?: () => void;
};

// Keep the actions in the results area while the real account controls are
// unavailable. An explicit full read is a separate choice from retrying.
export function WorkspaceRecovery({ message, retrying, onRetry, onCancel, library, kind, onReadFull }: Props) {
  const account = kind === "account";
  const title = account ? "account-recovery-title" : "storage-recovery-title";
  const retry = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (retrying ? cancel : retry).current?.focus({ preventScroll: true });
  }, [retrying, kind]);
  const card = (
    <section className={styles.card}>
      <h1 id={title} className={styles.title}>{account ? "恢复账户范围" : "无法打开交易数据"}</h1>
      {retrying
        ? <p role="status" className={styles.status}>{account ? "正在重新读取账户映射…" : "正在重新读取交易数据…"}</p>
        : <p role="alert" className={styles.alert}>{account && "账户范围恢复失败："}{message}</p>}
      <p className={styles.description}>{account
        ? "已保留原账户选择。确认账户前，暂不显示交易数据。"
        : "重试将保持当前账户范围。"}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.action} ref={retry} disabled={retrying} onClick={onRetry}>
          {account ? "重试账户范围恢复" : "重试"}
        </button>
        {retrying
          ? <button type="button" className={styles.action} ref={cancel} onClick={onCancel}>取消重试</button>
          : onReadFull && <button type="button" className={styles.action} onClick={onReadFull}>读取完整交易库</button>}
      </div>
    </section>
  );
  return library ? renderWorkspaceConnecting(true, card, title)
    : <main className={styles.root} aria-labelledby={title}>{card}</main>;
}
