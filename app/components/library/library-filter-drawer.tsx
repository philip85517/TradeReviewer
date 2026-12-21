"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import {
  buildLibraryFilterOptions,
  normalizeBrokerIds,
  type LibraryFilterOption,
  type LibraryFilterOptions,
} from "./library-filter-options";
import styles from "./library-filter-drawer.module.css";

export type LibraryFilterDrawerProps = {
  value: TradeLibraryBrowseState;
  entries: TradeLibraryEntry[];
  /** Reuse the parent scope's memoized options when available. */
  options?: LibraryFilterOptions;
  /** Resolve run choices against draft accounts before applying either field. */
  runsForAccounts?: (accounts: readonly string[]) => readonly LibraryFilterOption[];
  /** Keep the draft mounted while the non-modal surface is collapsed. */
  open?: boolean;
  /** The advanced-filter trigger used as the fixed-position anchor. */
  triggerRef?: RefObject<HTMLElement | null>;
  onApply: (patch: Partial<TradeLibraryBrowseState>) => void;
  onClose: () => void;
};

type DrawerDraft = Pick<
  TradeLibraryBrowseState,
  | "brokers"
  | "accounts"
  | "year"
  | "closeDateFrom"
  | "closeDateTo"
  | "simulationRunId"
  | "positionStatus"
  | "dataStatus"
  | "tag"
>;

function draftFrom(value: TradeLibraryBrowseState): DrawerDraft {
  return {
    brokers: normalizeBrokerIds(value.brokers),
    accounts: [...value.accounts],
    year: value.year,
    closeDateFrom: value.closeDateFrom ?? null,
    closeDateTo: value.closeDateTo ?? null,
    simulationRunId: value.simulationRunId,
    positionStatus: value.positionStatus,
    dataStatus: value.dataStatus,
    tag: value.tag,
  };
}

function toggle(values: readonly string[], id: string): string[] {
  return values.includes(id)
    ? values.filter((value) => value !== id)
    : [...values, id];
}

function selectedSummary(
  options: readonly LibraryFilterOption[],
  selected: readonly string[],
  emptyLabel: string,
) {
  if (selected.length === 0) return emptyLabel;
  const labels = selected
    .map((id) => options.find((option) => option.id === id)?.label ?? id)
    .filter(Boolean);
  return labels.length <= 2
    ? labels.join("、")
    : `${labels.slice(0, 2).join("、")} 等 ${labels.length} 项`;
}

