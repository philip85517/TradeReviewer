import { useEffect, useRef, useState } from "react";
import type { StrategyDefinition, StrategyDefinitionInput, StrategyRules } from "../../lib/contracts/strategy";

const groups = { entry: "入场", risk: "风控", exit: "退出" };
const keys = Object.keys(groups) as (keyof StrategyRules)[];
const checks: StrategyRules = {
  entry: [{ id: "positive-leading-return", label: "前一交易日涨幅领先且为正", enabled: true }],
  risk: [{ id: "fixed-quantity", label: "每次持有 100 股", enabled: true }],
  exit: [{ id: "non-positive-return", label: "领先涨幅非正则空仓", enabled: true }],
};

export function DefinitionEditor({ definition, busy, error, save, cancel, verify }: {
  definition?: StrategyDefinition; busy: boolean; error: string;
  save: (input: StrategyDefinitionInput) => void; cancel: () => void; verify?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [nameError, setNameError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const rules = definition?.rules ?? checks;
  const demo = !definition || definition.kind === "daily-relative-strength-demo";
  return <dialog className="st-editor" ref={dialog} aria-labelledby="st-title"
    onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}
    onKeyDown={e => {
      if ((e.key === "Enter" && e.repeat && !(e.target instanceof HTMLTextAreaElement)) ||
        ((busy || e.repeat) && e.key === " " && e.target instanceof HTMLButtonElement)) e.preventDefault();
      if (e.key !== "Tab") return;
      const first = nameInput.current;
      const last = e.currentTarget.querySelector<HTMLButtonElement>("footer button[type=submit]");
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }}>
    <form onSubmit={e => {
      e.preventDefault();
      if (busy) return;
      if (verify) { verify(); return; }
      const data = new FormData(e.currentTarget);
      const name = String(data.get("name") ?? "").trim();
      if (!name) {
        setNameError("请输入策略名称。");
        nameInput.current?.focus();
        return;
      }
      setNameError("");
      const edited = { ...rules };
      for (const key of keys) {
        const lines = String(data.get(key)).split("\n").map(s => s.trim()).filter(Boolean);
        // Match untouched lines before assigning edited slots. Removing a line
        // must not move its disabled flag or parameters to the next rule.
        const remaining = new Set(rules[key]);
        const matched = lines.map(label => {
          const same = rules[key].find(rule => remaining.has(rule) && rule.label === label);
          if (same) remaining.delete(same);
          return same;
        });
        edited[key] = lines.map((label, i) => {
          const original = matched[i] ?? (remaining.has(rules[key][i]) ? rules[key][i] : undefined);
          return original ? { ...original, label } : { id: crypto.randomUUID(), label, enabled: true };
        });
      }
      save({
        name, rules: edited,
        kind: definition?.kind ?? "daily-relative-strength-demo",
        market: definition?.market ?? "CN", currency: definition?.currency ?? "CNY",
        description: definition?.description ?? "日涨幅轮动（演示）",
        input: definition?.input,
      });
    }}>
      <h2 id="st-title">{definition ? "保存策略新版本" : "新建策略"}</h2>
      <label>策略名称<input ref={nameInput} name="name" maxLength={160} readOnly={busy || !!verify}
        aria-required="true" aria-invalid={!!nameError} aria-describedby={nameError ? "st-name-error" : undefined}
        onChange={e => { if (nameError && e.target.value.trim()) setNameError(""); }}
        placeholder="输入策略名称" defaultValue={definition?.name} /></label>
      {nameError && <p id="st-name-error" className="st-editor-field-error" role="alert">{nameError}</p>}
      {demo ? <div className="st-hint">日涨幅轮动（演示） · 中国市场 · CNY<br />
        双标的模拟日线，前一日涨幅最高且为正时次日开盘持有 100 股，否则空仓。初始资金 10 万，费用与滑点为零。</div> :
        <div className="st-hint">{definition.market} · {definition.currency} · 仅供复盘，保存后已绑定的复盘仍使用原版本。</div>}
      <h3>复盘检查清单</h3>
      <p>每行一项。{demo && "修改清单不改变演示策略的交易规则。"}</p>
      {keys.map(key => <label key={key}>{groups[key]}
        <textarea name={key} required={demo} readOnly={busy || !!verify} rows={2} maxLength={1000}
          defaultValue={rules[key].map(r => r.label).join("\n")} /></label>)}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" aria-disabled={busy} onClick={() => { if (!busy) cancel(); }}>取消</button>
        <button type="submit" className="st-primary" aria-disabled={busy}>{verify ? (busy ? "核对中…" : "核对保存结果") : (busy ? "正在保存…" : "保存策略")}</button>
      </footer>
    </form>
  </dialog>;
}
