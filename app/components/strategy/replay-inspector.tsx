import { moveSegmentFocus } from "./segment-keys";
import { reasons } from "./order-reasons";
import { amount, readableAmount } from "./replay-amount";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Decimal from "decimal.js";
import type { Replay, ReplayDay } from "../../lib/contracts/strategy-replay";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import "./replay-inspector.css";

type Props = {
  data: Replay;
  item: Experiment;
  onSelect: (revision: number, event?: number, symbol?: string) => void;
  onPlanSelect?: (symbol: string) => void;
  planError?: { symbol: string; message: string; reload: () => void; retry?: () => void };
  onPause: () => void;
  busy: boolean;
  focusDetail?: (node: HTMLButtonElement | null) => void;
  detail?: {
    summary?: string;
    source: string;
    close: () => void;
  };
};
type Book = ReplayDay["book"];
type Value = string | Decimal | undefined;
function weight(value: Value, net: string) {
  return value != null && new Decimal(net).gt(0)
    ? new Decimal(value).div(net).times(100).toFixed(2) + "%"
    : "—";
}
function position(book: Book, id: string) {
  const holding = book.holdings[id];
  if (!holding) return new Decimal(0);
  return holding.mark ? new Decimal(holding.mark).times(holding.quantity) : undefined;
}
function Row({
  label,
  value,
  note,
  recovery,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: string;
  recovery?: ReactNode;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {value}
        {note && <small>{note}</small>}
      </dd>
      {recovery && <dd className="ri-recovery">{recovery}</dd>}
    </div>
  );
}
function reference(data: Replay, day: ReplayDay, id: string) {
  return data.bars[id]?.findLast((bar) => bar.date <= day.date);
}
function targetAt(data: Replay, day: ReplayDay, id: string) {
  const held = day.book.holdings[id]?.quantity ?? 0;
  const target = day.plan.targets?.find((t) => t.instrumentId === id);
  const price = day.book.holdings[id]?.mark ?? reference(data, day, id)?.close;
  if (target?.weight != null) {
    const value = new Decimal(day.book.netAsset).times(target.weight);
    return {
      action: "调整 " + id + " 至 " + weight(target.weight, "1"),
      value,
      ratio: weight(target.weight, "1"),
    };
  }
  const quantity = day.plan.targets === null ? held : (target?.quantity ?? 0);
  const change = quantity - held;
  const action =
    (change === 0 ? "保持" : change > 0 ? "买入" : "卖出") +
    " " +
    id +
    " " +
    (change === 0 ? held : Math.abs(change)) +
    " 股";
  const value = quantity === 0 ? new Decimal(0) : price ? new Decimal(price).times(quantity) : undefined;
  return { action, value, ratio: weight(value, day.book.netAsset) };
}
// A candidate can pass the entry filter but lose the ranking or be overridden
// by a hold decision. Only the plan and ledger establish execution.
function reasonText(reason: string) {
  return reason.replace(/；次日开盘执行$/, "");
}
function Rules({ data, day, item }: { data: Replay; day: ReplayDay; item: Experiment }) {
  const method = item.preview?.groups[data.group]?.method;
  return (
    <details>
      <summary>查看规则与原因 · {day.date}</summary>
      {method && (
        <p>
          {Object.values(method.packages)
            .map((pkg) => pkg.name + " " + method.slots[pkg.kind].value + pkg.unit)
            .join(" · ")}{" "}
          · {method.rebalance === "hold" ? "买入后持有" : "每日调仓"}
        </p>
      )}
      {day.plan.candidates.map(({ instrumentId: id, rank, reason }) => {
        const bar = reference(data, day, id);
        const before = bar && data.bars[id].findLast((b) => b.date < bar.date);
        const cost = day.book.holdings[id]?.cost;
        return (
          <div key={id}>
            <strong>
              {id}
              {rank && " · 第 " + rank + " 名"}
            </strong>
            {bar && (
              <p>
                {bar.date} 收盘 {amount(bar.close)}，最低 {amount(bar.low)}
                {before && "，前收 " + amount(before.close)}
                {cost && "，成本 " + amount(cost)}
              </p>
            )}
            <p>{reasonText(reason)}</p>
          </div>
        );
      })}
      {!day.plan.candidates.length && <p>当日没有候选记录。</p>}
    </details>
  );
}
function PlanRecovery({
  error,
  trigger,
  id,
}: {
  error: NonNullable<Props["planError"]>;
  trigger: React.RefObject<HTMLElement | null>;
  id?: string;
}) {
  useLayoutEffect(() => {
    const button = trigger.current;
    if (button && document.activeElement === button)
      button.closest("dt")?.parentElement?.scrollIntoView?.({ block: "nearest" });
  }, [trigger]);
  return (
    <div
      className="st-hint st-actions"
      role="alert"
      onClickCapture={(event) => {
        // Return before the recovery buttons disappear. A later focus change belongs to the user.
        if (event.target instanceof HTMLButtonElement) trigger.current?.focus();
      }}
    >
      <span id={id}>
        未能查看 {error.symbol} 的计划。{error.message}
      </span>
      {error.retry && <button onClick={error.retry}>重试原请求</button>}
      <button onClick={error.reload}>重新读取</button>
    </div>
  );
}
function Plan({ data, item, onSelect, onPlanSelect, planError, busy }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const description = useId();
  const day = data.days.at(-1)!;
  const ids = new Set([
    ...Object.keys(day.book.holdings),
    ...(day.plan.targets ?? []).map((t) => t.instrumentId),
  ]);
  const next = item.preview?.window.dates[day.revision];
  const unchanged =
    day.plan.targets?.every((t) => t.quantity === (day.book.holdings[t.instrumentId]?.quantity ?? 0)) &&
    Object.keys(day.book.holdings).every((id) => day.plan.targets?.some((t) => t.instrumentId === id));
  return (
    <section>
      <h3>{day.revision ? "当日计划" : "T0 起点计划"}</h3>
      {day.pendingReason ? (
        <p>已到期末，计划未执行，持仓不强制卖出。</p>
      ) : day.plan.targets === null ? (
        <p>维持当前仓位，不调仓。</p>
      ) : !ids.size ? (
        <p>保持空仓，无待执行计划。</p>
      ) : unchanged ? (
        <p>目标持股不变，无需买卖。</p>
      ) : (
        <p>计划执行时间为{next ? " " + next + " " : "下一交易日"}开盘。</p>
      )}
      {ids.size > 0 && day.plan.targets !== null && (
        <>
          <dl>
            {Array.from(ids, (id) => {
              const target = targetAt(data, day, id);
              const failed = planError?.symbol === id;
              return (
                <Row
                  key={id}
                  recovery={failed && <PlanRecovery error={planError} trigger={trigger} id={description} />}
                  label={
                    <button
                      className="ri-link"
                      // Native disabled drops focus while the same-day chart request is pending.
                      ref={failed ? trigger : undefined}
                      aria-describedby={failed ? description : undefined}
                      aria-disabled={busy}
                      tabIndex={busy ? -1 : undefined}
                      onClick={() => {
                        if (busy) return;
                        if (onPlanSelect) onPlanSelect(id);
                        else onSelect(day.revision, undefined, id);
                      }}
                    >
                      {target.action}
                    </button>
                  }
                  value={readableAmount(target.value)}
                  note={target.ratio}
                />
              );
            })}
          </dl>
          <small>目标市值与权重按决策日收盘估算，未扣费。</small>
        </>
      )}
      <Rules data={data} day={day} item={item} />
    </section>
  );
}
function Overview(props: Props) {
  const { data, busy, onSelect } = props;
  const day = data.days.at(-1)!;
  const { holdings, netAsset, cash, fills } = day.book;
  return (
    <>
      <dl className="ri-holdings">
        {!Object.keys(holdings).length && <Row label="持仓" value="无持仓" />}
        {Object.entries(holdings).map(([id, h]) => {
          const value = position(day.book, id);
          return (
            <Row
              key={id}
              label={
                <span className="ri-position">
                  <button
                    className="ri-link"
                    onClick={() => onSelect(day.revision, undefined, id)}
                    disabled={busy}
                    aria-label={"查看 " + id + " K 线"}
                  >
                    {id}
                  </button>
                  <span>
                    <small>
                      {h.quantity} 股 · 成本 {amount(h.cost)}
                    </small>
                    <small>
                      估值 {amount(h.mark)}
                      {h.staleDays ? " · 沿用前价 " + h.staleDays + " 日" : ""}
                    </small>
                  </span>
                </span>
              }
              value={readableAmount(value)}
              note={weight(value, netAsset)}
            />
          );
        })}
        <Row label="现金" value={readableAmount(cash)} note={weight(cash, netAsset)} />
      </dl>
      <dl className="ri-totals">
        <Row label="持仓市值" value={readableAmount(new Decimal(netAsset).minus(cash))} />
        <Row label="组合净值" value={new Decimal(netAsset).div(data.days[0].book.netAsset).toFixed(4)} />
        <Row label="总资产" value={readableAmount(netAsset)} />
      </dl>
      <p>{day.revision ? "当日成交 " + fills.length + " 笔" : "当前现金 100%，尚无成交。"}</p>
      <Plan {...props} />
    </>
  );
}
function Records(props: Props) {
  const { data, item, onSelect, busy } = props;
  function selectHistory(button: HTMLButtonElement, ...selection: Parameters<Props["onSelect"]>) {
    // The dated list unmounts on navigation. Move focus before the request disables its trigger.
    if (document.activeElement === button)
      button.closest<HTMLElement>(".ri-body")?.focus({ preventScroll: true });
    onSelect(...selection);
  }
  const day = data.days.at(-1)!;
  const prior = data.days.at(-2);
  const { fills, orders, events } = day.book;
  const selected = data.event ?? (props.detail ? -1 : 0);
  const fill = fills[selected];
  const expired = orders.filter((o) => o.status === "expired");
  const compare = new Set([
    ...(fill ? [fill.instrumentId] : []),
    ...expired.map((o) => o.instrumentId),
    ...events.filter((e) => e.type === "expired").map((e) => String(e.instrumentId)),
  ]);
  if (prior && !compare.size) {
    for (const target of prior.plan.targets ?? []) compare.add(target.instrumentId);
    for (const id of Object.keys(prior.book.holdings)) compare.add(id);
  }
  return (
    <>
      {prior && (
        <section>
          <h3>
            {day.date} · 成交 {fills.length} 笔
          </h3>
          {fills.map((f, i) => (
            <button
              key={i}
              className="ri-fill"
              aria-pressed={selected === i}
              aria-disabled={busy}
              tabIndex={busy ? -1 : undefined}
              onClick={() => !busy && onSelect(day.revision, i, f.instrumentId)}
            >
              第 {i + 1} 笔 · {f.side === "buy" ? "买入" : "卖出"} {f.instrumentId} {f.quantity} 股
            </button>
          ))}
          {fill && (
            <dl>
              <Row label="成交价" value={amount(fill.price)} />
              <Row label="成交金额" value={readableAmount(fill.amount)} />
              <Row
                label="手续费 / 税费"
                value={
                  <>
                    {readableAmount(fill.fee)} / {readableAmount(fill.tax)}
                  </>
                }
              />
              <Row label="滑点成本（已计入）" value={readableAmount(fill.slippageCost)} />
            </dl>
          )}
          {expired.map((o, i) => (
            <p key={i}>
              {o.side === "buy" ? "买入" : "卖出"} {o.instrumentId} {o.quantity} 股未成交，
              {reasons[o.reason ?? ""] ?? o.reason ?? "原因未记录"}。
            </p>
          ))}
          {events.map(
            (e, i) => e.type === "expired" && <p key={i}>{String(e.instrumentId)} 停牌，目标权重未执行。</p>,
          )}
          {!fills.length && !expired.length && !events.length && (
            <p>{prior.plan.targets === null ? "前日计划为继续持有。" : "当日无成交。"}</p>
          )}
          {Array.from(compare, (id) => {
            const target = targetAt(data, prior, id);
            const candidate = prior.plan.candidates.find((c) => c.instrumentId === id);
            const old = position(prior.book, id),
              actual = position(day.book, id);
            return (
              <div key={id}>
                <h3>
                  {prior.date} 计划 · {target.action}
                </h3>
                {candidate && (
                  <p>
                    {candidate.rank && "排名第 " + candidate.rank + " · "}
                    {candidate.score && candidate.reason.startsWith("日涨幅 ")
                      ? "日涨幅约 " + new Decimal(candidate.score).toFixed(2) + "%"
                      : reasonText(candidate.reason)}
                  </p>
                )}
                <dl>
                  <Row label="原持仓" value={readableAmount(old)} note={weight(old, prior.book.netAsset)} />
                  <Row label="目标（前收估算）" value={readableAmount(target.value)} note={target.ratio} />
                  <Row
                    label="实际（当日收盘）"
                    value={readableAmount(actual)}
                    note={weight(actual, day.book.netAsset)}
                  />
                </dl>
              </div>
            );
          })}
          <Rules data={data} day={prior} item={item} />
        </section>
      )}
      <Plan {...props} />
      {prior && (
        <section>
          <h3>历史调仓</h3>
          {data.days
            .slice(0, -1)
            .reverse()
            .map((d) => (
              <div key={d.revision}>
                {d.book.fills.length ? (
                  d.book.fills.map((f, i) => (
                    <button
                      className="ri-link"
                      disabled={busy}
                      key={i}
                      onClick={(e) => selectHistory(e.currentTarget, d.revision, i, f.instrumentId)}
                    >
                      {d.date} · 第 {i + 1} 笔 · {f.side === "buy" ? "买入" : "卖出"} {f.instrumentId}
                    </button>
                  ))
                ) : (
                  <button
                    className="ri-link"
                    disabled={busy}
                    onClick={(e) => selectHistory(e.currentTarget, d.revision)}
                  >
                    {d.date} · {d.revision ? "无成交" : "起点计划"}
                  </button>
                )}
              </div>
            ))}
        </section>
      )}
    </>
  );
}
function Stats({ days }: Replay) {
  const initial = days[0].book.netAsset,
    day = days.at(-1)!;
  const fills = days.flatMap((d) => d.book.fills);
  const fees = fills.reduce((s, f) => s.plus(f.fee).plus(f.tax), new Decimal(0));
  const slippage = fills.reduce((s, f) => s.plus(f.slippageCost), new Decimal(0));
  return (
    <>
      <dl>
        <Row label="初始资金" value={readableAmount(initial)} />
        <Row label="累计盈亏" value={readableAmount(new Decimal(day.book.netAsset).minus(initial))} />
        <Row label="持仓市值" value={readableAmount(new Decimal(day.book.netAsset).minus(day.book.cash))} />
        <Row label="已推进交易日" value={day.revision} />
        <Row label="调仓交易日" value={days.filter((d) => d.book.fills.length).length} />
        <Row label="成交笔数" value={fills.length} />
        <Row label="累计税费及手续费" value={readableAmount(fees)} />
        <Row label="累计滑点成本" value={readableAmount(slippage)} />
      </dl>
      <p>
        从 {days[0].date}{" "}
        至查看日。累计盈亏按净资产减初始资金计算，含浮动盈亏。仅实际成交计入调仓，成交价已含滑点。
      </p>
    </>
  );
}
const tabs = ["概览", "调仓记录", "统计指标"];
export function ReplayInspector(props: Props) {
  const key = "strategy.inspector." + props.data.id + "." + props.data.group;
  return <Inspector key={key} storageKey={key} {...props} />;
}
function Inspector(props: Props & { storageKey: string }) {
  const { data, item, storageKey, onPause, detail, focusDetail } = props;
  const panel = useRef<HTMLElement>(null);
  const open = !!detail;
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !node || typeof ResizeObserver === "undefined") return;
    // Expand only into the free right margin. The grid tracks and chart stay fixed.
    const size = () => {
      const room = document.documentElement.clientWidth - node.getBoundingClientRect().left - 12;
      node.style.setProperty("--ri-room", Math.floor(room) + "px");
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(node.parentElement!);
    window.addEventListener("resize", size);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", size);
      node.style.removeProperty("--ri-room");
    };
  }, [open]);
  const day = data.days.at(-1)!;
  const method = item.preview?.groups[data.group]?.method;
  const [tab, setTab] = useState(() => {
    if (data.event != null || open) return "调仓记录";
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved && tabs.includes(saved)) return saved;
    } catch {
      /* Reading is still available when the browser blocks storage. */
    }
    return "概览";
  });
  const version = useRef(data.version);
  useEffect(() => {
    if (data.event != null && version.current !== data.version) setTab("调仓记录");
    version.current = data.version;
  }, [data.event, data.version]);
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, tab);
    } catch {
      /* Display preference only. */
    }
  }, [storageKey, tab]);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [tab, day.date]);
  useLayoutEffect(() => {
    // A same-day plan clears the fill without leaving the scrolled plan.
    const list = body.current;
    if (!list || data.event == null || tab !== "调仓记录") return;
    const focused = list.querySelector(".ri-fill:focus");
    if (!focused) list.scrollTop = 0;
    const row = focused ?? list.querySelector('.ri-fill[aria-pressed="true"]');
    if (!row) return;
    // Scroll only the inspector. scrollIntoView could move the chart and time controls.
    const top = list.getBoundingClientRect().top + list.clientTop;
    const bottom = top + list.clientHeight;
    const bounds = row.getBoundingClientRect();
    if (bounds.top < top) list.scrollTop -= top - bounds.top;
    else if (bounds.bottom > bottom) list.scrollTop += bounds.bottom - bottom;
  }, [data.event, tab, day.date, open]);
  return (
    <aside
      ref={panel}
      className={"st-card rp-inspector" + (detail ? " ri-drawer" : "")}
      aria-label={detail ? "调仓详情" : "组合检查栏"}
      onClickCapture={onPause}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.repeat && e.target instanceof HTMLButtonElement) e.preventDefault();
      }}
    >
      {detail ? (
        <div className="ri-detail-head">
          <div className="ri-heading">
            <h2>调仓详情</h2>
            <button ref={focusDetail} onClick={detail.close}>
              关闭详情
            </button>
          </div>
          <small>
            {detail.source} · 组合 {data.group + 1} · {day.date}
          </small>
          <p role="status">{detail.summary ?? "查看当日第 " + ((data.event ?? 0) + 1) + " 笔成交"}</p>
        </div>
      ) : (
        <>
          <div className="ri-heading">
            <small>当前组合 · {data.group + 1}</small>
            {method && (
              <small className="ri-badge" title={method.name + " v" + method.version}>
                <span>{method.name}</span> v{method.version}
              </small>
            )}
          </div>
          <h2>{tab === "概览" ? "持仓概览" : tab}</h2>
          <small>随策略 · {method?.rebalance === "hold" ? "初选持有" : "每日调仓"} · 每组独立本金</small>
          <div onKeyDown={moveSegmentFocus} role="group" aria-label="检查栏" className="ri-tabs">
            {tabs.map((t) => (
              <button key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="ri-body" role="region" ref={body} tabIndex={0} aria-label={tab + "内容"}>
        <div key={day.date}>
          {tab === "概览" ? (
            <Overview {...props} />
          ) : tab === "调仓记录" ? (
            <Records {...props} />
          ) : (
            <>
              {props.planError && <PlanRecovery error={props.planError} trigger={body} />}
              <Stats {...data} />
            </>
          )}
        </div>
      </div>
      <small>
        估值截止 {day.date} · {day.executionThrough ? "执行至 " + day.executionThrough : "尚未执行"}
      </small>
    </aside>
  );
}
