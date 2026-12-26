"use client";

import {
  useEffect,
  useRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { WorkspaceRecovery } from "./account-recovery";
import { renderInitialConnecting, renderWorkspaceConnecting } from "../workspace-connecting";
import type { StorageState, WorkspaceView } from "./workspace-bootstrap";

type AliasRecoveryState = "loading" | "ready" | "error";

type RecoveryRuntime = {
  directoryPage: boolean;
  formalSimulationEntry: boolean;
  showDemo: boolean;
  activeView: WorkspaceView;
  storageState: StorageState;
  storageError: string | null;
  aliasRecoveryState: AliasRecoveryState;
  aliasRecoveryError: string | null;
};

type RecoveryActions = {
  setStorageState: Dispatch<SetStateAction<StorageState>>;
  setBootstrapAttempt: Dispatch<SetStateAction<object>>;
  setAliasRecoveryAttempt: Dispatch<SetStateAction<number>>;
  bootstrapController: { current: AbortController | null };
  ensureFull?: () => Promise<unknown>;
};

export type UseWorkspaceRecoveryInput = {
  runtime: RecoveryRuntime;
  actions: RecoveryActions;
};

export type WorkspaceRecoveryResult = {
  blockingView: ReactNode;
  aliasNotice: ReactNode;
};

/**
 * Owns the workspace's account/storage recovery presentation and its focus
 * hand-off. The host supplies state and setters, so the bootstrap lifecycle
 * remains the source of truth and cancellation keeps the existing signal.
 */
export function useWorkspaceRecovery({ runtime, actions }: UseWorkspaceRecoveryInput): WorkspaceRecoveryResult {
  const {
    directoryPage,
    formalSimulationEntry,
    showDemo,
    activeView,
    storageState,
    storageError,
    aliasRecoveryState,
    aliasRecoveryError,
  } = runtime;
  const {
    setStorageState,
    setBootstrapAttempt,
    setAliasRecoveryAttempt,
    bootstrapController,
    ensureFull,
  } = actions;
  const focusRecoveredLibrary = useRef(false);

  useEffect(() => {
    if (!focusRecoveredLibrary.current || (!directoryPage && storageState !== "ready")) return;
    focusRecoveredLibrary.current = false;
    if (document.activeElement === document.body) {
      document.querySelector<HTMLElement>(".library-route-title h1")?.focus({ preventScroll: true });
    }
  }, [directoryPage, storageState]);

  const library = formalSimulationEntry && !showDemo && activeView === "library";
  const account = storageState === "account-error" || storageState === "account-retry";
  const retrying = storageState === "account-retry" || storageState === "read-retry";

  const retryAccountRecovery = () => {
    setStorageState("account-retry");
    setAliasRecoveryAttempt(value => value + 1);
  };

  let blockingView: ReactNode = null;
  if (storageState !== "ready" && !directoryPage) {
    if (account || storageState === "error" || storageState === "read-retry") {
      blockingView = (
        <WorkspaceRecovery
          kind={account ? "account" : "storage"}
          library={library}
          message={account ? aliasRecoveryError ?? "暂时无法读取账户映射。" : storageError ?? "暂时无法读取交易数据。"}
          retrying={retrying}
          onRetry={() => {
            focusRecoveredLibrary.current = library;
            if (account) {
              retryAccountRecovery();
            } else {
              setStorageState("read-retry");
              setBootstrapAttempt({});
            }
          }}
          onCancel={() => {
            bootstrapController.current?.abort();
            focusRecoveredLibrary.current = false;
            setStorageState(account ? "account-error" : "error");
          }}
          onReadFull={!account && ensureFull
            ? () => { void ensureFull().catch(() => undefined); }
            : undefined}
        />
      );
    } else if (storageState === "loading") {
      blockingView = renderInitialConnecting(library, activeView);
    } else {
      blockingView = renderWorkspaceConnecting(library,
        <section className="review-workspace review-workspace-loading" aria-busy={true} aria-label="SQLite 存储状态">
          <strong>正在迁移浏览器交易数据</strong>
          <span>首次升级会将现有浏览器数据安全迁移到 SQLite。</span>
        </section>,
      );
    }
  }

  let aliasNotice: ReactNode = null;
  if (!directoryPage && aliasRecoveryState === "loading" && !showDemo) {
    aliasNotice = <p role="status" className="navigation-notice">正在恢复账户范围…</p>;
  } else if (!directoryPage && aliasRecoveryState === "error" && !showDemo && aliasRecoveryError) {
    aliasNotice = (
      <p role="alert" className="navigation-notice">
        账户范围恢复失败：{aliasRecoveryError}
        <button type="button" onClick={retryAccountRecovery}>重试账户范围恢复</button>
      </p>
    );
  }

  return { blockingView, aliasNotice };
}
