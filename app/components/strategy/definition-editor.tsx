import { useEffect, useRef } from "react";
import type { StrategyDefinition, StrategyDefinitionInput, StrategyRules } from "../../lib/contracts/strategy";

const groups = { entry: "入场", risk: "风控", exit: "退出" };
const keys = Object.keys(groups) as (keyof StrategyRules)[];
const checks: StrategyRules = {
  entry: [{ id: "positive-leading-return", label: "前一交易日涨幅领先且为正", enabled: true }],
  risk: [{ id: "fixed-quantity", label: "每次持有 100 股", enabled: true }],
  exit: [{ id: "non-positive-return", label: "领先涨幅非正则空仓", enabled: true }],
};

export function DefinitionEditor({ definition, busy, error, save, cancel }: {
  definition?: StrategyDefinition; busy: boolean; error: string;
  save: (input: StrategyDefinitionInput) => void; cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const rules = definition?.rules ?? checks;
  return <dialog className="st-editor" ref={dialog} aria-labelledby="st-title"
    onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const edited = { ...rules };
      for (const key of keys) {
        const lines = String(data.get(key)).split("\n").map(s => s.trim()).filter(Boolean);
        edited[key] = lines.map((label, i) => ({
          ...rules[key][i], id: rules[key][i]?.id ?? crypto.randomUUID(), label, enabled: true,
        }));
      }
      save({ name: String(data.get("name")).trim(), kind: "daily-relative-strength-demo",
        currency: "CNY", market: "CN", rules: edited, description: "日涨幅轮动（演示）" });
    }}>
      <h2 id="st-title">{definition ? "保存策略新版本" : "新建策略"}</h2>
      <label>策略名称<input name="name" required maxLength={160} pattern=".*\S.*"
        placeholder="输入策略名称" defaultValue={definition?.name} /></label>
      <div className="st-hint">日涨幅轮动（演示） · 中国市场 · CNY<br />
        双标的模拟日线，前一日涨幅最高且为正时次日开盘持有 100 股，否则空仓。初始资金 10 万，费用与滑点为零。</div>
      <h3>复盘检查清单</h3>
      <p>每行一项。修改清单不改变演示策略的交易规则。</p>
      {keys.map(key => <label key={key}>{groups[key]}
        <textarea name={key} required rows={2} maxLength={1000}
          defaultValue={rules[key].map(r => r.label).join("\n")} /></label>)}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={cancel}>取消</button>
        <button className="st-primary" disabled={busy}>{busy ? "正在保存…" : "保存策略"}</button>
      </footer>
    </form>
  </dialog>;
}
