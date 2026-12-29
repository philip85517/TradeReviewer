import { trapDialogTab } from "./dialog-focus";
import { readableAmount } from "./replay-amount";
import { useRef } from "react";
import { coverageBias } from "./experiment-coverage";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import { packageKinds, packageLabels } from "../../lib/contracts/strategy-catalog";

export function ReplayConfig({
  item,
  group,
  copy,
  pause,
  busy,
}: {
  item: Experiment;
  group: number;
  copy: () => void;
  pause: () => void;
  busy: boolean;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const { draft, preview } = item,
    { method } = preview!.groups[group];
  const setting = draft.groups[group];
  return (
    <>
      <button
        onClick={() => {
          pause();
          sheet.current?.showModal();
        }}
      >
        锁定配置
      </button>
      <dialog
        ref={sheet}
        className="st-card rp-sheet"
        aria-labelledby="rp-config-title"
        onKeyDown={trapDialogTab}
      >
        <div className="rp-row">
          <h2 id="rp-config-title">锁定配置 · 只读</h2>
          <button onClick={() => sheet.current?.close()}>关闭配置</button>
        </div>
        <h3>
          {method.name} v{method.version}
        </h3>
        <p>{method.description}</p>
        <dl>
          <div>
            <dt>截止</dt>
            <dd>
              {draft.date} {draft.time} · {draft.timeZone === "UTC" ? "UTC" : "上海时间"}
            </dd>
          </div>
          <div>
            <dt>区间</dt>
            <dd>
              {preview!.window.start} 至 {preview!.window.actualEnd} ·{" "}
              {preview!.window.partial ? "部分" : "完整"}覆盖
            </dd>
          </div>
          <div>
            <dt>市场</dt>
            <dd>
              {draft.market} · 合成样本 · CNY{coverageBias(preview!.coverage)}
            </dd>
          </div>
          <div>
            <dt>初始本金</dt>
            <dd>{readableAmount(setting.cash)}</dd>
          </div>
          <div>
            <dt>费率 / 税率 / 滑点</dt>
            <dd>
              {setting.fee}% / {setting.tax}% / {setting.slippage}%
            </dd>
          </div>
          <div>
            <dt>执行</dt>
            <dd>
              {method.rebalance === "daily" ? "每日调仓" : "持有"} · {method.quantity} 股 · 次日开盘
            </dd>
          </div>
          <div>
            <dt>快照</dt>
            <dd>{preview!.snapshot}</dd>
          </div>
        </dl>
        <div className="sc-stack">
          {packageKinds.map((kind) => {
            const pkg = method.packages[kind],
              slot = method.slots[kind];
            return (
              <div key={kind}>
                <p>
                  {packageLabels[kind]} · {pkg.parameter} {slot.value}
                  {pkg.unit}
                </p>
                <button onClick={(e) => e.currentTarget.parentElement?.querySelector("dialog")?.showModal()}>
                  {pkg.name} v{pkg.version}
                </button>
                <dialog
                  className="st-card rp-sheet"
                  aria-label={pkg.name + " 包详情"}
                  onKeyDown={trapDialogTab}
                >
                  <div className="rp-row">
                    <h2>{pkg.name}</h2>
                    <button onClick={(e) => e.currentTarget.closest("dialog")?.close()}>关闭包详情</button>
                  </div>
                  <p>{pkg.description}</p>
                  <dl>
                    <div>
                      <dt>来源</dt>
                      <dd>
                        {pkg.source} · {pkg.id} v{pkg.version}
                      </dd>
                    </div>
                    <div>
                      <dt>发布时间</dt>
                      <dd>{pkg.publishedAt}</dd>
                    </div>
                    <div>
                      <dt>参数</dt>
                      <dd>
                        {pkg.parameter} {slot.value}
                        {pkg.unit} · {slot.preset}
                      </dd>
                    </div>
                    <div>
                      <dt>输入</dt>
                      <dd>{pkg.input}</dd>
                    </div>
                    <div>
                      <dt>输出</dt>
                      <dd>{pkg.output}</dd>
                    </div>
                    <div>
                      <dt>预热</dt>
                      <dd>{pkg.warmup}</dd>
                    </div>
                    <div>
                      <dt>口径</dt>
                      <dd>{pkg.semantics}</dd>
                    </div>
                    <div>
                      <dt>适用范围</dt>
                      <dd>
                        {pkg.market} · {pkg.compatibility}
                      </dd>
                    </div>
                  </dl>
                </dialog>
              </div>
            );
          })}
          <button
            className="st-primary"
            disabled={busy}
            onClick={() => {
              sheet.current?.close();
              copy();
            }}
          >
            基于此配置新建实验
          </button>
        </div>
      </dialog>
    </>
  );
}
