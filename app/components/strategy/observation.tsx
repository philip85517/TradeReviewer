import { moveSegmentFocus } from "./segment-keys";
import { amount, compactAmount } from "./replay-amount";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Decimal from "decimal.js";
import { coverageBias } from "./experiment-coverage";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { Replay, ReplayLocation } from "../../lib/contracts/strategy-replay";
import { ReplayChart } from "./replay-chart";
import { MetricCard } from "./metric-card";
import { useReplay } from "./use-replay";
import { useResizeFocus } from "./use-resize-focus";
import { ReplayControls, usePlayback } from "./replay-controls";
import { ReplayConfig } from "./replay-config";
import { ReplayInspector } from "./replay-inspector";
import { isPartialWeek } from "./replay-chart-data";
import { chartPreference, rememberObservation } from "./replay-preferences";
import "./observation.css";

function metricPercent(value: Decimal, signed = false) {
  if (value.isZero()) return "0.00%";
  const sign = signed && value.gt(0) ? "+" : "";
  if (value.abs().lt("0.000001")) return value.lt(0) ? ">-0.000001%" : "<0.000001%";
  const digits = value.abs().lt("0.005") ? value.toFixed(6).replace(/0+$/, "") : value.toFixed(2);
  return sign + digits + "%";
}

function Metrics({ data }: { data: Replay }) {
  const initial = new Decimal(data.days[0].book.netAsset);
  const book = data.days.at(-1)!.book;
  const asset = new Decimal(book.netAsset);
  const fullAsset = amount(asset);
  const assetText = fullAsset.length <= 13 ? fullAsset : compactAmount(asset);
  let high = initial,
    drawdown = new Decimal(0);
  for (const day of data.days) {
    high = Decimal.max(high, day.book.netAsset);
    drawdown = Decimal.min(drawdown, new Decimal(day.book.netAsset).minus(high).div(high));
  }
  const gain = asset.minus(initial).div(initial).times(100);
  const gainText = metricPercent(gain, true);
  const drawdownText = metricPercent(drawdown.times(100));
  const positionText = asset.gt(0) ? metricPercent(asset.minus(book.cash).div(asset).times(100)) : "—";
  return (
    <div className="st-metrics">
      <MetricCard
        label="净资产"
        value={assetText}
        tone={assetText.length > 11 ? "rp-wide-asset" : ""}
        hint={`查看日现金与持仓市值之和，合计 ${fullAsset}。`}
      />
      <MetricCard
        label="累计收益"
        value={gainText}
        tone={(gain.gt(0) ? "up" : gain.lt(0) ? "down" : "") + (gainText.length > 8 ? " st-long-value" : "")}
        hint="查看日净资产相对初始本金的变动。"
      />
      <MetricCard
        label="最大回撤"
        value={drawdownText}
        tone={(drawdown.lt(0) ? "down" : "") + (drawdownText.length > 8 ? " st-long-value" : "")}
        hint="从起点至查看日，净资产相对此前峰值的最大跌幅。"
      />
      <MetricCard
        label="仓位"
        value={positionText}
        tone={positionText.length > 8 ? "st-long-value" : ""}
        hint="持仓市值占查看日净资产的比例。"
      />
    </div>
  );
}
type Props = {
  item: Experiment;
  names: string[];
  back: () => void;
  copy: (item: Experiment) => void;
  createdGroup?: number;
  initial?: ReplayLocation & { version: number };
  fromComparison: boolean;
  result: (data: Replay, mode?: "latest") => void;
  active: boolean;
};
const sources = {
  step: "单步",
  play: "播放",
  retry: "重试",
  target: "快速展开",
  view: "回看",
  group: "切换组合",
  copy: "复制",
};
type PlanView = { symbol: string; source: Replay; preserveChart?: boolean };
type ResumeIntent = "pending" | "cancelled" | null;
export function useRecoveryFocus(error: string, active: boolean, resumeRef?: React.RefObject<ResumeIntent>) {
  const button = useRef<HTMLButtonElement>(null);
  const previous = useRef("");
  useEffect(() => {
    if (error === previous.current) return;
    previous.current = error;
    if (!error) return;
    // A failed recovery consumes its own intent, including any intervening user cancellation.
    const cancelled = resumeRef?.current === "cancelled";
    if (resumeRef) resumeRef.current = null;
    if (cancelled || !active || document.hidden || !document.hasFocus()) return;
    // Chrome can still report a newly disabled button before dispatching blur.
    const focused = document.activeElement;
    if (focused === document.body || focused?.matches("button:disabled")) button.current?.focus();
  }, [error, active, resumeRef]);
  return button;
}

