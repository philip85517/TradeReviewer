"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Catalog,
  Composition,
  ManagedPackage,
  Method,
  PackageKind,
  RulePackage,
  SaveMethod,
  Slot,
} from "../../lib/contracts/strategy-catalog";
import { packageKinds, packageLabels } from "../../lib/contracts/strategy-catalog";
import "./compose.css";

type Props = {
  catalog: Catalog;
  method?: Method;
  copy: boolean;
  copyOnly?: boolean;
  inlineCreate?: boolean;
  save: (command: SaveMethod) => Promise<void>;
  cancel: () => void;
  reload: () => Promise<void>;
};

const labels = packageLabels;
const fallbackSlot = (): Slot => ({ id: "", version: "", preset: "", value: 0 });
const randomKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `compose-${Date.now()}-${Math.random()}`;

function initialDraft(method: Method | undefined, catalog: Catalog): Composition {
  return method
    ? {
        name: method.name,
        description: method.description,
        quantity: method.quantity,
        rebalance: method.rebalance,
        slots: {
          ...method.slots,
          screen: { ...method.slots.screen },
          entry: { ...method.slots.entry },
          exit: { ...method.slots.exit },
        },
      }
    : {
        name: "",
        description: "",
        quantity: 100,
        rebalance: "daily",
        slots: Object.fromEntries(
          packageKinds.map((kind) => {
            const pkg = catalog.packages.find((item) => item.kind === kind && !item.archived);
            const version = pkg?.versions[0];
            const preset = version ? (Object.keys(version.presets)[0] ?? "") : "";
            return [
              kind,
              pkg && version
                ? {
                    id: pkg.id,
                    version: version.version,
                    preset,
                    value: version.presets[preset] ?? version.min,
                  }
                : fallbackSlot(),
            ];
          }),
        ) as Composition["slots"],
      };
}

function currentPackage(catalog: Catalog, kind: PackageKind, slot: Slot): ManagedPackage | undefined {
  return catalog.packages.find((p) => p.kind === kind && p.id === slot.id);
}

function focusNewStrategyHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function Composer({ catalog, method, copy, copyOnly, inlineCreate, save, cancel, reload }: Props) {
  const [draft, setDraft] = useState<Composition>(() => initialDraft(method, catalog));
  const [mode, setMode] = useState<SaveMethod["mode"]>(method ? (copy ? "copy" : "update") : "create");
  const saveButton = useRef<HTMLButtonElement>(null);
  const [keepArchived, setKeepArchived] = useState(false);
  const [overrides, setOverrides] = useState<Record<PackageKind, boolean>>(
    () =>
      Object.fromEntries(
        packageKinds.map((kind) => {
          const slot = draft.slots[kind];
          const rule = currentPackage(catalog, kind, slot)?.versions.find((v) => v.version === slot.version);
          return [kind, !!rule && rule.presets[slot.preset] !== slot.value];
        }),
      ) as Record<PackageKind, boolean>,
  );
  const [error, setError] = useState("");
  const [retryable, setRetryable] = useState(false);
  const [conflictRevision, setConflictRevision] = useState<number>();
  const [reading, setReading] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [detail, setDetail] = useState<{ pkg: RulePackage; opener: HTMLElement } | null>(null);
  const [pickerKind, setPickerKind] = useState<PackageKind | null>(null);
  const detailRef = useRef<HTMLDialogElement>(null);
  const pickerRef = useRef<HTMLDialogElement>(null);
  const previousOpener = useRef<HTMLElement | null>(null);
  const requestRef = useRef<{ signature: string; key: string }>({ signature: "", key: "" });

  const pickerOpener = useRef<HTMLElement | null>(null);
  function closePicker() {
    setPickerKind(null);
    requestAnimationFrame(() => pickerOpener.current?.focus({ preventScroll: true }));
  }
  const latest = method && catalog.methods.find((m) => m.id === method.id);
  const outdated = latest && method && latest.version > method.version;
  const selected = useMemo(
    () => packageKinds.map((kind) => currentPackage(catalog, kind, draft.slots[kind])),
    [catalog, draft],
  );
  const slotIssue =
    packageKinds
      .map((kind) => {
        const slot = draft.slots[kind];
        const pkg = currentPackage(catalog, kind, slot);
        const version = pkg?.versions.find((v) => v.version === slot.version);
        if (!pkg || !version) return `${labels[kind]}尚未选择可执行版本`;
        if (!version.semantics || version.compatibility !== "sample-v1" || version.market !== "CN-SH")
          return `${labels[kind]}版本不兼容当前市场或执行语义`;
        if (
          !Object.hasOwn(version.presets, slot.preset) ||
          !Number.isFinite(slot.value) ||
          slot.value < version.min ||
          slot.value > version.max
        )
          return `${labels[kind]}参数超出允许范围`;
        if (
          pkg.archived &&
          !(keepArchived && method?.slots[kind].id === slot.id && method.slots[kind].version === slot.version)
        )
          return `${labels[kind]}已归档，请恢复或替换。仅原策略可确认沿用同一版本`;
        return "";
      })
      .find(Boolean) ?? "";
  const fieldIssue =
    draft.name.trim().length === 0
      ? "请填写策略名称"
      : draft.name.length > 80
        ? "策略名称最多80字"
        : draft.description.length > 1000
          ? "策略说明最多1000字"
          : draft.quantity <= 0 || draft.quantity > 1_000_000 || draft.quantity % 100 !== 0
            ? "数量须为100到100万之间的整手"
            : "";
  const canSave = !reading && !saving && !(outdated && mode === "update") && !fieldIssue && !slotIssue;
  const supportsDialogModal =
    typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal === "function";

  useEffect(() => {
    const dialog = detailRef.current;
    if (!dialog) return;
    if (detail && typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
    if (!detail && dialog.open) dialog.close();
  }, [detail]);
  useEffect(() => {
    const dialog = pickerRef.current;
    if (!dialog) return;
    if (pickerKind && typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
    if (!pickerKind && dialog.open) dialog.close();
  }, [pickerKind]);

  function closeDetail() {
    setDetail(null);
    requestAnimationFrame(() => previousOpener.current?.focus({ preventScroll: true }));
  }

  function openDetail(pkg: RulePackage, opener: HTMLElement) {
    previousOpener.current = opener;
    setDetail({ pkg, opener });
  }

  function setField<K extends keyof Composition>(key: K, value: Composition[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setError("");
    setStatus("");
  }

  function changePackage(kind: PackageKind, id: string) {
    const pkg = catalog.packages.find((item) => item.kind === kind && item.id === id);
    const version = pkg?.versions[0];
    if (!pkg || !version) {
      setDraft((previous) => ({ ...previous, slots: { ...previous.slots, [kind]: fallbackSlot() } }));
      return;
    }
    const preset = Object.keys(version.presets)[0] ?? "";
    setDraft((previous) => ({
      ...previous,
      slots: {
        ...previous.slots,
        [kind]: {
          id: pkg.id,
          version: version.version,
          preset,
          value: version.presets[preset] ?? version.min,
        },
      },
    }));
    setOverrides((previous) => ({ ...previous, [kind]: false }));
    setError("");
    setStatus("");
  }

  function changeVersion(kind: PackageKind, versionName: string) {
    const pkg = currentPackage(catalog, kind, draft.slots[kind]);
    const version = pkg?.versions.find((item) => item.version === versionName);
    if (!pkg || (versionName && !version)) return;
    const preset = version ? (Object.keys(version.presets)[0] ?? "") : "";
    const slot: Slot = version
      ? { id: pkg.id, version: versionName, preset, value: version.presets[preset] ?? version.min }
      : { ...fallbackSlot(), id: pkg.id };
    setDraft((previous) => ({ ...previous, slots: { ...previous.slots, [kind]: slot } }));
    setOverrides((previous) => ({ ...previous, [kind]: false }));
    setError("");
    setStatus("");
  }

  function changePreset(kind: PackageKind, preset: string) {
    const pkg = currentPackage(catalog, kind, draft.slots[kind]);
    const version = pkg?.versions.find((item) => item.version === draft.slots[kind].version);
    if (!version || !Object.hasOwn(version.presets, preset)) return;
    setDraft((previous) => ({
      ...previous,
      slots: {
        ...previous.slots,
        [kind]: { ...previous.slots[kind], preset, value: version.presets[preset] },
      },
    }));
    setOverrides((previous) => ({ ...previous, [kind]: false }));
  }

  function changeValue(kind: PackageKind, value: number) {
    setDraft((previous) => ({
      ...previous,
      slots: { ...previous.slots, [kind]: { ...previous.slots[kind], value } },
    }));
    setOverrides((previous) => ({ ...previous, [kind]: true }));
  }

  // Wait until React has re-enabled the button. Preserve any focus the user has moved.
  useEffect(() => {
    if (error && !saving && !reading && document.activeElement === document.body) {
      (retryButton.current ?? saveButton.current)?.focus();
    }
  }, [error, saving, reading]);

  async function handleSave() {
    if (!canSave || savingRef.current) return;
    if (slotIssue) {
      setError(slotIssue);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setRetryable(false);
    setConflictRevision(undefined);
    setError("");
    setStatus("");
    const base = mode === "create" || !method ? undefined : { id: method.id, version: method.version };
    const command: SaveMethod = { type: "save", mode, base, draft, keepArchived, key: "" };
    const signature = JSON.stringify(command);
    if (requestRef.current.signature !== signature) requestRef.current = { signature, key: randomKey() };
    command.key = requestRef.current.key;
    try {
      await save(command);
      setStatus("已保存准确版本，父页面将打开新版本");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "保存失败，请重试";
      const code = (cause as { status?: number })?.status;
      if (code === 409 && message.includes("版本冲突")) {
        setConflictRevision(catalog.revision);
        setError(method
          ? "版本冲突，未保存。可另存当前草稿，或取消后打开最新版本。"
          : "版本冲突，未保存。请核对配置后再保存。");
      } else {
        setError(message);
      }
      setRetryable(code === undefined || code >= 500);
      if (code === 409) await reloadKeepingDraft();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function reloadKeepingDraft() {
    if (reading) return;
    setReading(true);
    setStatus("");
    try {
      await reload();
      setStatus("已重新读取目录，当前输入仍保留");
    } catch (cause) {
      setStatus("目录读取失败，输入已保留。" + (cause instanceof Error ? cause.message : ""));
    } finally {
      setReading(false);
    }
  }

  const saveAction = (
    <button
      type="button"
      ref={saveButton}
      className="st-primary"
      disabled={!canSave}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.repeat || e.ctrlKey || e.metaKey)) e.preventDefault();
      }}
      onClick={() => void handleSave()}
    >
      {saving ? "保存中…" : "保存策略"}
    </button>
  );
  const blocker = (fieldIssue || slotIssue) && (
    <div className="sc-blocker" role="alert">
      <strong>暂不可保存</strong>
      <span>{slotIssue ? `需要完成三类包：${slotIssue}` : fieldIssue}</span>
    </div>
  );
  const conflict = method && /冲突|版本|已归档/.test(error);
  return (
    <section className="sc-compose" aria-label="策略组装">
      <header className="st-heading sc-compose-heading">
        <div>
          <h1 ref={method ? undefined : focusNewStrategyHeading} tabIndex={method ? undefined : -1}>
            组装完整策略
          </h1>
          <p>
            {mode === "copy"
              ? "另存为新策略身份，保留来源版本但独立修改。"
              : method
                ? "编辑已有策略并保存新版本，历史实验不改写。"
                : "选择三类规则包、预设和执行口径后保存。"}
          </p>
        </div>
        <div className="st-actions">
          <button disabled={saving} onClick={cancel}>
            取消
          </button>
          {!inlineCreate && saveAction}
        </div>
      </header>
      {mode === "copy" && (
        <div className="sc-mode-note" role="status">
          另存模式：新策略身份，来源版本保持不变。
        </div>
      )}
      {!inlineCreate && blocker}
      {error && (
        <div className="sc-error" role="alert">
          <span>
            <strong>{error}</strong>
            {conflictRevision !== undefined && (
              <span className="sc-retry-guide">
                {method && `源策略「${method.name}」v${method.version} · `}
                {catalog.revision !== conflictRevision
                  ? `目录版本 ${conflictRevision} → ${catalog.revision}。`
                  : `当前目录版本 ${catalog.revision}。`}
                {slotIssue || (!outdated && "服务端未指明冲突字段，已保留输入。")}
              </span>
            )}
            {retryable && (
              <span className="sc-retry-guide">输入已保留。内容不变时沿用同一次请求。</span>
            )}
            {status && <span role="status" className="sc-retry-guide">{status}</span>}
          </span>
          {retryable && (
            <button className="st-primary" ref={retryButton} disabled={!canSave} onClick={handleSave}>
              重试保存
            </button>
          )}
          <div className="sc-reread">
            <button disabled={reading || saving} onClick={() => void reloadKeepingDraft()}>
              {reading ? "读取中…" : "重新读取并保留输入"}
            </button>
            <small>只更新目录，不提交策略</small>
          </div>
          {conflict && (
            <button
              className="st-primary"
              disabled={reading || saving}
              onClick={() => {
                setMode("copy");
                setError("");
                setStatus("已切换为复制保存，当前输入保留");
              }}
            >
              另存当前草稿
            </button>
          )}
        </div>
      )}
      {outdated && (
        <div className="sc-blocker">
          <strong>
            源策略已从 v{method.version} 更新为 v{latest.version}
          </strong>
          <span>草稿保留 v{method.version} 来源，可复制为独立策略。</span>
          <ul>
            {differences(method, latest).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {!error && status && (
        <div className="sc-success" role="status">
          {status}
        </div>
      )}
      <div
        inert={saving}
        onKeyDown={(e) => {
          if (
            e.key !== "Enter" ||
            !(e.ctrlKey || e.metaKey) ||
            e.shiftKey ||
            e.altKey ||
            e.nativeEvent.isComposing ||
            e.keyCode === 229 ||
            !canSave
          )
            return;
          e.preventDefault();
          if (!e.repeat) saveButton.current?.focus();
        }}
      >
        <section className="sc-compose-identity st-card" aria-labelledby="sc-identity-title">
          <div className="sc-section-head">
            <div>
              <h2 id="sc-identity-title">策略身份</h2>
              <p>名称与说明随版本保存，历史快照不变。Ctrl / ⌘ + Enter 定位保存按钮。</p>
            </div>
            <span className="sc-version-badge">
              {mode === "create" ? "新建" : mode === "copy" ? "副本" : `编辑 v${method?.version}`}
            </span>
          </div>
          <div className="sc-form-grid">
            <label>
              策略名称
              <input
                aria-label="策略名称"
                maxLength={80}
                value={draft.name}
                onChange={(e) => setField("name", e.target.value)}
              />
            </label>
            <label>
              每次数量（股，100 的倍数）
              <input
                aria-label="每次数量"
                type="number"
                min={100}
                max={1000000}
                step={100}
                value={Number.isFinite(draft.quantity) ? draft.quantity : ""}
                onChange={(e) => setField("quantity", e.target.valueAsNumber)}
              />
            </label>
            <label className={inlineCreate ? "sc-inline-description" : "sc-wide"}>
              策略说明
              <textarea
                aria-label="策略说明"
                maxLength={1000}
                rows={1}
                value={draft.description}
                onChange={(e) => setField("description", e.target.value)}
              />
            </label>
            {canSave && (
              <button className="sc-jump" type="button" onClick={() => saveButton.current?.focus()}>
                跳至策略保存
              </button>
            )}
            {inlineCreate && saveAction}
            <fieldset>
              <legend>调仓方式</legend>
              <label className="sc-choice">
                <input
                  type="radio"
                  name="rebalance"
                  checked={draft.rebalance === "daily"}
                  onChange={() => setField("rebalance", "daily")}
                />
                每日
              </label>
              <label className="sc-choice">
                <input
                  type="radio"
                  name="rebalance"
                  checked={draft.rebalance === "hold"}
                  onChange={() => setField("rebalance", "hold")}
                />
                持有不动
              </label>
            </fieldset>
          </div>
        </section>
        {inlineCreate && blocker}
        {method && !copyOnly && (
          <div className="sc-mode-cards" role="group" aria-label="选择保存方式">
            <button
              aria-pressed={mode === "update"}
              className={mode === "update" ? "is-active" : ""}
              onClick={() => setMode("update")}
            >
              编辑已有策略<small>同一策略身份 · 保存新版本</small>
            </button>
            <button
              aria-pressed={mode === "copy"}
              className={mode === "copy" ? "is-active" : ""}
              onClick={() => setMode("copy")}
            >
              复制历史版本<small>新策略 ID · 来源版本保留</small>
            </button>
          </div>
        )}
        <section className="sc-compose-slots" aria-labelledby="sc-slots-title">
          <div className="sc-section-head">
            <div>
              <h2 id="sc-slots-title">三包配置</h2>
              <p>选包、锁定准确版本、选择预设与覆盖参数；详情只读，不会改变选择。</p>
            </div>
          </div>
          <div className="sc-slot-grid">
            {packageKinds.map((kind, index) => (
              <SlotCard
                key={kind}
                kind={kind}
                index={index}
                slot={draft.slots[kind]}
                pkg={selected[index]}
                override={overrides[kind]}
                onPick={(opener) => {
                  pickerOpener.current = opener;
                  setPickerKind(kind);
                }}
                onVersion={(version) => changeVersion(kind, version)}
                onPreset={(preset) => changePreset(kind, preset)}
                onValue={(value) => changeValue(kind, value)}
                onOverride={(enabled) => {
                  setOverrides((previous) => ({ ...previous, [kind]: enabled }));
                  if (!enabled) {
                    const pkg = currentPackage(catalog, kind, draft.slots[kind]);
                    const version = pkg?.versions.find((v) => v.version === draft.slots[kind].version);
                    const preset = draft.slots[kind].preset;
                    if (version && Object.hasOwn(version.presets, preset))
                      setDraft((previous) => ({
                        ...previous,
                        slots: {
                          ...previous.slots,
                          [kind]: { ...previous.slots[kind], value: version.presets[preset] },
                        },
                      }));
                  }
                }}
                onDetail={(pkg, opener) => openDetail(pkg, opener)}
              />
            ))}
            <aside className="sc-compose-inspector" aria-label="当前包说明">
              <h3>{selected.filter(Boolean).length === 3 ? "当前组合" : "组合说明"}</h3>
              <p>仅限沪市样本 · CN-SH · CNY。下列参数随策略版本锁定。</p>
              {packageKinds.map((kind) => {
                const pkg = currentPackage(catalog, kind, draft.slots[kind]);
                const slot = draft.slots[kind];
                const rule = pkg?.versions.find((v) => v.version === slot.version);
                return (
                  <div key={kind}>
                    <strong>{labels[kind]}</strong>
                    <span>
                      {rule ? (
                        <>
                          {rule.name} · v{slot.version}
                          <br />
                          {rule.source} · {rule.id}
                          <br />
                          {slot.preset}
                          {overrides[kind] ? "（覆盖）" : ""} ·{" "}
                          {Number.isFinite(slot.value) ? slot.value : "—"}
                          {rule.unit}
                        </>
                      ) : (
                        "未选择"
                      )}
                    </span>
                  </div>
                );
              })}
            </aside>
          </div>
        </section>
        {method &&
          packageKinds.some(
            (kind) =>
              currentPackage(catalog, kind, draft.slots[kind])?.archived &&
              method.slots[kind].id === draft.slots[kind].id &&
              method.slots[kind].version === draft.slots[kind].version,
          ) && (
            <label className="sc-archive-confirm">
              <input
                type="checkbox"
                checked={keepArchived}
                onChange={(e) => setKeepArchived(e.target.checked)}
              />
              我明确确认沿用原槽原版本的已归档包（编辑或复制）
            </label>
          )}
        <section className="sc-execution st-card" aria-labelledby="sc-execution-title">
          <div className="sc-section-head">
            <div>
              <h2 id="sc-execution-title">执行说明</h2>
              <p>日线只能依据完整收盘判断；无法推断日内高低先后，也不承诺按止盈止损价成交。</p>
            </div>
          </div>
          <div className="sc-execution-grid">
            <p>
              <strong>触发与执行</strong>
              信号在完整日线收盘后产生，宿主安排下一可交易日开盘执行；未成交不自动伪造成交。
            </p>
            <p>
              <strong>冲突优先级</strong>退出评估优先于再平衡；退出完成后再入场须等待后续交易日。
            </p>
            <p>
              <strong>费用与跳空</strong>
              费用、滑点和整手由执行层计算；跳空时按实际可成交价格记录，不回填理想价。
            </p>
            <p>
              <strong>版本边界</strong>当前保存锁定三包身份与版本；库升级不会自动升级已保存策略或历史实验。
            </p>
          </div>
        </section>
      </div>
      {detail && (
        <dialog
          ref={detailRef}
          open={supportsDialogModal ? undefined : Boolean(detail)}
          className="sc-package-dialog"
          aria-labelledby="sc-package-detail-title"
          onCancel={(event) => {
            event.preventDefault();
            closeDetail();
          }}
          onClose={closeDetail}
        >
          <header>
            <div>
              <small>{packageLabels[detail.pkg.kind]} · 只读详情</small>
              <h2 id="sc-package-detail-title">{detail.pkg.name}</h2>
            </div>
            <button aria-label="关闭包详情" onClick={closeDetail}>
              ×
            </button>
          </header>
          <p>{detail.pkg.description}</p>
          <div className="sc-detail-fields">
            <h3>输入与输出</h3>
            <dl>
              <div>
                <dt>来源与版本</dt>
                <dd>
                  {detail.pkg.source} · {detail.pkg.id} · v{detail.pkg.version}
                </dd>
              </div>
              <div>
                <dt>脚本</dt>
                <dd>无外部脚本</dd>
              </div>
              <div>
                <dt>参数范围</dt>
                <dd>
                  {detail.pkg.parameter} {detail.pkg.min} – {detail.pkg.max}
                  {detail.pkg.unit}
                </dd>
              </div>
              <div>
                <dt>输入</dt>
                <dd>{detail.pkg.input}</dd>
              </div>
              <div>
                <dt>输出</dt>
                <dd>{detail.pkg.output}</dd>
              </div>
              <div>
                <dt>市场</dt>
                <dd>{detail.pkg.market}</dd>
              </div>
              <div>
                <dt>预热</dt>
                <dd>{detail.pkg.warmup}</dd>
              </div>
              <div>
                <dt>兼容性</dt>
                <dd>{detail.pkg.compatibility}</dd>
              </div>
              <div>
                <dt>执行语义</dt>
                <dd>{detail.pkg.semantics}</dd>
              </div>
            </dl>
          </div>
          <footer>
            <button onClick={closeDetail}>{pickerKind ? "返回选包" : "返回组装"}</button>
          </footer>
        </dialog>
      )}
      {pickerKind && (
        <dialog
          ref={pickerRef}
          open={supportsDialogModal ? undefined : Boolean(pickerKind)}
          className="sc-package-picker"
          aria-labelledby="sc-picker-title"
          onCancel={(event) => {
            event.preventDefault();
            closePicker();
          }}
          onClose={() => closePicker()}
        >
          <h2 id="sc-picker-title">选择{labels[pickerKind]}策略包</h2>
          <p>选择后再锁定版本；查看详情不会改变选择。</p>
          <div className="sc-picker-list">
            {catalog.packages
              .filter((item) => item.kind === pickerKind && !item.archived)
              .map((item) => (
                <div key={item.id}>
                  <button
                    className="sc-picker-item"
                    onClick={() => {
                      changePackage(pickerKind, item.id);
                      closePicker();
                    }}
                  >
                    <strong>{item.name}</strong>
                    <small>{item.description}</small>
                    <span>
                      最新 v{item.version}
                      {item.archived ? " · 已归档" : ""}
                    </span>
                  </button>
                  <button onClick={(event) => openDetail(item, event.currentTarget)}>详情</button>
                </div>
              ))}
            {!catalog.packages.some((item) => item.kind === pickerKind && !item.archived) && (
              <p>没有可用策略包，请返回目录恢复或导入。</p>
            )}
          </div>
          <footer>
            <button onClick={() => closePicker()}>取消</button>
          </footer>
        </dialog>
      )}
    </section>
  );
}

function SlotCard({
  kind,
  index,
  slot,
  pkg,
  override,
  onPick,
  onVersion,
  onPreset,
  onValue,
  onOverride,
  onDetail,
}: {
  kind: PackageKind;
  index: number;
  slot: Slot;
  pkg?: ManagedPackage;
  override: boolean;
  onPick: (opener: HTMLElement) => void;
  onVersion: (version: string) => void;
  onPreset: (preset: string) => void;
  onValue: (value: number) => void;
  onOverride: (enabled: boolean) => void;
  onDetail: (pkg: RulePackage, opener: HTMLElement) => void;
}) {
  const version = pkg?.versions.find((v) => v.version === slot.version);
  return (
    <article className={`sc-slot sc-slot-${kind}`} aria-labelledby={`sc-slot-${kind}-title`}>
      <div className="sc-slot-head">
        <span className="sc-slot-index">0{index + 1}</span>
        <div>
          <h3 id={`sc-slot-${kind}-title`}>{labels[kind]}</h3>
          <p>{pkg?.name ?? "尚未选择策略包"}</p>
          <small>{pkg ? `${pkg.source} · ${pkg.id}` : "请先换包"}</small>
        </div>
      </div>
      <div className="sc-package-choice">
        <button aria-label={`${labels[kind]}换包`} onClick={(event) => onPick(event.currentTarget)}>
          换包
        </button>
        <button disabled={!version} onClick={(event) => version && onDetail(version, event.currentTarget)}>
          查看详情
        </button>
      </div>
      <label>
        精确版本
        <select
          aria-label={`${labels[kind]}精确版本`}
          value={slot.version}
          disabled={!pkg}
          onChange={(e) => onVersion(e.target.value)}
        >
          <option value="">选择版本</option>
          {pkg?.versions.map((item) => (
            <option key={item.version} value={item.version}>
              v{item.version}
            </option>
          ))}
        </select>
      </label>
      <div className="sc-param-row">
        <label>
          预设
          <select
            aria-label={`${labels[kind]}预设`}
            value={slot.preset}
            disabled={!version || override}
            onChange={(e) => onPreset(e.target.value)}
          >
            <option value="" disabled>
              选择预设
            </option>
            {version &&
              Object.keys(version.presets).map((name) => (
                <option key={name} value={name}>
                  {name} · {version.presets[name]}
                  {version.unit}
                </option>
              ))}
          </select>
        </label>
        <label>
          参数{version && `（${version.unit}）`}
          <input
            aria-label={`${labels[kind]}参数`}
            type="number"
            disabled={!version}
            min={version?.min}
            max={version?.max}
            step="any"
            value={version && Number.isFinite(slot.value) ? slot.value : ""}
            onChange={(e) => onValue(e.target.valueAsNumber)}
          />
        </label>
      </div>
      <label className="sc-override">
        <input
          type="checkbox"
          checked={override}
          disabled={!version}
          onChange={(e) => onOverride(e.target.checked)}
        />
        覆盖预设
      </label>
    </article>
  );
}

function differences(before: Method, after: Method) {
  const changes: string[] = [];
  function compare(label: string, a: string | number, b: string | number) {
    if (a !== b) changes.push(`${label}　${a} → ${b}`);
  }
  compare("名称", before.name, after.name);
  compare("说明", before.description, after.description);
  compare("每次数量", before.quantity, after.quantity);
  compare("调仓", before.rebalance, after.rebalance);
  for (const kind of packageKinds) {
    const describe = (m: Method) => {
      const s = m.slots[kind];
      return `${s.id} v${s.version} · ${s.preset} · ${s.value}${m.packages[kind].unit}`;
    };
    compare(labels[kind], describe(before), describe(after));
  }
  return changes.length ? changes : ["内容相同，版本号已变化"];
}
