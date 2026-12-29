"use client";
import { type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import Decimal from "decimal.js";
import { packageKinds, packageLabels, type Catalog, type Method } from "../../lib/contracts/strategy-catalog";
import {
  allocation,
  type Draft,
  type Allocation,
  type Preview,
} from "../../lib/contracts/strategy-experiments";
import { sampleWindow } from "../../lib/contracts/strategy-window";
import { fieldIndex, type FieldTarget } from "./experiment-field";
import { useCoverage } from "./experiment-coverage";
import { trapDialogTab } from "./dialog-focus";
import { type GroupEntry, useGroupSelect } from "./group-select";
import { useResizeFocus } from "./use-resize-focus";
import "./experiment-setup.css";

type Props = {
  draft: Draft;
  catalog: Catalog;
  preview?: Preview;
  busy: boolean;
  error: string;
  change: (draft: Draft) => void;
  leave: () => void;
  save: () => void;
  compose: () => void;
  preflight: () => void;
  confirm: (selected?: Allocation) => void;
  resumeField?: FieldTarget;
  resumeSavedField?: Ref<() => boolean>;
  onFieldEdit?: (target: FieldTarget) => void;
  retryConfirm?: boolean;
  retrySave?: boolean;
  conflict?: { saved?: Draft; unavailable?: boolean; keep: () => void; read: () => void; saveCopy?: () => void };
  addedMethod?: Pick<Method, "id" | "version">;
};
type Edit = (patch: Partial<Draft>) => void;
const steps = ["设置起点", "选择策略", "预览组合", "确认创建"];
const terms = { "1w": "1 周", "1m": "1 个月", "3m": "3 个月", "6m": "半年", "12m": "1 年" };
const fields = { cash: "本金（元）", fee: "费率（%）", tax: "卖出税率（%）", slippage: "滑点（%）" };
const amounts = Object.keys(fields) as (keyof typeof fields)[];
const costs = ["fee", "tax", "slippage"] as const;
const keyOf = (m: Pick<Method, "id" | "version">) => m.id + "@" + m.version;
const summary = (m: Method) =>
  packageKinds.map((k) => packageLabels[k] + " v" + m.slots[k].version).join(" · ");
const title = (m: Method) => m.name + " v" + m.version;
const visibleTitle = (m: Method) => title(m).replace(/\s+/g, " ");
const longName = (m?: Method) => (m && m.name.length > 10) || undefined;
const rule = (m: Method) =>
  (m.rebalance === "daily" ? "每日再平衡" : "初选持有") + " · " + m.quantity + " 股";
function packageVersions(m: Method) {
  const version = m.slots.screen.version;
  return packageKinds.every((k) => m.slots[k].version === version) ? "三包均为 v" + version : summary(m);
}

// Group only the integer digits. The input and the saved draft keep the exact string.
function amountDisplay(value: string, cash: boolean) {
  if (!cash) return /^\d{1,2}(?:\.\d{1,8})?$/.test(value) ? value : undefined;
  if (!/^\d{1,14}(?:\.\d{1,8})?$/.test(value)) return;
  return value.replace(/^\d+/, (integer) => integer.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
}

function checkGroup(g: Allocation, method: Method | undefined, catalog: Catalog) {
  const unavailable = availability(method, catalog);
  if (unavailable) return { message: unavailable, field: undefined };
  const missing = amounts.filter((k) => !g[k].trim());
  if (missing.length)
    return { field: missing[0], message: "待填：" + missing.map((k) => fields[k].split("（")[0]).join("、") };
  if (!amountDisplay(g.cash, true) || new Decimal(g.cash).lte(0))
    return { field: "cash", message: "本金须为正数，整数最多 14 位，小数最多 8 位。" };
  const invalid = costs.find((k) => !amountDisplay(g[k], false));
  if (invalid)
    return { field: invalid, message: "费率、税率和滑点须在 0% 至 100% 之间（不含 100%），最多 8 位小数。" };
  if (new Decimal(g.fee).plus(g.tax).gte(100))
    return { field: "fee", message: "费率与税率之和须小于 100%。" };
}

function matchReason(m: Method, query: string) {
  if (!query || title(m).toLowerCase().includes(query)) return "";
  if (m.id.toLowerCase().includes(query)) return "策略 ID · " + m.id;
  const kind = packageKinds.find((k) => m.packages[k].name.toLowerCase().includes(query));
  if (kind) return packageLabels[kind] + " · " + m.packages[kind].name;
  const start = m.description.toLowerCase().indexOf(query);
  if (start < 0) return "跨字段匹配 · " + query;
  const end = start + query.length + 12;
  return "说明 · " + (start > 12 ? "…" : "") + m.description.slice(Math.max(0, start - 12), end) +
    (end < m.description.length ? "…" : "");
}

function availability(m: Method | undefined, catalog: Catalog) {
  if (!m) return "策略版本不存在，请移除后重新选择。";
  for (const k of packageKinds) {
    const pkg = catalog.packages.find((p) => p.id === m.slots[k].id);
    if (!pkg) return packageLabels[k] + "包缺失，请更换策略。";
    if (pkg.archived) return pkg.name + "已归档，请恢复或更换策略。";
    if (m.packages[k].market !== "CN-SH" || m.packages[k].compatibility !== "sample-v1")
      return pkg.name + "不适用上海市场样本。";
  }
  return "";
}

function rangeFor(date: string, time: string, term: Draft["term"], timeZone: Draft["timeZone"]) {
  if (!date || !time) return { problem: "请选择起点日期和时间。" };
  try {
    const window = sampleWindow({ date, time, term, timeZone });
    return { window, problem: !window.dates.length ? "起点后没有完整交易日，请提前起点。" : "" };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : "历史区间不可用，请重新选择起点。" };
  }
}

function Start({ draft: d, edit, range }: { draft: Draft; edit: Edit; range: ReturnType<typeof rangeFor> }) {
  const w = range.window;
  const resetRange = (patch: Partial<Draft>) =>
    edit({ ...patch, allowPartial: false, coverageToken: undefined });
  return (
    <>
      <div className="ew-fields">
        <label>
          起点日期
          <input type="date" value={d.date} onChange={(e) => resetRange({ date: e.target.value })} />
        </label>
        <label>
          起点时间
          <input type="time" value={d.time} onChange={(e) => resetRange({ time: e.target.value })} />
        </label>
        <label>
          业务时区
          <select
            value={d.timeZone ?? "Asia/Shanghai"}
            onChange={(e) => resetRange({ timeZone: e.target.value === "UTC" ? "UTC" : "Asia/Shanghai" })}
          >
            <option value="Asia/Shanghai">Asia/Shanghai</option>
            <option value="UTC">UTC</option>
          </select>
        </label>
        <label>
          运行期限
          <select value={d.term} onChange={(e) => resetRange({ term: e.target.value as Draft["term"] })}>
            {Object.entries(terms).map(([id, label]) => (
              <option value={id} key={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ew-pair">
        <section className="ew-box">
          <h3>区间口径 · 上海时间</h3>
          <p>盘中和休市日只取已收盘的日线。未结束的周线不参与计算。</p>
          {w && (
            <dl aria-live="polite">
              <div>
                <dt>起点可用日线截止</dt>
                <dd>{w.start} 15:00</dd>
              </div>
              <div>
                <dt>名义结束</dt>
                <dd>{w.nominalEnd}</dd>
              </div>
              <div>
                <dt>实际结束（最后完整交易日）</dt>
                <dd>{w.actualEnd}</dd>
              </div>
              <div>
                <dt>首个执行日</dt>
                <dd>
                  {w.dates[0] ?? "—"} · 共 {w.dates.length} 个交易日
                </dd>
              </div>
            </dl>
          )}
          {w?.partial && w.dates.length > 0 && (
            <label className="ew-check">
              <input
                type="checkbox"
                checked={d.allowPartial}
                onChange={(e) => edit({ allowPartial: e.target.checked })}
              />
              使用部分区间，截止 {w.actualEnd}
            </label>
          )}
          <label className="ew-check">
            <input type="checkbox" checked={d.blind} onChange={(e) => edit({ blind: e.target.checked })} />
            历史盲看 · 隐藏后续行情、财报、统计与成交
          </label>
        </section>
        <section className="ew-box">
          <h3>市场与数据范围</h3>
          <p>上海交易日历样本覆盖 2023-12-01 至 2025-06-30，仅按周一至周五模拟。</p>
          <label>
            市场
            <select
              value={d.market}
              onChange={(e) => edit({ market: e.target.value, coverageToken: undefined })}
            >
              <option value="CN-SH">上海市场 · CN-SH</option>
              <option value="CN-SZ">深圳市场 · 暂无样本</option>
            </select>
          </label>
          <label>
            标的池
            <select
              value={d.universe}
              onChange={(e) => edit({ universe: e.target.value, coverageToken: undefined })}
            >
              <option value="sample">合成样本 · 股票 A、B</option>
              <option value="sample-gaps">合成样本 · A、B、C（预热缺口）</option>
              <option value="trades">已导入交易 · 事后集合</option>
              <option value="watchlist">自选集合 · 未接入</option>
              <option value="historical">历史证券池 · 未接入</option>
            </select>
          </label>
          <label>
            实验名称
            <input
              maxLength={80}
              value={d.name}
              placeholder="为这次实验命名"
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
        </section>
      </div>
    </>
  );
}

function Details({ method: m, locked = false }: { method: Method; locked?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-label={(locked ? "查看锁定版本" : "详情") + " · " + title(m)}
        onClick={() => dialog.current?.showModal()}
      >
        {locked ? "查看锁定版本" : "详情"}
      </button>
      <dialog className="st-editor ew-dialog" ref={dialog} aria-label={title(m)} onKeyDown={trapDialogTab}>
        <h2>{title(m)}</h2>
        <p>{m.description}</p>
        <p>
          {m.id} · {rule(m)}
        </p>
        {packageKinds.map((k) => {
          const p = m.packages[k];
          const slot = m.slots[k];
          return (
            <section key={k}>
              <h3>
                {packageLabels[k]} · {p.name} v{slot.version}
              </h3>
              <p>
                {p.id} · {p.market} · {slot.preset}
              </p>
              <strong>
                {p.parameter} {slot.value}
                {p.unit}
              </strong>
              <p>{p.description}</p>
              <p>预热 · {p.warmup}</p>
            </section>
          );
        })}
        <button type="button" onClick={() => dialog.current?.close()}>
          关闭详情
        </button>
      </dialog>
    </>
  );
}

function useFilters() {
  const [latest, setLatest] = useState(false);
  const [include, setInclude] = useState(false);
  return { latest, setLatest, include, setInclude };
}

function matchesKey(e: KeyboardEvent<HTMLElement>, key: string, modifier?: "primary" | "shift" | "alt") {
  return (
    e.key === key &&
    !e.nativeEvent.isComposing &&
    e.keyCode !== 229 &&
    !e.repeat &&
    (modifier === "primary" ? e.ctrlKey !== e.metaKey : !e.ctrlKey && !e.metaKey) &&
    e.shiftKey === (modifier === "shift") &&
    e.altKey === (modifier === "alt")
  );
}

function ambiguousTitle(method: Method, catalog: Catalog) {
  return catalog.methods.some((m) => m.id !== method.id && visibleTitle(m) === visibleTitle(method));
}

function titleFor(group: Allocation, catalog: Catalog) {
  const method = catalog.methods.find((m) => keyOf(m) === keyOf(group));
  if (!method) return keyOf(group);
  return ambiguousTitle(method, catalog) ? title(method) + " · ID " + method.id : title(method);
}

type FundFocus = { draftId: string; key: string; field: keyof typeof fields };
type RememberFund = (group: Allocation, field: keyof typeof fields) => void;
type FundEdit = FieldTarget & { start?: number; end?: number };

function Selection({
  focusedFund,
  resumeField,
  resumeSavedField,
  rememberFund,
  recordEdit,
  recovery,
  draft: d,
  catalog,
  edit,
  compose,
  selected,
  issues,
  addedMethod,
  filters,
  focusExit,
  focusSave,
  focusPreview,
  heading,
  actions,
}: {
  focusedFund?: FundFocus;
  resumeField?: FieldTarget;
  resumeSavedField?: Ref<() => boolean>;
  rememberFund: RememberFund;
  recordEdit: RememberFund;
  recovery?: { index: number; field: FundFocus["field"]; notice: ReactNode };
  heading: ReactNode;
  actions: ReactNode;
  draft: Draft;
  catalog: Catalog;
  edit: Edit;
  compose: () => void;
  selected: (Method | undefined)[];
  issues: ReturnType<typeof checkGroup>[];
  addedMethod?: Props["addedMethod"];
  filters: ReturnType<typeof useFilters>;
  focusExit: (returnTo: HTMLButtonElement | null) => void;
  focusSave: () => void;
  focusPreview: (funds: HTMLElement | null) => void;
}) {
  const { latest, setLatest, include, setInclude } = filters;

  const versions = new Map<string, number>();
  catalog.methods.forEach((m) => versions.set(m.id, Math.max(versions.get(m.id) ?? 0, m.version)));
  const query = d.query.trim().toLowerCase();
  const filtered = catalog.methods.filter(
    (m) =>
      (!latest || versions.get(m.id) === m.version) &&
      (include ||
        !packageKinds.some((k) => catalog.packages.some((p) => p.id === m.slots[k].id && p.archived))) &&
      [title(m), m.id, m.description, ...packageKinds.map((k) => m.packages[k].name)]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  const rows = filtered.map((m) => {
    const index = d.groups.findIndex((g) => keyOf(g) === keyOf(m));
    return { m, index, group: d.groups[index], problem: availability(m, catalog) };
  });
  // Keep removed rows in their original slots, but always use live values for surviving groups.
  const [removed, setRemoved] = useState<{ group: Allocation; slot: number; index: number; inline: boolean }[]>([]);
  const latestRemoval = removed.at(-1);
  // Visible numbering at removal can differ from the slot used to restore several rows.
  const successor = latestRemoval && d.groups[latestRemoval.index];
  const removalId = useId();
  const saveShortcut = !!d.groups.length && (
    <button type="button" className="ew-skip" onClick={focusSave}>
      跳至草稿保存
    </button>
  );
  const undo = useRef<HTMLButtonElement>(null);
  // Tab may cross every other amount on the way to Remove. Only edits choose the undo field.
  const lastEdits = useRef(new Map<string, FundEdit>());
  const pendingFocus = useRef<number | FundEdit | "undo" | null>(null);
  const remove = (group: Allocation, index: number, inline = false) => {
    if (inline) pendingFocus.current = "undo";
    let slot = index;
    for (const item of [...removed].sort((a, b) => a.slot - b.slot)) {
      if (item.slot <= slot) slot++;
    }
    setRemoved([...removed, { group, slot, index, inline }]);
    edit({ groups: d.groups.filter((item) => item !== group) });
  };
  const restore = (item: (typeof removed)[number], focus: boolean | "edit") => {
    if (d.groups.length >= 32 || d.groups.some((g) => keyOf(g) === keyOf(item.group))) return;
    const index = item.slot - removed.filter((other) => other.slot < item.slot).length;
    if (focus === "edit") {
      const key = keyOf(item.group);
      pendingFocus.current = lastEdits.current.get(key) ??
        (resumeField && keyOf(resumeField) === key ? resumeField : index);
    } else if (focus) pendingFocus.current = index;
    setRemoved(removed.filter((other) => other !== item));
    edit({ groups: [...d.groups.slice(0, index), item.group, ...d.groups.slice(index)] });
  };
  const selectMethod = (method: Method, focus: boolean) => {
    const previous = removed.find((item) => keyOf(item.group) === keyOf(method));
    if (previous) return restore(previous, focus);
    if (focus) pendingFocus.current = d.groups.length;
    edit({ groups: [...d.groups, allocation(method)] });
  };
  const search = useRef<HTMLInputElement>(null);
  const funds = useRef<HTMLElement>(null);
  const [fundControl, setFundControl] = useState<{ key: string; element: HTMLElement } | null>(null);
  const linkedRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = linkedRow.current;
    const list = row?.parentElement;
    if (!row || !list || !fundControl) return;
    const control = fundControl.element;
    // Wait for locator, return or resize to finish positioning the field on the page.
    let frame: number;
    const reveal = () => {
      if (document.activeElement !== control || list.scrollHeight <= list.clientHeight) return;
      const field = control.getBoundingClientRect();
      if (field.bottom <= 0 || field.top >= window.innerHeight) return;
      const item = row.getBoundingClientRect();
      const top = list.getBoundingClientRect().top + list.clientTop;
      const offset = field.top + (field.height - item.height) / 2 - top;
      const target = Math.max(0, Math.min(offset, list.clientHeight - item.height));
      // The browser clamps scrollTop at either end. Never move the page or follow typing/scroll.
      list.scrollTop += item.top - top - target;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    };
    frame = requestAnimationFrame(reveal);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
    };
  }, [fundControl]);
  const firstChoice = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState<GroupEntry>();
  const groupSelect = useGroupSelect(setEntry);
  const entryHint = useId();
  const locator = useRef<HTMLSelectElement>(null);
  const editingHint = useId();
  const locatorHint = useId();
  const [manualKey, setManualKey] = useState<string>();
  const [firstTarget] = useState(() => {
    // Match the panel's first blank field on reopen without tracking later edits.
    const missing = d.groups.find((group) => amounts.some((field) => !group[field].trim()));
    return missing ? keyOf(missing) : "";
  });
  const resumeIndex = resumeField ? fieldIndex(d, resumeField) : -1;
  const focusEdit = (edit: FundEdit) => {
    const card = funds.current?.querySelectorAll<HTMLElement>(".ew-funds")[fieldIndex(d, edit)];
    const input = card?.querySelector<HTMLInputElement>(`input[name="${edit.field}"]`);
    if (!card || !input) return false;
    input.focus({ preventScroll: true });
    input.setSelectionRange(edit.start ?? input.value.length, edit.end ?? input.value.length);
    const target = card.getBoundingClientRect().height + 16 <= window.innerHeight ? card : input;
    target.scrollIntoView?.({ block: "center", inline: "nearest" });
    return true;
  };
  const resume = () => !!resumeField && focusEdit(resumeField);
  useImperativeHandle(resumeSavedField, () => resume);
  const canLocate = d.groups.length >= 4;
  // Keep a removed target for undo, but show and use the first live option while absent.
  const targetKey = manualKey ?? focusedFund?.key ?? firstTarget;
  const editingIndex = d.groups.findIndex((group) => keyOf(group) === focusedFund?.key);
  const targetIndex = Math.max(0, d.groups.findIndex((group) => keyOf(group) === targetKey));
  const differentTarget = editingIndex >= 0 && editingIndex !== targetIndex;
  const focusLocator = (group: Allocation) => {
    setManualKey(keyOf(group));
    locator.current?.focus({ preventScroll: true });
    locator.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  };
  const focusCash = (index: number) =>
    funds.current?.querySelectorAll<HTMLInputElement>('[name="cash"]')[index]?.focus();
  const fillCosts = () => {
    const groups = d.groups.map((group) => {
      const next = { ...group };
      for (const key of costs) if (!next[key].trim()) next[key] = "0";
      return next;
    });
    edit({ groups });
    focusCash(Math.max(0, groups.findIndex((g) => !g.cash.trim())));
  };
  const limitId = d.groups.length >= 32 ? "ew-selection-limit" : undefined;
  const locatePreview = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!d.groups.length || !matchesKey(e, "Enter", "primary")) return false;
    e.preventDefault();
    focusPreview(funds.current);
    return true;
  };
  const focusSearch = () => {
    search.current?.focus();
    search.current?.select();
  };
  const candidate = limitId ? undefined : rows.find(({ group, problem }) => !group && !problem);
  // Reflow can put another action or blank space under the second press of a double click.
  const quickClick = useRef<{ clientX: number; clientY: number } | null>(null);
  const selection = useResizeFocus();
  useEffect(() => {
    const root = selection.current;
    if (!root) return;
    const page = root.closest<HTMLElement>(".st-workbench") ?? root;
    const guard = (e: MouseEvent) => {
      const first = quickClick.current;
      if (!first) return;
      if (e.detail < 2 || e.button !== 0 || Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > 4) {
        quickClick.current = null;
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    page.addEventListener("mousedown", guard, true);
    page.addEventListener("click", guard, true);
    return () => {
      page.removeEventListener("mousedown", guard, true);
      page.removeEventListener("click", guard, true);
    };
  }, [selection]);
  const quickAdd = candidate && !ambiguousTitle(candidate.m, catalog) ? candidate.m : undefined;
  const restoring = quickAdd && removed.some(({ group }) => keyOf(group) === keyOf(quickAdd));
  const sharedUndo = quickAdd && latestRemoval && keyOf(quickAdd) === keyOf(latestRemoval.group);
  // The same undo button also serves as the quick action between slippage and locate.
  const lastSlip = useRef<HTMLInputElement>(null);
  const locateButton = useRef<HTMLButtonElement>(null);
  const fromQuick = useRef(false);
  const fromRemoval = useRef(false);
  const tabToUndo = (e: KeyboardEvent<HTMLElement>, backward: boolean) => {
    if (!sharedUndo || !matchesKey(e, "Tab", backward ? "shift" : undefined)) return;
    e.preventDefault();
    fromQuick.current = true;
    undo.current?.focus();
  };
  const focusChoice = () => firstChoice.current?.focus();
  const continueSelection = d.groups.length > 0 && !limitId && (
    <div className="ew-funding-tail">
      {quickAdd && !sharedUndo && (
        <button
          type="button"
          className="ew-quick-add"
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !matchesKey(e, e.key)) e.preventDefault();
          }}
          onClick={(e) => {
            if (e.detail) quickClick.current = { clientX: e.clientX, clientY: e.clientY };
            selectMethod(quickAdd, true);
          }}
        >
          {restoring ? "恢复 " : "＋ 加入 "}{title(quickAdd)}
        </button>
      )}
      <button
        type="button"
        className="ew-continue"
        ref={locateButton}
        onKeyDown={(e) => tabToUndo(e, true)}
        onClick={candidate ? focusChoice : focusSearch}
      >
        {candidate ? "定位首个可选策略" : "返回搜索策略"}
      </button>
    </div>
  );
  // Only membership changes should consume pending focus. Resolve the saved
  // identity against the latest draft without reacting to ordinary typing.
  const restorePendingFocus = useEffectEvent(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "undo") {
      fromRemoval.current = true;
      undo.current?.focus();
    } else if (typeof target === "number") focusCash(target);
    else if (target) focusEdit(target);
  });
  useEffect(() => {
    restorePendingFocus();
  }, [d.groups.length]);
  const feedback = latestRemoval && (
    <div key="undo" className="ew-spread ew-undo">
      <p role="status" id={removalId}>
        <strong>已移除原组合 {latestRemoval.index + 1} · {titleFor(latestRemoval.group, catalog)}</strong>
        <span>{successor
          ? `现组合 ${latestRemoval.index + 1} · ${titleFor(successor, catalog)}`
          : d.groups.length ? `现有 ${d.groups.length} 组，该位置暂无组合` : "当前未选择策略"}</span>
        {limitId ? "已达 32 组上限，请先移除一组。" : "本步撤销或重选可恢复原值。"}
      </p>
      {saveShortcut}
      <button
        type="button"
        ref={undo}
        aria-describedby={removalId}
        onBlur={() => {
          fromQuick.current = false;
          fromRemoval.current = false;
        }}
        onKeyDown={(event) => {
          if (sharedUndo && fromQuick.current &&
              (matchesKey(event, "Tab") || matchesKey(event, "Tab", "shift"))) {
            event.preventDefault();
            (event.shiftKey ? lastSlip : locateButton).current?.focus();
          } else if (latestRemoval.inline && (successor || fromRemoval.current) && matchesKey(event, "Tab")) {
            event.preventDefault();
            if (successor) focusCash(latestRemoval.index);
            else focusExit(undo.current);
          }
          if ((event.key === "Enter" || event.key === " ") && !matchesKey(event, event.key))
            event.preventDefault();
          if (matchesKey(event, "Escape")) {
            event.preventDefault();
            focusExit(undo.current);
          }
        }}
        disabled={d.groups.length >= 32}
        onClick={(e) => {
          if (e.detail) quickClick.current = { clientX: e.clientX, clientY: e.clientY };
          restore(latestRemoval, "edit");
        }}
      >
        撤销移除
      </button>
    </div>
  );
  // Keep feedback in the vacated grid cell without adding a group to the form or locator.
  const grid = d.groups.map<{ group: Allocation; index: number } | null>((group, index) => ({ group, index }));
  if (latestRemoval?.inline) grid.splice(latestRemoval.index, 0, null);
  // After the final allocation, preview or continue to search without traversing the site navigation.
  return (
    <div ref={selection} className={grid.length >= 2 ? "ew-selection ew-many" : "ew-selection"}>
      <aside className="ew-box" ref={funds} data-pair={grid.length === 2}>
        <div className="ew-funding-head">
          <h3>本次选择 · {d.groups.length} 组</h3>
          <p>
            {d.date} {d.time} · {d.timeZone ?? "Asia/Shanghai"}
          </p>
          <p>独立本金（人民币）</p>
        </div>
        <div className="ew-funding-head ew-costs">
          <div className="ew-edit-context">
            {canLocate && (
              focusedFund && editingIndex >= 0 ? (
                <button
                  type="button"
                  id={editingHint}
                  className="ew-current-field"
                  data-tone={editingIndex % 3}
                  title={`返回${fields[focusedFund.field]} · ${titleFor(d.groups[editingIndex]!, catalog)}`}
                  onClick={() => focusEdit({ ...d.groups[editingIndex]!, field: focusedFund.field })}
                >
                  编辑第 {editingIndex + 1} 组 <span aria-hidden="true">↗</span>
                </button>
              ) : <strong id={editingHint}>选择编辑组</strong>
            )}
            {resumeField && resumeIndex >= 0 && (
              <button
                type="button"
                className="ew-resume-field"
                data-tone={resumeIndex % 3}
                title={titleFor(d.groups[resumeIndex]!, catalog)}
                onClick={(event) => {
                  if (event.detail) quickClick.current = { clientX: event.clientX, clientY: event.clientY };
                  if (resume()) setManualKey(keyOf(resumeField));
                }}
              >
                上次修改 · {resumeIndex + 1} 组{fields[resumeField.field].split("（")[0]} <span aria-hidden="true">↗</span>
              </button>
            )}
            {!latestRemoval && saveShortcut}
          </div>
          {d.groups.some((g) => costs.some((key) => !g[key].trim())) ? (
            <button type="button" onClick={fillCosts}>所有组合空白费税和滑点填 0</button>
          ) : (
            <p>费税与滑点按百分数填写</p>
          )}
        </div>
        {canLocate && (
          <div className="ew-locator">
            <span id={locatorHint} className="ew-locator-hint">
              {differentTarget
                ? keyOf(d.groups[targetIndex]!) === manualKey ? "预选" : "跳至"
                : "定位组合"}
            </span>
            <select
              ref={locator}
              aria-describedby={`${editingHint} ${locatorHint} ${entryHint}`}
              aria-label="定位组合"
              value={keyOf(d.groups[targetIndex]!)}
              title={titleFor(d.groups[targetIndex]!, catalog)}
              {...groupSelect(d.groups.map((_, i) => i + 1), setManualKey)}
            >
              {d.groups.map((group, i) => (
                <option key={keyOf(group)} value={keyOf(group)}>
                  {i + 1} · {selected[i] ? title(selected[i]) : keyOf(group)}
                </option>
              ))}
            </select>
            {longName(selected[targetIndex]) && (
              <span className="ew-locator-name" aria-hidden="true">
                {targetIndex + 1} · {title(selected[targetIndex]!)}
              </span>
            )}
            <button
              type="button"
              title={`第 ${targetIndex + 1} 组 · ${titleFor(d.groups[targetIndex]!, catalog)}`}
              onClick={() => {
                focusCash(targetIndex);
                funds.current?.querySelectorAll(".ew-funds")[targetIndex]?.scrollIntoView?.({
                  block: "center", inline: "nearest",
                });
              }}
            >
              定位本金
            </button>
            <span className="ew-entry-hint" role="status" id={entryHint}>
              {entry && "missing" in entry
                ? `无第 ${entry.missing} 组，已恢复第 ${targetIndex + 1} 组，请重新输入`
                : `${entry ? `已选 ${entry.prefix}，可继续输个位` : "输入组号"} · Tab 后按 Enter 到本金`}
            </span>
          </div>
        )}
        {d.groups.length > 0 && (
          <p id="ew-fund-keys" className="ew-fund-keys">
            {canLocate && <span><kbd>Alt + Enter</kbd> 返回定位组合</span>}
            {d.groups.length > 1 && <span><kbd>Shift + Enter</kbd> 下一组本金</span>}
            <span><kbd>Ctrl / ⌘ + Enter</kbd> 候选/资金区定位缺项或预览</span>
          </p>
        )}
        {grid.map((cell) => {
          if (!cell) return feedback;
          const { group: g, index: i } = cell;
          const m = selected[i];
          const issue = issues[i];
          const problem = issue?.message;
          const local = recovery?.index === i ? recovery : undefined;
          return (
            <section
              key={keyOf(g)}
              className="ew-funds"
              onFocus={(event) => setFundControl({ key: keyOf(g), element: event.target })}
              onBlur={() => setFundControl(null)}
              data-tone={i % 3}
              aria-label={"组合 " + (i + 1)}
              data-long={longName(m)}
            >
              <strong id={"ew-group-" + i}>
                {canLocate ? (
                  <button
                    type="button"
                    className="ew-group-id"
                    tabIndex={-1}
                    title="返回定位组合（Alt + Enter）"
                    onClick={() => focusLocator(g)}
                  >
                    组合 {i + 1} <span aria-hidden="true">↑</span>
                  </button>
                ) : <span className="ew-group-id">组合 {i + 1}</span>} · {m ? title(m) : keyOf(g)}
              </strong>
              {m && (
                <p>
                  {packageVersions(m)}
                  <br />
                  {rule(m)}
                  {addedMethod && keyOf(addedMethod) === keyOf(g) && (
                    <span role="status" className="ew-added">
                      已保存并加入
                    </span>
                  )}
                </p>
              )}
              <button
                type="button"
                className="ew-remove"
                aria-label={"移除组合 " + (i + 1)}
                onClick={(e) => {
                  if (e.detail) quickClick.current = { clientX: e.clientX, clientY: e.clientY };
                  remove(g, i, true);
                }}
              >
                移除
              </button>
              <div className="ew-amounts">
                {amounts.flatMap((k) => {
                  const [integer, fraction] = amountDisplay(g[k], k === "cash")?.split(".") ?? [];
                  const label = (
                    <label key={k} data-review={local?.field === k || undefined} data-empty={!g[k].trim() || undefined}>
                      <span className="ew-field-caption">
                        <span aria-hidden="true" className="ew-field-group">{i + 1}组</span>
                        {k === "tax" ? (
                          <span className="ew-tax">卖出税率<span>（</span>%<span>）</span></span>
                        ) : fields[k]}
                      </span>
                      <span className="ew-number">
                        <input
                          name={k}
                          ref={k === "slippage" && i === d.groups.length - 1 ? lastSlip : undefined}
                          onFocus={() => canLocate && rememberFund(g, k)}
                          onBlur={({ currentTarget }) => {
                            const last = lastEdits.current.get(keyOf(g));
                            if (last?.field !== k) return;
                            last.start = currentTarget.selectionStart ?? undefined;
                            last.end = currentTarget.selectionEnd ?? undefined;
                          }}
                          aria-label={fields[k]}
                          aria-invalid={issue?.field === k || undefined}
                          aria-describedby={`ew-group-${i} ew-fund-keys${problem ? " ew-problem-" + i : ""}`}
                          inputMode="decimal"
                          onKeyDown={(e) => {
                            if (e.currentTarget === lastSlip.current) tabToUndo(e, false);
                            if (locatePreview(e)) return;
                            if (canLocate && matchesKey(e, "Enter", "alt")) {
                              e.preventDefault();
                              focusLocator(g);
                            } else if (matchesKey(e, "Escape")) {
                              e.preventDefault();
                              focusExit(undo.current);
                            } else if (d.groups.length > 1 && matchesKey(e, "Enter", "shift")) {
                              e.preventDefault();
                              focusCash((i + 1) % d.groups.length);
                            } else if (k === "slippage" && matchesKey(e, "Enter")) {
                              e.preventDefault();
                              focusSearch();
                            }
                          }}
                          maxLength={64}
                          value={g[k]}
                          placeholder="未填"
                          onChange={(e) => {
                            lastEdits.current.set(keyOf(g), { id: g.id, version: g.version, field: k });
                            recordEdit(g, k);
                            edit({
                              groups: d.groups.map((item) =>
                                item === g ? { ...item, [k]: e.target.value } : item,
                              ),
                            });
                          }}
                        />
                        {integer && (
                          <span
                            aria-hidden="true"
                            data-integer={integer}
                            data-fraction={fraction ? "." + fraction : ""}
                          />
                        )}
                      </span>
                      {k === "cash" && (
                        <span className="ew-edit-id" aria-hidden="true">{m ? title(m) : keyOf(g)}</span>
                      )}
                    </label>
                  );
                  if (local?.field !== k) return label;
                  // Keep Shift+Tab on the original field and Tab on retry without bypassing later fields.
                  return [label, (
                    <div
                      key="review"
                      className="ew-review-save"
                      onKeyDown={(e) => {
                        if (matchesKey(e, "Escape")) {
                          e.preventDefault();
                          focusExit(undo.current);
                        }
                      }}
                    >
                      {local.notice}
                    </div>
                  )];
                })}
              </div>
              {problem && <p className="ew-warning" id={"ew-problem-" + i}>{problem}</p>}
            </section>
          );
        })}
        {continueSelection}
      </aside>
      {actions}
      <div className="ew-lookup">
        {heading}
        <div className="ew-search">
          <label>
            <span>
              搜索完整策略 · {limitId ? (
                <span id={limitId} role="status" className="ew-warning">已达 32 组上限，请先移除一组。</span>
              ) : "Enter 定位首个可选项"}
            </span>
            <span>
              <input
                ref={search}
                maxLength={256}
                aria-label="搜索完整策略"
                value={d.query}
                placeholder="名称、标识或包名"
                onKeyDown={(e) => {
                  if (locatePreview(e) || !matchesKey(e, "Enter")) return;
                  e.preventDefault();
                  focusChoice();
                }}
                onChange={(e) => edit({ query: e.target.value })}
              />
              {d.query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => {
                    edit({ query: "" });
                    search.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </span>
          </label>
          <button type="button" disabled={!!limitId} aria-describedby={limitId} onClick={compose}>
            ＋ 新建策略
          </button>
          <select
            aria-label="策略版本"
            value={latest ? "latest" : "all"}
            onChange={(e) => setLatest(e.target.value === "latest")}
          >
            <option value="all">所有版本</option>
            <option value="latest">仅最新版本</option>
          </select>
          <select
            aria-label="归档状态"
            value={include ? "all" : "active"}
            onChange={(e) => setInclude(e.target.value === "all")}
          >
            <option value="active">仅未归档</option>
            <option value="all">包含已归档</option>
          </select>
        </div>
      </div>
      <div className="ew-candidates">
        <section className="ew-box">
          <h3>完整策略列表</h3>
          <p>上海市场样本 · 预览前检查历史数据与三包版本。</p>
          <div className="ew-list">
            <div className="ew-list-head">
              <span>完整策略与版本</span>
              <span>选择</span>
            </div>
            {rows.map(({ m, index, group, problem }, row) => {
              const linked = !!group && fundControl?.key === keyOf(m);
              const reason = matchReason(m, query);
              const matchId = reason ? "ew-match-" + row : undefined;
              return (
                <div
                  key={keyOf(m)}
                  className="ew-row"
                  ref={linked ? linkedRow : undefined}
                  data-linked={linked || undefined}
                  data-long={longName(m)}
                  data-tone={group ? index % 3 : undefined}
                >
                  <div>
                    <strong>{title(m)}</strong>
                    <p>{packageVersions(m)}</p>
                    {reason && <p className="ew-match" id={matchId}>{reason}</p>}
                    {problem && <p className="ew-warning">{problem}</p>}
                  </div>
                  <div className="st-actions">
                    <Details method={m} />
                    <label className="ew-check" title={group ? "取消选择" : undefined}>
                      <input
                        type="checkbox"
                        ref={candidate?.m === m ? firstChoice : undefined}
                        aria-label={(group ? "移除" : "选择") + " · " + title(m)}
                        aria-describedby={[matchId, !group && limitId].filter(Boolean).join(" ") || undefined}
                        checked={!!group}
                        onKeyDown={(e) => {
                          if (locatePreview(e)) return;
                          if (matchesKey(e, "Enter")) {
                            e.preventDefault();
                            if (group) focusCash(index);
                            else selectMethod(m, true);
                          }
                        }}
                        disabled={!group && (!!problem || !!limitId)}
                        onChange={() => {
                          if (group) return remove(group, index);
                          selectMethod(m, false);
                        }}
                      />
                      {!group && (limitId ? "已满" : "选择")}
                    </label>
                    {group && (
                      <button
                        type="button"
                        className="ew-jump"
                        aria-label={"跳至组合 " + (index + 1) + " 资金"}
                        onClick={() => focusCash(index)}
                      >
                        组合 {index + 1} ↗
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!rows.length && (
              <p className="st-hint">
                {catalog.methods.length
                  ? "没有匹配的完整策略，请调整版本、归档状态或清空搜索。"
                  : "还没有完整策略，请先新建策略。"}
              </p>
            )}
          </div>
          <p>空格勾选或取消，Enter 选中并填本金。点组号可跳转。</p>
          {d.groups.length >= 32 && <p className="ew-warning">最多选择 32 组，请先移除一组。</p>}
        </section>
      </div>
      {feedback && !latestRemoval?.inline && <div className="ew-box ew-funding-tail">{feedback}</div>}
    </div>
  );
}

function Costs({ group: g }: { group: Allocation }) {
  return (
    <p>
      本金 {amountDisplay(g.cash, true) ?? g.cash} 元 · 费率 {g.fee}% · 卖出税率 {g.tax}% · 滑点 {g.slippage}%
    </p>
  );
}

// A draft can carry 14 integer and 8 fractional digits. Keep the residual cash exact.
const PlanAmount = Decimal.clone({ precision: 40 });
const categories = ["入选", "未入选", "数据不足"] as const;

function previewScope(p: Preview) {
  const eligible = p.groups[0]!.rows.map((r) => r.symbol);
  const symbols = [...eligible, ...(p.coverage?.gaps.map((g) => g.id) ?? [])];
  const names = symbols.length <= 3 ? "（" + symbols.sort().join("、") + "）" : "";
  return `合成演示样本 ${symbols.length} 只${names} · 可评估 ${eligible.length} 只`;
}

function Plans({
  initialIndex,
  currentField,
  canFocus,
  rememberFund,
  preview: p,
  draft: d,
  focusNext,
}: {
  preview: Preview;
  draft: Draft;
  initialIndex: number;
  currentField: FundFocus["field"];
  canFocus: boolean;
  rememberFund: RememberFund;
  focusNext?: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [category, setCategory] = useState<(typeof categories)[number]>("入选");
  const groupSelect = useGroupSelect();
  const picker = useRef<HTMLSelectElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (canFocus && picker.current && !focused.current) {
      picker.current.focus({ preventScroll: true });
      focused.current = true;
    }
  }, [canFocus]);
  const chooseGroup = (i: number) => {
    // A two-digit choice resolves against the state before the first digit.
    setIndex(i);
    setCategory(i === index ? category : "入选");
    if (d.groups.length >= 4) rememberFund(d.groups[i]!, i === index ? currentField : "cash");
  };
  const { method: m, rows, cashWeight, message } = p.groups[index]!;
  const funds = d.groups[index]!;
  const gaps = p.coverage?.gaps ?? [];
  const selected = rows.filter((r) => r.quantity > 0);
  const remaining = rows.filter((r) => r.quantity === 0);
  const counts = { 入选: selected.length, 未入选: remaining.length, 数据不足: gaps.length };
  const invested = selected.reduce(
    (sum, r) => sum.plus(new PlanAmount(r.close).times(r.quantity)),
    new PlanAmount(0),
  );
  const cash = new PlanAmount(funds.cash).minus(invested);
  const labels = p.groups.map((g, i) =>
    `组合 ${i + 1} · ${title(g.method)} · 入选 ${g.rows.filter((r) => r.quantity > 0).length}/${g.rows.length + gaps.length}`,
  );
  return (
    <>
      <p>日线截止 {p.window.start} 15:00 · 上海时间 · 样本自 2023-12-01 起，预热使用最近两根完整日线。</p>
      <div className="ew-plan-groups" role="group" aria-label="预览组合">
        {p.groups.length > 6 ? (
          <>
            <span>共 {p.groups.length} 组</span>
            <select
              ref={picker}
              aria-label="切换预览组合"
              value={index}
              {...groupSelect(p.groups.map((_, i) => i + 1), (value) => chooseGroup(Number(value)))}
            >
              {p.groups.map((g, i) => (
                <option key={keyOf(g.method)} value={i}>
                  {labels[i]}
                </option>
              ))}
            </select>
            <strong>{labels[index]}</strong>
          </>
        ) : p.groups.map((g, i) => (
          <button
            type="button"
            key={keyOf(g.method)}
            aria-pressed={i === index}
            onClick={() => i !== index && chooseGroup(i)}
          >
            {labels[i]}
          </button>
        ))}
      </div>
      <section className="ew-plan" data-compact={rows.length + gaps.length <= 3} aria-label={title(m)}>
        <div className="ew-plan-info">
          <p>
            <strong>{rule(m)}</strong> · {m.packages.screen.name} {m.slots.screen.value}
            {m.packages.screen.unit} · {m.packages.entry.name} {m.slots.entry.value}
            {m.packages.entry.unit}
          </p>
          <Costs group={funds} />
        </div>
        <div className="ew-plan-filter" role="group" aria-label="候选分类">
          {categories.map((label) => (
            <button
              type="button"
              key={label}
              aria-pressed={label === category}
              onClick={() => setCategory(label)}
            >
              {label} {counts[label]}
            </button>
          ))}
          <strong>起点收盘估算 · 目标持仓 {invested.toFixed()} 元</strong>
        </div>
        <div className="ew-plan-head">
          <span>候选标的 / 原因</span>
          <span>目标仓位 / 预计金额</span>
          <span>实际持仓（T0）</span>
          <span>数据可知时间（上海）</span>
        </div>
        {counts[category] > 3 && focusNext && (
          <button type="button" className="ew-skip" onClick={focusNext}>
            跳过明细，跳至本步操作
          </button>
        )}
        <div
          className="ew-plan-rows"
          key={index + category}
          role="region"
          aria-label={category + "明细"}
          tabIndex={0}
        >
          {!counts[category] ? (
            <p>
              {category === "入选"
                ? message || "无入选标的，保留现金"
                : category === "未入选"
                  ? "没有未入选标的"
                  : "没有数据缺口"}
            </p>
          ) : category === "数据不足" ? (
            gaps.map((g) => (
              <div key={g.id} className="ew-quote">
                <div>
                  <strong>{g.id}</strong>
                  <p>{g.reason}，无法评估选股条件</p>
                </div>
                <span>已排除</span>
                <span>
                  <small>实际 </small>0%
                </span>
                <span>数据不足</span>
              </div>
            ))
          ) : (
            (category === "入选" ? selected : remaining).map((r) => {
              const [decision, ...evidence] = r.reason.split(" · ");
              return (
                <div className="ew-quote" key={r.symbol}>
                  <div>
                    <strong>
                      {r.symbol} · 收盘 {r.close} 元
                    </strong>
                    {evidence.length ? (
                      <details>
                        <summary>{decision} · 规则明细</summary>
                        <p>{evidence.join(" · ")}</p>
                      </details>
                    ) : (
                      <p>{decision}</p>
                    )}
                  </div>
                  <span>
                    <small>目标 </small>
                    {r.weight}% · {r.quantity} 股
                    <br />
                    <span>{new PlanAmount(r.close).times(r.quantity).toFixed()} 元</span>
                  </span>
                  <span>
                    <small>实际 </small>0%
                  </span>
                  <span>
                    <small>可知时间（上海） </small>
                    <time dateTime={r.publicAt}>
                      {r.publicAt.replace("T", " ").replace(/:00\+08:00$/, "")}
                    </time>
                  </span>
                </div>
              );
            })
          )}
        </div>
        <div className="ew-quote">
          <div>
            <strong>现金</strong>
            <p>{message || "起点尚无成交"}</p>
          </div>
          <span>
            <small>目标 </small>
            {cashWeight}%<br />
            <span>{cash.toFixed()} 元</span>
          </span>
          <span>
            <small>实际 </small>100%
          </span>
          <span>T0</span>
        </div>
      </section>
      <div className="ew-pair">
        <section className="ew-box">
          <h3>读懂预览</h3>
          <p>尚未成交，起点持仓为 0，现金为 100%。估算未扣交易成本。</p>
          <p>预览不创建实验。确认后仍停在起点，最早在下一可交易日开盘成交。</p>
        </section>
        <section className="ew-box">
          <h3>预览范围</h3>
          <p>
            {d.name} · {previewScope(p)} · {d.groups.length} 组独立本金
          </p>
          <p>
            上海交易日 · {p.window.start} 至 {p.window.actualEnd} ·{" "}
            {p.window.partial ? "部分区间" : "完整区间"} · {p.window.dates.length} 个交易日
          </p>
        </section>
      </div>
    </>
  );
}

function Locked({ preview: p, draft: d, current, choose, focusActions, picker }: {
  preview: Preview;
  draft: Draft;
  current: number;
  choose: (index: number) => void;
  focusActions: () => void;
  picker: Ref<HTMLSelectElement>;
}) {
  const groupSelect = useGroupSelect();
  const target = useRef<HTMLDivElement>(null);
  const many = p.groups.length >= 4;
  const selected = many ? p.groups[current]!.method : undefined;
  function locate() {
    target.current?.querySelector("button")?.focus({ preventScroll: true });
    target.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }
  return (
    <div className="ew-pair ew-locked">
      <section className="ew-box">
        <h3>完整策略与锁定版本</h3>
        <p>各组合独立运行，确认后保留三包版本与参数。</p>
        {selected && (
          <div className="ew-locator">
            <select
              ref={picker}
              aria-label="定位锁定组合"
              value={current}
              title={title(selected)}
              {...groupSelect(p.groups.map((_, i) => i + 1), (value) => choose(Number(value)))}
            >
              {p.groups.map(({ method: m }, i) => (
                <option key={keyOf(m)} value={i}>{i + 1} · {title(m)}</option>
              ))}
            </select>
            <button type="button" onClick={locate}>定位版本</button>
            <div className="ew-current-lock" role="status" aria-label="当前核对组合">
              <strong>组合 {current + 1} · {title(selected)}</strong>
              <Costs group={d.groups[current]!} />
              <p>{summary(selected)} · {rule(selected)}</p>
            </div>
            <button type="button" className="ew-to-confirm" onClick={focusActions}>前往确认区</button>
          </div>
        )}
        {many && <h3>全部组合 · {p.groups.length} 组</h3>}
        {p.groups.map(({ method: m }, index) => (
          <div key={keyOf(m)} className="ew-funds" ref={many && current === index ? target : undefined}>
            <strong>组合 {index + 1} · {title(m)}</strong>
            {many ? <p>{packageVersions(m)} · {rule(m)}</p> : (
              <>
                <p>{summary(m)}</p>
                <p>{rule(m)}</p>
              </>
            )}
            <Costs group={d.groups[index]!} />
            {many && current === index ? (
              <div className="ew-row">
                <Details method={m} locked />
                <button type="button" onClick={focusActions}>跳至确认操作</button>
              </div>
            ) : <Details method={m} locked />}
          </div>
        ))}
      </section>
      <section className="ew-box">
        <h3>时间、资金与执行假设</h3>
        <dl>
          <div>
            <dt>实验名称</dt>
            <dd>{d.name}</dd>
          </div>
          <div>
            <dt>起点</dt>
            <dd>
              {d.date} {d.time} · {d.timeZone ?? "Asia/Shanghai"}
            </dd>
          </div>
          <div>
            <dt>样本</dt>
            <dd>上海市场 · {previewScope(p)} · 人民币 · {d.blind ? "盲看" : "非盲看"}</dd>
          </div>
          <div>
            <dt>期限</dt>
            <dd>
              {terms[d.term]} · 名义结束（上海） {p.window.nominalEnd}
            </dd>
          </div>
          <div>
            <dt>{p.window.partial ? "部分区间" : "实际区间"}</dt>
            <dd>
              上海交易日 · {p.window.start} 至 {p.window.actualEnd} · {p.window.dates.length} 日
            </dd>
          </div>
        </dl>
        <p>
          样本执行模型 v1 · 每次开盘每只股票最多成交 10,000
          股。按完整日线收盘信号决策，退出优先于再平衡。下一可交易开盘按滑点模拟成交，先卖后买，每手 100 股。
        </p>
        <p>
          停牌或受涨跌停限制时可能无法成交。资金或流动性不足会缩量，当次未成交余量失效。样本不模拟精确盘中撮合。
        </p>
        <p>数据快照 · {p.snapshot}</p>
        {p.fingerprint.length > 24 ? (
          <details className="ew-signature">
            <summary>
              确认指纹 · {p.fingerprint.slice(0, 8)}…{p.fingerprint.slice(-8)}
            </summary>
            <p>{p.fingerprint}</p>
          </details>
        ) : (
          <p>确认指纹 · {p.fingerprint}</p>
        )}
      </section>
    </div>
  );
}

function setupProblem(
  d: Draft,
  range: ReturnType<typeof rangeFor>,
) {
  if (d.market !== "CN-SH") return "该市场缺少样本行情与执行模型，请选择上海市场。";
  if (d.universe === "trades") return "已导入交易属于事后集合，存在选样偏差，无法用于本次历史研究。";
  if (d.universe !== "sample" && d.universe !== "sample-gaps")
    return "尚未接入该标的池的历史成分与可知时间，请选择合成样本。";
  if (range.problem) return range.problem;
  if (range.window?.partial && !d.allowPartial)
    return "数据未覆盖名义终点，请等待补齐、更改起点或明确使用部分区间。";
  if (!d.name.trim()) return "请填写实验名称。";
  if (d.step === 1) return "";
  if (!d.groups.length) return "请至少选择一个完整策略。";
  if (d.groups.length > 32) return "最多选择 32 组。";
  return "";
}

export function ExperimentSetup({
  draft: d,
  catalog,
  preview,
  busy,
  error,
  change,
  leave,
  save,
  compose,
  preflight,
  confirm,
  resumeField,
  resumeSavedField,
  onFieldEdit,
  retryConfirm,
  retrySave,
  conflict,
  addedMethod,
}: Props) {
  const { step, date, time, term, timeZone } = d;
  const filters = useFilters();
  const range = useMemo(() => rangeFor(date, time, term, timeZone), [date, time, term, timeZone]);
  const edit: Edit = (patch) => change({ ...d, ...patch });
  const selected = d.groups.map((g) => catalog.methods.find((m) => keyOf(m) === keyOf(g)));
  const check = useCoverage(d, !range.problem);
  const coverage = preview?.coverage ?? check.data;
  const accepted = !!coverage && coverage.token === d.coverageToken;
  const setupError = setupProblem(d, range);
  const issues = step === 1 ? [] : d.groups.map((g, i) => checkGroup(g, selected[i], catalog));
  const index = issues.findIndex(Boolean);
  const issue = issues[index];
  const blocked =
    setupError ||
    (issue && `组合 ${index + 1} · ${issue.message}`) ||
    (check.active && !accepted
      ? check.error ||
        (!coverage
          ? "正在核验证券池覆盖…"
          : step === 1
            ? "请更换标的池或明确选择按剩余集合运行。"
            : "请返回设置起点，重新确认证券池覆盖。")
      : "");
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!error || busy) return;
    alert.current?.focus({ preventScroll: true });
    (alert.current?.closest(".ew-review-save") ?? alert.current)?.scrollIntoView?.({ block: "center" });
  }, [error, busy]);
  const ready =
    preview &&
    preview.groups.length > 0 &&
    preview.groups.length === d.groups.length &&
    preview.groups.every(({ method }, i) => keyOf(method) === keyOf(d.groups[i]!));
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  const [fundFocus, setFundFocus] = useState<FundFocus>();
  const fundIndex = fundFocus?.draftId === d.id && d.groups.length >= 4
    ? d.groups.findIndex((group) => keyOf(group) === fundFocus.key)
    : -1;
  const rememberFund: RememberFund = (group, field) =>
    setFundFocus({ draftId: d.id, key: keyOf(group), field });
  if (fundFocus && fundIndex < 0) setFundFocus(undefined);
  const exitButton = useRef<HTMLButtonElement>(null);
  const exitReturn = useRef<HTMLButtonElement | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const footer = useRef<HTMLElement>(null);
  const lockedPicker = useRef<HTMLSelectElement>(null);
  // Scrolling or entering confirmation can move another action under the same double click.
  const jump = useRef<{ clientX: number; clientY: number } | null>(null);
  function guardJump(e: React.MouseEvent) {
    const first = jump.current;
    if (step === 4 && first && e.detail >= 2 && e.button === 0 &&
        Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) <= 4) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    jump.current = null;
    if (e.type !== "click" || !e.detail || !(e.target instanceof Element)) return;
    const button = e.target.closest("button");
    if (button && (step === 3 || (step === 4 && button !== nextButton.current))) {
      jump.current = { clientX: e.clientX, clientY: e.clientY };
    }
  }
  const reviewId = useId();
  const currentIndex = Math.max(0, fundIndex);
  const reviewing = step === 4 && ready && preview.groups.length >= 4
    ? preview.groups[currentIndex]!.method
    : undefined;
  const blocker = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (step !== previous.current) {
      const returning = step === 2 && previous.current >= 3;
      previous.current = step;
      if (error) return;
      const root = heading.current?.closest(".ew");
      if (returning && fundFocus && fundIndex >= 0) {
        const input = root?.querySelectorAll<HTMLInputElement>(`.ew-funds input[name="${fundFocus.field}"]`)[fundIndex];
        if (input) {
          input.focus({ preventScroll: true });
          input.scrollIntoView?.({ block: "center", inline: "nearest" });
          return;
        }
      }
      const search = step === 2 && !d.groups.length
        ? root?.querySelector<HTMLInputElement>(".ew-search input")
        : null;
      if (busy || !root?.querySelector(".ew-plan-groups select")) {
        (search ?? heading.current)?.focus({ preventScroll: true });
      }
      heading.current?.scrollIntoView?.({ block: "start" });
      if (step === 3 && fundIndex >= 0) {
        const active = root?.querySelector<HTMLButtonElement>('.ew-plan-groups [aria-pressed="true"]');
        if (active) {
          const rect = active.getBoundingClientRect();
          if (rect.top < 4 || rect.bottom > window.innerHeight - 4) {
            active.focus({ preventScroll: true });
            active.scrollIntoView?.({ block: "center", inline: "nearest" });
          }
        }
      }
    }
  }, [step, d.groups.length, error, busy, fundFocus, fundIndex]);
  const back = () => edit({ step: step === 4 && ready ? 3 : step >= 3 ? 2 : 1 });
  const next = () => {
    if (step === 1) edit({ step: 2 });
    else if (step === 2 || !ready) preflight();
    else if (step === 3) edit({ step: 4 });
    else confirm(fundIndex >= 0 ? d.groups[fundIndex] : undefined);
  };
  const backButton = (
    <button type="button" onClick={step === 1 ? leave : back}>
      {step === 1 ? "取消" : "上一步 · " + steps[step === 4 && !ready ? 1 : step - 2]}
    </button>
  );
  const confirmLabel = retryConfirm && !blocked ? "重试原确认" : "确认创建";
  const stepHeading = (
    <h2>
      第 {step} 步 · {step === 2 ? "选择完整策略" : steps[step - 1]}
    </h2>
  );
  // Undo focuses cash. Keep the last actual edit by version, independent of navigation.
  const [edited, setEdited] = useState<FundFocus>();
  const reloadDialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(d.revision);
  const focusEdited = useCallback(() => {
    const index = d.groups.findIndex((group) => keyOf(group) === edited?.key);
    const root = heading.current?.closest(".ew");
    const field = step === 2 && edited && index >= 0
      ? root?.querySelectorAll<HTMLInputElement>(`.ew-funds input[name="${edited.field}"]`)[index]
      : null;
    const target = field ?? heading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [d.groups, edited, step]);
  useEffect(() => {
    if (revision.current === d.revision) return;
    revision.current = d.revision;
    // A lost copy receipt also resets the revision. Keep focus on its retry notice.
    if (!error) focusEdited();
  }, [d.revision, error, focusEdited]);
  const reviewIndex = step === 2 && error && (retrySave || conflict) && edited &&
    (edited.draftId === d.id || (d.revision === 0 && edited.draftId === d.copiedFrom))
    ? d.groups.findIndex((group) => keyOf(group) === edited.key)
    : -1;
  const review = reviewIndex >= 0 && edited ? edited.field : undefined;
  const savedGroup = conflict?.saved?.groups.find((group) => keyOf(group) === edited?.key);
  const errorMessage = error && (
    <p role="alert" tabIndex={-1} ref={alert}>
      {review && <span>
        组合 {reviewIndex + 1} · {fields[review]} {conflict && "本地 "}{d.groups[reviewIndex]![review] || "未填"}
        {conflict?.saved && (savedGroup ? " · 已保存 " + (savedGroup[review] || "未填") : " · 已保存草稿中无此策略版本")}
      </span>}
      {error}
    </p>
  );
  const notice = conflict ? (
    <div className="ew-save-check">
      {errorMessage}
      <div className="st-actions">
        <button type="button" disabled={busy} onClick={() => { conflict.keep(); focusEdited(); }}>
          保留本地输入
        </button>
        {conflict.saved ? (
          <button type="button" disabled={busy} onClick={() => reloadDialog.current?.showModal()}>
            重载已保存版本
          </button>
        ) : !conflict.unavailable && (
          <button type="button" disabled={busy} onClick={conflict.read}>重新读取草稿</button>
        )}
        {conflict.saveCopy && (
          <button type="button" className="st-primary" disabled={busy} onClick={conflict.saveCopy}>
            另存为新草稿
          </button>
        )}
      </div>
    </div>
  ) : error && retrySave ? (
    <div className="ew-save-check">
      {errorMessage}
      <button type="button" disabled={busy} onClick={save}>
        核对并重试保存
      </button>
    </div>
  ) : errorMessage;
  const actions = (
    <footer
      className="ew-spread"
      ref={footer}
      tabIndex={step === 4 && d.groups.length >= 4 ? -1 : undefined}
      aria-describedby={reviewing ? reviewId : undefined}
    >
      {step !== 2 && backButton}
      <p role="status" ref={blocker} tabIndex={step === 2 && blocked ? -1 : undefined}>
        {busy ? "正在处理，请稍候…" : blocked}
      </p>
      {!review && notice}
      <button
        ref={nextButton}
        type="button"
        className="st-primary"
        disabled={!!blocked || busy}
        onKeyDown={(e) => {
          if (step === 2 && e.key === "Enter" && (e.repeat || e.ctrlKey || e.metaKey)) e.preventDefault();
        }}
        onClick={next}
      >
        {step >= 3 && !ready ? "重新预检" : step === 4 ? confirmLabel : "下一步 · " + steps[step] + " →"}
      </button>
      {step === 2 && backButton}
    </footer>
  );
  const descriptions = [
    "使用完整结束的历史数据，资金与费率随每组策略编辑。",
    "新建策略保存后自动加入本次实验。滑点栏按 Enter 继续搜索，资金栏按 Esc 定位退出按钮。",
    "检查起点时可知的候选与目标仓位，预览不会产生交易。",
    "核对版本、资金、费用和执行约定。确认后实验停在起点，不自动推进。",
  ];
  return (
    <div className="ew" aria-busy={busy} onMouseDownCapture={guardJump} onClickCapture={guardJump}>
      <header>
        <h1 ref={heading} tabIndex={-1}>
          我的实验 · {step === 1 ? "新建实验" : steps[step - 1]}
        </h1>
        <p>{descriptions[step - 1]}</p>
      </header>
      <div className="st-actions">
        <button
          ref={exitButton}
          type="button"
          disabled={busy}
          onClick={leave}
          onBlur={() => { exitReturn.current = null; }}
          onKeyDown={(event) => {
            const target = exitReturn.current;
            if (target?.isConnected && !target.disabled && matchesKey(event, "Tab", "shift")) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          退出
        </button>
        <button ref={saveButton} type="button" disabled={busy} onClick={save}>
          保存草稿
        </button>
        {!blocked && (
          <button
            type="button"
            className="ew-skip ew-step-action"
            disabled={busy}
            onClick={() => nextButton.current?.focus()}
          >
            跳至本步操作
          </button>
        )}
      </div>
      <nav className="ew-steps" aria-label="创建进度">
        {steps.map((label, i) => {
          const n = (i + 1) as Draft["step"];
          const caption = (
            <>
              {n}　{label}
              <small>{n === step ? "当前" : n < step ? "已完成" : "待进入"}</small>
            </>
          );
          return n < step ? (
            <button key={label} type="button" disabled={busy} onClick={() => edit({ step: n })}>
              {caption}
            </button>
          ) : (
            <span key={label} aria-current={n === step ? "step" : undefined}>
              {caption}
            </span>
          );
        })}
      </nav>
      <fieldset disabled={busy} className="st-card ew-stage">
        {(step !== 2 || check.active) && stepHeading}
        {step === 1 && <Start draft={d} edit={edit} range={range} />}
        {check.active && (
          <section className="ew-box ew-coverage" aria-label="证券池覆盖" aria-live="polite">
            {!coverage ? (
              check.error ? (
                <div className="ew-spread">
                  <span>{check.error}</span>
                  <button type="button" onClick={check.retry}>
                    重新核验
                  </button>
                </div>
              ) : (
                <p>正在核验证券池覆盖…</p>
              )
            ) : (
              <>
                <h3>
                  {accepted ? "覆盖偏差 · 已排除" : "证券池缺失清单"} ·{" "}
                  {coverage.gaps.map((g) => g.id).join("、")}
                </h3>
                {coverage.gaps.map((g) => (
                  <p key={g.id}>
                    股票 {g.id} · {g.reason}（{coverage.start} 至 {coverage.end}
                    ，上海时间）。无法评估选股条件。
                  </p>
                ))}
                <div className="ew-quality">
                  <p>固定快照 · {preview ? "可复现" : "待预览锁定"}</p>
                  <p>输入历史可知 · {coverage.eligible.join("、")} 预热已核验</p>
                  <p>
                    证券池历史覆盖 · {coverage.eligible.length} /{" "}
                    {coverage.eligible.length + coverage.gaps.length} 只可评估
                  </p>
                  <p>交易模型覆盖 · {coverage.eligible.join("、")} 样本日线</p>
                </div>
                {step === 1 && (
                  <label className="ew-check">
                    <input
                      type="checkbox"
                      checked={accepted}
                      onChange={(e) => edit({ coverageToken: e.target.checked ? coverage.token : undefined })}
                    />
                    按剩余集合运行（仅 {coverage.eligible.join("、")}），永久标注覆盖偏差
                  </label>
                )}
              </>
            )}
          </section>
        )}
        {step === 2 && (
          <Selection
            key={d.id + "@" + d.revision}
            focusedFund={fundIndex >= 0 ? fundFocus : undefined}
            rememberFund={rememberFund}
            resumeField={resumeField}
            resumeSavedField={resumeSavedField}
            recordEdit={(group, field) => {
              setEdited({ draftId: d.id, key: keyOf(group), field });
              onFieldEdit?.({ id: group.id, version: group.version, field });
            }}
            recovery={review ? { index: reviewIndex, field: review, notice } : undefined}
            heading={!check.active && stepHeading}
            actions={actions}
            draft={d}
            edit={edit}
            catalog={catalog}
            compose={compose}
            selected={selected}
            issues={issues}
            addedMethod={addedMethod}
            filters={filters}
            focusExit={(returnTo) => {
              exitReturn.current = returnTo;
              exitButton.current?.focus();
            }}
            focusSave={() => saveButton.current?.focus()}
            focusPreview={(funds) => {
              const field = !setupError && issue?.field
                ? funds?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
                : null;
              if (field) {
                field.focus({ preventScroll: true });
                field.closest(".ew-funds")?.scrollIntoView?.({ block: "center", inline: "nearest" });
              } else {
                (blocked ? blocker : nextButton).current?.focus();
              }
            }}
          />
        )}
        {step >= 3 &&
          (!ready ? (
            <p className="st-hint">
              {busy ? "正在重新核验历史数据与策略版本…" : "预览尚未通过核验，请重试或返回选择策略。"}
            </p>
          ) : step === 3 ? (
            <Plans
              key={d.id + ":" + preview.fingerprint}
              initialIndex={Math.max(0, fundIndex)}
              currentField={fundFocus?.field ?? "cash"}
              canFocus={!busy && !error}
              rememberFund={rememberFund}
              preview={preview}
              draft={d}
              focusNext={blocked ? undefined : () => nextButton.current?.focus()}
            />
          ) : (
            <Locked
              preview={preview}
              draft={d}
              picker={lockedPicker}
              current={currentIndex}
              choose={(i) => rememberFund(d.groups[i]!, i === fundIndex ? fundFocus!.field : "cash")}
              focusActions={() => {
                footer.current?.focus({ preventScroll: true });
                footer.current?.scrollIntoView?.({ block: "end" });
              }}
            />
          ))}
        {reviewing && (
          <div className="ew-confirm-review ew-spread">
            <div id={reviewId}>
              <strong>确认将创建全部 {d.groups.length} 组</strong>
              <div>当前核对 · 组合 {currentIndex + 1} · {title(reviewing)}</div>
              <Costs group={d.groups[currentIndex]!} />
            </div>
            <button type="button" onClick={() => {
              lockedPicker.current?.focus({ preventScroll: true });
              lockedPicker.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
            }}>
              返回定位组合
            </button>
          </div>
        )}
        {step !== 2 && actions}
      </fieldset>
      {conflict?.saved && (
        <dialog className="sc-exit ew-reload st-card" ref={reloadDialog} onKeyDown={trapDialogTab}
          aria-labelledby="ew-reload-title" aria-describedby="ew-reload-description">
          <h2 id="ew-reload-title">放弃全部本地修改？</h2>
          <p id="ew-reload-description">
            将用已保存的整份草稿替换本地输入，包括全部组合和起点设置。保留当前步骤，此操作无法撤销。
          </p>
          <div className="st-actions">
            <button type="button" onClick={() => reloadDialog.current?.close()}>取消</button>
            <button type="button" onClick={() => { reloadDialog.current?.close(); conflict.read(); }}>
              放弃并重载
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