export function LibraryFilterDrawer({
  value,
  entries,
  options: providedOptions,
  runsForAccounts,
  open = true,
  triggerRef,
  onApply,
  onClose,
}: LibraryFilterDrawerProps) {
  const options = useMemo(
    () => providedOptions ?? buildLibraryFilterOptions(entries),
    [entries, providedOptions],
  );
  const [draft, setDraft] = useState<DrawerDraft>(() => draftFrom(value));
  const drawerRef = useRef<HTMLElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  // A refresh can create equivalent array instances. Search, sorting and quotes
  // do not change the scope that owns this local edit.
  const appliedKey = JSON.stringify([value.market, value.tradeNature, value.account, draftFrom(value)]);
  const [previousKey, setPreviousKey] = useState(appliedKey);
  const simulationRuns = useMemo(
    () => runsForAccounts?.(draft.accounts) ?? options.simulationRuns,
    [draft.accounts, options.simulationRuns, runsForAccounts],
  );
  if (appliedKey !== previousKey) {
    setPreviousKey(appliedKey);
    setDraft(draftFrom(value));
  } else if (runsForAccounts && draft.simulationRunId !== "all" &&
    !simulationRuns.some(run => run.id === draft.simulationRunId)) {
    // An invalidated run stays cleared even if the draft later broadens again.
    setDraft({ ...draft, simulationRunId: "all" });
  }
  const showSimulationRuns = value.tradeNature === "simulation" ||
    (value.tradeNature === "all" && simulationRuns.length > 0);
  const live = value.tradeNature === "live";
  const { closeDateFrom: from, closeDateTo: to } = draft;
  // Live URLs carry an inclusive pair. A half range would disappear on reload.
  const dateError = !live || (!from && !to) ? ""
    : !from || !to ? "请填写完整的起止日期，或清空两项。"
    : from.length !== 10 || to.length !== 10 ? "请填写四位数年份。"
    : from > to ? "平仓开始日期不能晚于结束日期。" : "";

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = (event?: Event) => {
      if (event?.target instanceof Node && drawerRef.current?.contains(event.target)) return;
      const anchor = triggerRef?.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const margin = 16;
      const gap = 8;
      const width = drawerRef.current?.getBoundingClientRect().width ?? 320;
      const left = Math.min(
        Math.max(margin, rect.left),
        Math.max(margin, window.innerWidth - width - margin),
      );
      // Keep the panel anchored below the trigger. The bounded maxHeight lets
      // the internal content scroll when the trigger is near the viewport edge.
      const top = Math.max(margin, rect.bottom + gap);
      const next = {
        left,
        top,
        maxHeight: Math.min(640, Math.max(1, window.innerHeight - top - margin)),
      };
      setPosition(current => current && current.left === next.left && current.top === next.top && current.maxHeight === next.maxHeight
        ? current
        : next);
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, triggerRef]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      const shouldRestoreTrigger = drawerRef.current?.contains(document.activeElement);
      onClose();
      if (shouldRestoreTrigger) triggerRef?.current?.focus({ preventScroll: true });
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (drawerRef.current?.contains(target) || triggerRef?.current?.contains(target)) return;
      onClose();
      // A click on an inert page area may leave focus on body. Do not steal
      // focus from a real target, but keep keyboard entry discoverable.
      window.setTimeout(() => {
        if (document.activeElement === document.body) triggerRef?.current?.focus({ preventScroll: true });
      }, 0);
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Node && !drawerRef.current?.contains(target) &&
          !triggerRef?.current?.contains(target)) onClose();
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose, open, triggerRef]);

  const update = <K extends keyof DrawerDraft>(key: K, next: DrawerDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: next }));
  };

  const clearDraft = () => setDraft({
    brokers: [],
    accounts: [],
    year: "all",
    closeDateFrom: null,
    closeDateTo: null,
    simulationRunId: "all",
    positionStatus: "all",
    dataStatus: "all",
    tag: "all",
  });

  const cancel = () => {
    setDraft(draftFrom(value));
    onClose();
    triggerRef?.current?.focus({ preventScroll: true });
  };

  const closePreservingDraft = () => {
    onClose();
    triggerRef?.current?.focus({ preventScroll: true });
  };

  const apply = () => {
    onApply({
      brokers: [...draft.brokers],
      accounts: [...draft.accounts],
      account: draft.accounts.length === 1 ? draft.accounts[0] : "all",
      year: draft.year,
      ...(live ? { closeDateFrom: from, closeDateTo: to } : {}),
      simulationRunId: draft.simulationRunId,
      positionStatus: draft.positionStatus,
      dataStatus: draft.dataStatus,
      tag: draft.tag,
    });
    onClose();
    triggerRef?.current?.focus({ preventScroll: true });
  };

  return (
    <aside
      ref={drawerRef}
      className={styles.drawer}
      hidden={!open}
      inert={!open}
      role="dialog"
      aria-hidden={!open || undefined}
      aria-labelledby="library-filter-drawer-title"
      style={position ? {
        left: position.left,
        top: position.top,
        maxHeight: position.maxHeight,
      } : undefined}
    >
      <header className={styles.header}>
        <div>
          <h2 id="library-filter-drawer-title">高级筛选</h2>
          <p>关闭保留草稿，取消放弃修改。</p>
        </div>
        <button type="button" className={styles.closeButton} aria-label="关闭高级筛选" onClick={closePreservingDraft}>×</button>
      </header>

      <div className={styles.content}>
        {live && <fieldset className={styles.section}>
          <legend>平仓日期</legend>
          <div className={styles.dateRange}>
            <label className={styles.field}>
              <span>开始日期</span>
              <input type="date" aria-label="平仓开始日期" value={from ?? ""}
                onChange={event => update("closeDateFrom", event.target.value || null)} />
            </label>
            <label className={styles.field}>
              <span>结束日期</span>
              <input type="date" aria-label="平仓结束日期" value={to ?? ""}
                onChange={event => update("closeDateTo", event.target.value || null)} />
            </label>
          </div>
          <p className={styles.dateHint} role="status" data-error={!!dateError}>
            {dateError || "指定范围后仅显示已平仓回合，含起止日。"}
          </p>
        </fieldset>}
        <fieldset className={styles.section}>
          <legend>来源平台</legend>
          <details open>
            <summary>{selectedSummary(options.brokers, draft.brokers, "未限定来源平台")}</summary>
            <div className={styles.checkList} role="group" aria-label="来源平台选项">
              {options.brokers.map((option) => (
                <label key={option.id} className={styles.checkItem}>
                  <input
                    type="checkbox"
                    aria-label={option.label}
                    checked={draft.brokers.includes(option.id)}
                    onChange={() => update("brokers", toggle(draft.brokers, option.id))}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
              {options.brokers.length === 0 && <p className={styles.summary}>当前范围没有来源平台选项。</p>}
            </div>
          </details>
        </fieldset>

        <fieldset className={styles.section}>
          <legend>账户</legend>
          <details open>
            <summary>{selectedSummary(options.accounts, draft.accounts, "未限定账户")}</summary>
            <div className={styles.checkList} role="group" aria-label="账户">
              {options.accounts.map((option) => (
                <label key={option.id} className={styles.checkItem}>
                  <input
                    type="checkbox"
                    aria-label={option.label}
                    checked={draft.accounts.includes(option.id)}
                    onChange={() => update("accounts", toggle(draft.accounts, option.id))}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
              {options.accounts.length === 0 && <p className={styles.summary}>当前范围没有账户选项。</p>}
            </div>
          </details>
        </fieldset>

        <label className={styles.field}>
          <span>{live ? "成交年份" : "年份"}</span>
          <select aria-label="年份" value={draft.year} onChange={(event) => update("year", event.target.value)}>
            <option value="all">全部年份</option>
            {options.years.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>

        {showSimulationRuns && simulationRuns.length > 0 && <label className={styles.field}>
          <span>模拟运行</span>
          <select aria-label="模拟运行" value={draft.simulationRunId} onChange={(event) => update("simulationRunId", event.target.value)}>
            <option value="all">{runsForAccounts ? "未指定运行" : "全部模拟运行"}</option>
            {simulationRuns.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>}

        <details className={styles.section}>
          <summary>其他条件</summary>
          <div>
            <label className={styles.field}>
              <span>持仓状态</span>
              <select aria-label="持仓状态" value={draft.positionStatus} onChange={(event) => update("positionStatus", event.target.value)}>
                {options.positionStatuses.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span>行情状态</span>
              <select aria-label="行情状态" value={draft.dataStatus} onChange={(event) => update("dataStatus", event.target.value)}>
                {options.dataStatuses.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            {options.tags.length > 0 && <label className={styles.field}>
              <span>复盘标签</span>
              <select aria-label="复盘标签" value={draft.tag} onChange={(event) => update("tag", event.target.value)}>
                <option value="all">全部标签</option>
                {options.tags.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>}
          </div>
        </details>
      </div>

      <footer className={styles.actions}>
        <button type="button" className={styles.clearButton} onClick={clearDraft}>清除高级条件</button>
        <button type="button" className={styles.cancelButton} onClick={cancel}>取消</button>
        <button type="button" className={styles.applyButton} disabled={!!dateError} onClick={apply}>应用筛选</button>
      </footer>
    </aside>
  );
}