export function Observation(props: Props) {
  const { item, back, active } = props;
  // Group zero already opens by default. Keep that read free of a view write.
  const state = useReplay(item.draft.id, props.initial, props.createdGroup || undefined);
  const { data, error, reload, canRetry, retry } = state;
  const playback = usePlayback(state, item.preview!.window.dates.length, active, (latest) =>
    props.result(latest, "latest"),
  );
  // A result link owns only its first confirmed day. Never revive it by navigating back.
  const [entryVersion, setEntryVersion] = useState<number | null>();
  const target = props.initial;
  if (data && target?.detail && entryVersion !== null && data.version !== entryVersion) {
    if (
      data.group !== target.group ||
      data.days.at(-1)?.revision !== target.revision ||
      (entryVersion === undefined ? data.event !== target.event : data.event == null)
    )
      setEntryVersion(null);
    else if (entryVersion === undefined) setEntryVersion(data.version);
  }
  const heading = useRef<HTMLHeadingElement>(null);
  const pendingCreation = useRef(props.createdGroup !== undefined && !props.initial);
  useLayoutEffect(() => {
    if (!pendingCreation.current) return;
    const cancel = () => {
      pendingCreation.current = false;
    };
    if (!active || error || document.hidden || document.querySelector("dialog[open], .st-info-popover")) return cancel();
    if (data) {
      cancel();
      if (document.activeElement === document.body) heading.current?.focus();
      return;
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("focusin", cancel, options);
    document.addEventListener("pointerdown", cancel, options);
    document.addEventListener("keydown", cancel, options);
    document.addEventListener("visibilitychange", cancel, options);
    window.addEventListener("blur", cancel, { signal: controller.signal });
    return () => controller.abort();
  }, [active, data, error]);
  const groupSelect = useRef<HTMLSelectElement>(null);
  const pendingGroupFocus = useRef<number | null>(null);
  // A pending request disables the old selector before the new group mounts.
  useLayoutEffect(() => {
    const target = pendingGroupFocus.current;
    if (target === null) return;
    const cancel = () => {
      pendingGroupFocus.current = null;
    };
    if (!active || error) return cancel();
    if (!state.busy) {
      cancel();
      if (data?.group === target && document.activeElement === document.body) groupSelect.current?.focus();
      return;
    }
    document.addEventListener("focusin", cancel);
    document.addEventListener("pointerdown", cancel);
    return () => {
      document.removeEventListener("focusin", cancel);
      document.removeEventListener("pointerdown", cancel);
    };
  }, [active, data, error, state.busy]);
  // Workspace remounts on group changes. Only the original event entry owns focus.
  const pendingDetailFocus = useRef(!!props.initial?.detail);
  const focusDetail = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button || !pendingDetailFocus.current) return;
      pendingDetailFocus.current = false;
      if (active && document.activeElement === document.body) {
        button.focus({ preventScroll: true });
        button.scrollIntoView?.({ block: "nearest" });
      }
    },
    [active],
  );
  useEffect(() => {
    rememberObservation(item.draft.id);
  }, [item.draft.id]);
  const pendingResume = useRef<ResumeIntent>(null);
  const recoveryButton = useRecoveryFocus(error, active, pendingResume);
  const resumeAction = useRef<HTMLButtonElement>(null);
  function recover(button: HTMLButtonElement, request: () => unknown) {
    pendingResume.current = active && document.activeElement === button ? "pending" : "cancelled";
    void request();
  }
  // The error row disappears when a request starts. Only resume if focus stayed unclaimed.
  useLayoutEffect(() => {
    if (!pendingResume.current || error) return;
    const cancel = () => {
      pendingResume.current = "cancelled";
    };
    if (!active || document.hidden || !document.hasFocus()) cancel();
    if (!state.busy) {
      const pending = pendingResume.current === "pending";
      pendingResume.current = null;
      if (!pending) return;
      const action = resumeAction.current;
      if (document.activeElement === document.body && action && !action.disabled) action.focus();
      return;
    }
    if (pendingResume.current === "cancelled") return;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("focusin", cancel, options);
    document.addEventListener("pointerdown", cancel, options);
    document.addEventListener("visibilitychange", cancel, options);
    window.addEventListener("blur", cancel, { signal: controller.signal });
    return () => controller.abort();
  }, [active, error, state.busy]);
  const recovery = error && (
    <div
      className="st-hint st-actions"
      role="alert"
      onKeyDown={(e) => {
        if (e.repeat && e.key === "Enter") e.preventDefault();
      }}
    >
      {error}{" "}
      {canRetry && (
        <button ref={recoveryButton} onClick={(e) => recover(e.currentTarget, retry)}>
          重试原请求
        </button>
      )}
      <button ref={canRetry ? undefined : recoveryButton} onClick={(e) => recover(e.currentTarget, reload)}>
        重新读取
      </button>
    </div>
  );
  return (
    <>
      {!data && recovery}
      {data ? (
        <Workspace
          key={data.group}
          {...props}
          state={state}
          recovery={recovery}
          resumeAction={resumeAction}
          playback={playback}
          data={data}
          focusDetail={focusDetail}
          detailOpen={entryVersion != null}
          closeDetail={() => setEntryVersion(null)}
          heading={heading}
          groupSelect={groupSelect}
          selectGroup={(group) => {
            playback.pause();
            pendingGroupFocus.current = document.activeElement === groupSelect.current ? group : null;
            void state.change({ action: "group", group });
          }}
        />
      ) : (
        <section>
          <button onClick={back}>返回我的实验</button>
          {!error && " 正在读取进度…"}
        </section>
      )}
    </>
  );
}

