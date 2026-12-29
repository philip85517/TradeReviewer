import type { StrategyDefinition } from "../../lib/contracts/strategy";
import type { StrategyDemoPreview } from "../../lib/strategy/strategy-demo-preview";

function Checklist({ definition }: { definition: StrategyDefinition }) {
  const groups = { entry: "入场", risk: "风控", exit: "退出" } as const;
  return <div className="st-preview-rules">
    <strong>复盘检查清单</strong>
    {(Object.keys(groups) as (keyof typeof groups)[]).map(key =>
      <span key={key}>{groups[key]}：{definition.rules[key].map(rule =>
        rule.enabled ? rule.label : rule.label + "（停用）").join(" · ") || "未设置"}</span>)}
  </div>;
}

export function ChecklistPreview({ definition }: { definition: StrategyDefinition }) {
  return <section className="st-card st-start st-demo-preview">
    <div className="st-preview-heading">
      <div><small>{definition.market} · {definition.currency}</small>
        <h2>{definition.name} <small>v{definition.version}</small></h2>
      </div>
      <span className="st-preview-badge">仅供复盘</span>
    </div>
    <p>文字清单用于记录和核对交易判断，不能启动回放或加入组合实验。</p>
    <Checklist definition={definition} />
  </section>;
}

export function DemoPreview({
  definition,
  preview,
  busy,
  start,
}: {
  definition: StrategyDefinition;
  preview: StrategyDemoPreview;
  busy: boolean;
  start: () => void;
}) {
  const order = preview.orders[0];
  const money = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <section className="st-card st-start st-demo-preview" data-element-id="STRATEGY-DEMO-PREVIEW">
    <div className="st-preview-heading">
      <div>
        <small>日涨幅轮动 · 固定演示样本</small>
        <h2>{definition.name} · 回放前预览 <small>v{definition.version}</small></h2>
      </div>
      <span className="st-preview-badge">截至 {preview.asOf}</span>
    </div>
    <p>前一日涨幅领先且为正时，次日开盘持有 100 股，否则空仓。费用与滑点均为零。</p>
    <dl className="st-preview-facts">
      <div><dt>T0 / 查看日</dt><dd>{preview.asOf}</dd></div>
      <div><dt>初始资金</dt><dd>¥{money.format(Number(preview.initialCapital))}</dd></div>
      <div><dt>当前状态</dt><dd>{preview.holdings} · 无成交 · 现金 100%</dd></div>
      <div><dt>下一步计划</dt><dd>{order ? `${order.instrumentId} 待买 ${order.quantity} 股` : "无待买计划"}<small>{order?.timing}</small></dd></div>
    </dl>
    <div className="st-preview-signal">
      <strong>信号依据</strong>
      <span>{preview.comparison}</span>
    </div>
    <Checklist definition={definition} />
    <footer className="st-preview-actions">
      <small>检查清单不参与交易计算。开始后停在起点，等待推进。</small>
      <button className="st-primary" disabled={busy} onClick={start}>开始回放</button>
    </footer>
  </section>;
}