function Workspace({
  item,
  names,
  back,
  copy,
  result,
  initial,
  fromComparison,
  state,
  playback,
  data,
  focusDetail,
  detailOpen,
  closeDetail,
  heading,
  groupSelect,
  selectGroup,
  recovery,
  resumeAction,
}: Props & {
  resumeAction: React.RefObject<HTMLButtonElement | null>;
  recovery: React.ReactNode;
  state: ReturnType<typeof useReplay>;
  playback: ReturnType<typeof usePlayback>;
  data: Replay;
  focusDetail: (button: HTMLButtonElement | null) => void;
  detailOpen: boolean;
  closeDetail: () => void;
  heading: React.RefObject<HTMLHeadingElement | null>;
  groupSelect: React.RefObject<HTMLSelectElement | null>;
  selectGroup: (group: number) => void;
}) {
  const { draft, preview } = item;
  const { group, progress, days, seen, common } = data;
  const { start, dates } = preview!.window;
  const identity = draft.id + ":" + group,
    key = "strategy:chart:" + identity;
  const [chart, setChart] = useState(() =>
    initial?.group === group && initial.symbol
      ? { symbol: initial.symbol, weekly: false }
      : chartPreference(key),
  );
  const reportButton = useRef<HTMLButtonElement>(null);
  const controls = useResizeFocus<HTMLElement>();

  const [location, setLocation] = useState(initial ? 1 : 0);
  const { busy, change, error } = state;
  const { pause, past, failed, step } = playback;
  const disabled = busy || !!error;
  const symbol = Object.hasOwn(data.bars, chart.symbol) ? chart.symbol : "";
  const weekly = chart.weekly;
  const day = days.at(-1)!;
  const current = progress[group];
  const history = days.flatMap((d) =>
    d.book.fills.map((fill, event) => ({ revision: d.revision, event, fill, date: d.date })),
  );
  const selected = history.findIndex((h) => h.revision === current.view && h.event === data.event);
  const previous = history[selected < 0 ? history.length - 1 : selected - 1];
  const [planView, setPlanView] = useState<PlanView>();
  // A new replay snapshot confirms the view. A reload only refreshes the saved progress.
  if (planView && planView.source !== data) {
    setPlanView(undefined);
    if (!planView.preserveChart) {
      setChart({ symbol: planView.symbol, weekly });
      setLocation((n) => n + 1);
    }
  }
  const initialChart = useRef(chart);
  useLayoutEffect(() => {
    if (chart === initialChart.current) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(chart));
    } catch {
      /* Optional display preference. */
    }
  }, [chart, key]);
  function display(symbol: string, weekly: boolean) {
    pause();
    if (planView) setPlanView({ ...planView, preserveChart: true });
    setChart({ symbol, weekly });
  }
  function view(revision: number, event?: number) {
    pause();
    if (disabled) return;
    setLocation((n) => n + 1);
    void change({ action: "view", revision, event });
  }
  function inspect(revision: number, event?: number, stock?: string) {
    if (disabled) return;
    const target =
      stock ?? (event === undefined ? undefined : days[revision]?.book.fills[event]?.instrumentId);
    if (target) display(target, weekly);
    view(revision, event);
  }
  const duplicate = () => {
    pause();
    copy({ ...item, seen: seen ?? undefined });
  };
  function dismissDetail() {
    closeDetail();
    (reportButton.current?.disabled ? controls.current : reportButton.current)?.focus();
  }
  const workspace = (
    <section
      className="rp"
      onKeyDown={(e) => {
        if (
          !detailOpen ||
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.repeat ||
          e.key !== "Escape" ||
          document.querySelector("dialog[open], .st-info-popover")
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        dismissDetail();
      }}
    >
      <header className="st-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>{draft.name || "未命名实验"}</h1>
          <p>
            {draft.market} 合成样本 · {draft.blind ? "历史盲看" : "非盲看"} · {start} 至 {dates.at(-1)}
            {preview!.window.partial ? " · 部分覆盖" : ""}
            {coverageBias(preview!.coverage)}
          </p>
        </div>
        <div className="st-actions">
          <button
            onClick={() => {
              pause();
              back();
            }}
          >
            返回我的实验
          </button>
          <select
            ref={groupSelect}
            aria-label="查看组合"
            value={group}
            onPointerDown={pause}
            onChange={(e) => selectGroup(+e.target.value)}
            disabled={disabled}
          >
            {names.map((name, i) => (
              <option key={i} value={i}>
                {i + 1} · {name}
              </option>
            ))}
          </select>
          <button
            ref={reportButton}
            onKeyDown={(e) => {
              if (e.repeat && e.key === "Enter") e.preventDefault();
            }}
            disabled={busy}
            onClick={() => {
              pause();
              result(data);
            }}
          >
            {initial ? (fromComparison ? "返回比较" : "返回阶段结果") : "阶段结果"}
          </button>
          <ReplayConfig item={item} group={group} copy={duplicate} pause={pause} busy={disabled} />
          <button
            type="button"
            className="st-analysis-skip"
            onClick={() => {
              pause();
              const tools = controls.current;
              (tools?.querySelector<HTMLButtonElement>("button.st-primary:enabled") ?? tools)?.focus();
            }}
          >
            跳到时间控制
          </button>
          <button disabled={disabled} onClick={duplicate}>
            复制为新实验
          </button>
        </div>
      </header>
      {failed && (
        <div className="st-hint" role="alert">
          <div className="rp-row">
            <strong>共同进度停在 {[start, ...dates][common]}，已提交的组合不会重复执行。</strong>
            <button disabled={disabled || (past && current.view !== common)} onClick={() => step("retry")}>
              重试失败组合
            </button>
          </div>
          {progress.map((p, i) => (
            <p key={i}>
              {names[i]} · 已完成至 {p.date}{" "}
              {p.failure ? (
                " · " + p.failure.date + " " + p.failure.reason
              ) : p.revision > common && p.view < p.revision ? (
                <button
                  disabled={disabled}
                  onClick={() => (i === group ? view(p.revision) : change({ action: "group", group: i }))}
                >
                  查看该组后续并记录已看
                </button>
              ) : null}
            </p>
          ))}
        </div>
      )}
      <div onClickCapture={pause}>
        <Metrics data={data} />
      </div>
      <div className="st-grid">
        <div>
          <section className="st-card rp-plot">
            <div className="rp-row">
              <h2>
                {symbol ? symbol + " · K 线" : "组合净值"}
                {symbol && !day.book.holdings[symbol]?.quantity && <small> · 当前组合未持有</small>}
              </h2>
              <div className="st-actions" onKeyDown={moveSegmentFocus}>
                <select
                  aria-label="查看图表"
                  value={symbol}
                  onPointerDown={pause}
                  onChange={(e) => display(e.target.value, weekly)}
                >
                  <option value="">组合净值</option>
                  {Object.keys(data.bars).map((s) => (
                    <option key={s} value={s}>
                      {s} · K 线
                    </option>
                  ))}
                </select>
                <button aria-pressed={!weekly} onClick={() => display(symbol, false)}>
                  日线
                </button>
                <button aria-pressed={weekly} onClick={() => display(symbol, true)}>
                  周线
                </button>
              </div>
            </div>
            <div className="rp-cut">
              <strong>正在查看 {day.date}</strong>
              <span>行情截至 {day.date}</span>
              <span>{day.executionThrough ? "成交已处理至 " + day.executionThrough : "尚未处理成交"}</span>
              {weekly && isPartialWeek(data, symbol) && <span>本周未完成 · 仅展示</span>}
            </div>
            {symbol && !data.bars[symbol].length ? (
              <div className="rp-canvas">原快照缺少完整开高低收，请切回组合净值。</div>
            ) : (
              <ReplayChart
                data={data}
                symbol={symbol}
                weekly={weekly}
                identity={identity}
                onSelect={view}
                onInteract={pause}
                locationRequest={location}
              />
            )}
          </section>
          <ReplayControls
            controlsRef={controls}
            resumeAction={resumeAction}
            data={data}
            busy={busy}
            blocked={!!error}
            playback={playback}
            view={view}
            dates={[start, ...dates]}
            result={() => {
              pause();
              result(data);
            }}
            returning={!!initial}
            fromComparison={fromComparison}
          />
          <div className="st-actions rp-events">
            <button
              type="button"
              className="st-analysis-skip"
              disabled={busy}
              onClick={() => {
                pause();
                reportButton.current?.focus();
              }}
            >
              跳到结果与配置
            </button>
            <button
              disabled={disabled || !previous}
              onClick={() => previous && inspect(previous.revision, previous.event)}
            >
              上一笔成交
            </button>
            <button
              disabled={disabled || !current.revision}
              onClick={() => {
                pause();
                display("", weekly);
                setLocation((n) => n + 1);
                void change({ action: "nextFill" });
              }}
            >
              下一笔成交
            </button>
            <button
              disabled={disabled || !current.view}
              onClick={(event) => {
                if (event.detail === 0) controls.current?.focus();
                view(0);
              }}
            >
              回到起点
            </button>
            {data.notice && <span role="status">{data.notice}</span>}
            {seen ? (
              <span>
                {seen.date > day.date ? "已看后续至" : "已看至"} {seen.date} · {sources[seen.source]} ·{" "}
                {new Date(seen.at).toLocaleString("zh-CN", { hour12: false })}
              </span>
            ) : (
              <span>推进会记录已看日期，回看不会清除记录。</span>
            )}
          </div>
        </div>
        <ReplayInspector
          focusDetail={focusDetail}
          detail={
            detailOpen && initial?.detail
              ? {
                  summary: data.event === initial.event ? initial.detail : undefined,
                  source: fromComparison ? "比较" : "阶段结果",
                  close: dismissDetail,
                }
              : undefined
          }
          item={item}
          data={data}
          busy={disabled}
          onPause={pause}
          onSelect={inspect}
          onPlanSelect={(symbol) => {
            if (disabled) return;
            pause();
            setPlanView({ symbol, source: data });
            void change({ action: "view", revision: day.revision });
          }}
          planError={
            planView && error
              ? {
                  symbol: planView.symbol,
                  message: error,
                  retry: state.canRetry ? state.retry : undefined,
                  reload: () => {
                    setPlanView({ ...planView, preserveChart: true });
                    void state.reload();
                  },
                }
              : undefined
          }
        />
      </div>
    </section>
  );
  return (
    <>
      {!planView && recovery}
      {workspace}
    </>
  );
}
