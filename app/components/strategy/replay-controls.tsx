import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { Replay, ReplaySource } from "../../lib/contracts/strategy-replay";
import type { useReplay } from "./use-replay";

export function usePlayback(
  state: ReturnType<typeof useReplay>,
  last: number,
  active: boolean,
  onComplete?: (data: Replay) => void,
) {
  const { data, change, busy, error } = state;
  const [speed, setSpeed] = useState(1);
  const [run, setRun] = useState<
    { source: "target"; to: number; dates: string[]; showResults?: boolean } | { source: "play"; to: number }
  >();
  const composing = useRef(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  // Stopping cancels navigation immediately, even if the final step is already in flight.
  const finalStep = useRef<{ id: string; group: number; version: number; date: string } | null>(null);
  const pause = useCallback(() => {
    finalStep.current = null;
    cancel.current?.();
    setRun(undefined);
  }, []);
  const current = data?.progress[data.group];
  const failed = data?.progress.some((p) => p.failure);
  const past = current && current.view < current.revision;
  const ready = !!data && active && !past && !failed && !error && data.common < last;
  function step(source: ReplaySource, date?: string) {
    if (data && !busy) void change({ action: "step", source, expected: data.common }, date);
  }
  function toggle() {
    if (run) pause();
    else if (ready && !busy) setRun({ source: "play", to: last });
  }
  // Stop before a retry can clear the error and revive a previous target.
  if (run && (!ready || !data || data.common >= run.to)) setRun(undefined);
  useLayoutEffect(() => {
    const pending = finalStep.current;
    if (!pending) return;
    if (busy && active && !error) return;
    finalStep.current = null;
    if (
      active &&
      !document.hidden &&
      !error &&
      data &&
      data.id === pending.id &&
      data.group === pending.group &&
      data.version === pending.version + 1 &&
      data.common === last &&
      current?.view === last &&
      data.progress.every((p) => !p.failure && p.revision === last && p.date === pending.date)
    )
      onComplete?.(data);
  });
  useLayoutEffect(() => {
    if (!run || !data || busy) return;
    const advance = () => {
      if (document.hidden) pause();
      else if (run.source === "target") {
        const date = run.dates[data.common + 1];
        if (run.showResults && data.common + 1 === last) {
          finalStep.current = { id: data.id, group: data.group, version: data.version, date };
        }
        step("target", date);
      } else step("play");
    };
    if (run.source === "target") {
      const frame = requestAnimationFrame(advance);
      cancel.current = () => cancelAnimationFrame(frame);
    } else {
      const timer = window.setTimeout(advance, 1000 / speed);
      cancel.current = () => window.clearTimeout(timer);
    }
    return () => {
      cancel.current?.();
      cancel.current = undefined;
    };
  });
  useEffect(() => {
    const start = () => {
      composing.current = true;
      pause();
    };
    const end = () => {
      composing.current = false;
    };
    const keys = (e: KeyboardEvent) => {
      if (
        !active ||
        e.defaultPrevented ||
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing ||
        composing.current ||
        e.keyCode === 229 ||
        e.code !== "Space" ||
        document.querySelector("dialog[open]")
      )
        return;
      if (
        e.target instanceof Element &&
        e.target.closest("button,select,input,textarea,a,summary,[contenteditable],[role=textbox]")
      )
        return;
      e.preventDefault();
      toggle();
    };
    const input = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest("input,textarea,[role=textbox],[contenteditable]"))
        pause();
    };
    document.addEventListener("keydown", keys);
    document.addEventListener("compositionstart", start);
    document.addEventListener("compositionend", end);
    document.addEventListener("focusin", input);
    window.addEventListener("blur", pause);
    window.addEventListener("pagehide", pause);
    document.addEventListener("visibilitychange", pause);
    return () => {
      document.removeEventListener("keydown", keys);
      document.removeEventListener("compositionstart", start);
      document.removeEventListener("compositionend", end);
      document.removeEventListener("focusin", input);
      window.removeEventListener("blur", pause);
      window.removeEventListener("pagehide", pause);
      document.removeEventListener("visibilitychange", pause);
    };
  });
  return { speed, setSpeed, run, setRun, pause, past, failed, step, toggle, ready };
}

type Controls = {
  controlsRef: Ref<HTMLElement>;
  resumeAction?: Ref<HTMLButtonElement | null>;
  dates: string[];
  data: Replay;
  busy: boolean;
  blocked: boolean;
  playback: ReturnType<typeof usePlayback>;
  view: (revision: number, event?: number) => void;
  returning?: boolean;
  fromComparison: boolean;
  result: () => void;
};
export function ReplayControls({
  controlsRef,
  resumeAction,
  dates,
  data,
  busy,
  blocked,
  playback,
  view,
  result,
  returning,
  fromComparison,
}: Controls) {
  const dialog = useRef<HTMLDialogElement>(null);
  const revealDialog = useRef<HTMLDialogElement>(null);
  const revealing = playback.run?.source === "target" && playback.run.showResults;
  const last = dates.length - 1;
  const [target, setTarget] = useState(last);
  const { common, progress, group } = data;
  const current = progress[group];
  const { run, pause, toggle, speed, setSpeed, past, step, failed, ready, setRun } = playback;
  const done = common === last;
  const disabled = busy || blocked;
  const revealAction = useRef<HTMLButtonElement>(null);
  const stepAction = useRef<HTMLButtonElement>(null);
  useImperativeHandle<HTMLButtonElement | null, HTMLButtonElement | null>(
    resumeAction,
    () => (done ? revealAction.current : stepAction.current),
  );
  const pendingStopFocus = useRef(false);
  // An in-flight stop disables its own button until the last submitted day settles.
  useLayoutEffect(() => {
    if (!pendingStopFocus.current) return;
    const cancel = () => {
      pendingStopFocus.current = false;
    };
    if (blocked || document.hidden || !document.hasFocus()) return cancel();
    if (!busy) {
      cancel();
      if (document.activeElement === document.body) revealAction.current?.focus();
      return;
    }
    document.addEventListener("focusin", cancel, true);
    document.addEventListener("pointerdown", cancel, true);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      document.removeEventListener("focusin", cancel, true);
      document.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [blocked, busy, revealing]);
  const dateSelect = useRef<HTMLSelectElement>(null);
  const pendingDateFocus = useRef<number | null>(null);
  function viewDate(revision: number, source: EventTarget) {
    pendingDateFocus.current = document.activeElement === source ? revision : null;
    view(revision);
  }
  // Disabling the initiating control can drop focus to the body while the view loads.
  useLayoutEffect(() => {
    const revision = pendingDateFocus.current;
    if (revision === null) return;
    const cancel = () => {
      pendingDateFocus.current = null;
    };
    if (blocked) return cancel();
    if (!busy) {
      cancel();
      if (current.view === revision && document.activeElement === document.body) dateSelect.current?.focus();
      return;
    }
    document.addEventListener("focusin", cancel, true);
    document.addEventListener("pointerdown", cancel, true);
    return () => {
      document.removeEventListener("focusin", cancel, true);
      document.removeEventListener("pointerdown", cancel, true);
    };
  }, [blocked, busy, current.view]);
  return (
    <section
      ref={controlsRef}
      tabIndex={-1}
      className="st-card rp-tools"
      aria-label="逐日回放"
      onKeyDown={(e) => {
        if (e.repeat && e.key === "Enter" && e.target instanceof HTMLButtonElement) e.preventDefault();
      }}
    >
      <div className="st-actions">
        <select
          ref={dateSelect}
          aria-label="正在查看"
          value={current.view}
          disabled={disabled}
          onPointerDown={pause}
          onFocus={pause}
          onChange={(e) => viewDate(+e.currentTarget.value, e.currentTarget)}
        >
          {dates.slice(0, current.revision + 1).map((d, i) => (
            <option value={i} key={d}>
              {d}
            </option>
          ))}
        </select>
        <button className="rp-play" disabled={revealing || (!run && (!ready || busy))} onClick={toggle}>
          {run && !revealing ? "暂停" : "播放"}
        </button>
        {past ? (
          <button
            key="latest"
            ref={stepAction}
            className="st-primary"
            onClick={(e) => viewDate(current.revision, e.currentTarget)}
            disabled={disabled}
          >
            返回最新
          </button>
        ) : (
          <button
            ref={stepAction}
            className="st-primary"
            disabled={!ready || busy || !!run}
            onClick={() => step("step")}
          >
            下一交易日
          </button>
        )}
        <select aria-label="播放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
          {[0.5, 1, 2, 4].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        {done ? (
          <button ref={revealAction} onClick={result} disabled={disabled}>
            {fromComparison ? "返回比较" : returning ? "返回阶段结果" : "查看结果"}
          </button>
        ) : (
          <button
            onClick={() => {
              pause();
              setTarget(last);
              dialog.current?.showModal();
            }}
            disabled={!ready || busy || !!run}
          >
            指定截止
          </button>
        )}
        {!done && (
          <button
            ref={revealAction}
            className="rp-reveal"
            disabled={!revealing && (!ready || busy || !!run)}
            onClick={(e) => {
              if (!revealing) return revealDialog.current?.showModal();
              pendingStopFocus.current = busy && document.activeElement === e.currentTarget;
              pause();
            }}
          >
            {revealing ? "停止展开" : "展开剩余行情"}
          </button>
        )}
        <span role="status">
          {past && "回看中"}
          {past && (failed || done) && " · "}
          {failed && "部分失败"}
          {done && "已完成"}
          {!past &&
            !failed &&
            !done &&
            (run ? (run.source === "target" ? "展开中" : "播放中") : common ? "已暂停" : "待开始")}{" "}
          · {common} / {run?.to ?? last} 日
        </span>
      </div>
      <dialog
        className="st-card rp-sheet"
        aria-labelledby="rp-reveal"
        aria-describedby="rp-consequence"
        ref={revealDialog}
      >
        <h2 id="rp-reveal">展开剩余行情</h2>
        <p id="rp-consequence">将展示从当前进度到计划结束日的行情与结果，之后回看会保留已看后续标记。</p>
        <p>
          所有组合将从 {dates[common + 1]} 逐日推进至 {dates[last]}，共 {last - common}{" "}
          个交易日。已看记录无法撤销，中途停止保留已提交日。
        </p>
        <div className="st-actions">
          <button onClick={() => revealDialog.current?.close()}>取消</button>
          <button
            className="st-primary"
            disabled={!ready || busy || !!run}
            onClick={() => {
              revealDialog.current?.close();
              setRun({ source: "target", to: last, dates, showResults: true });
            }}
          >
            展开并查看结果
          </button>
        </div>
      </dialog>
      <dialog className="st-card rp-sheet" aria-labelledby="rp-unfold" ref={dialog}>
        <h2 id="rp-unfold">指定展开截止日</h2>
        <p>
          所有组合将从 {dates[common + 1]} 逐日推进至 {dates[target]}，共 {target - common}{" "}
          个交易日。每完成一天都会记录已看日期、时间和来源，无法撤销。中途暂停保留已提交日。
        </p>
        <label>
          展开至{" "}
          <select aria-label="展开至" value={target} onChange={(e) => setTarget(+e.target.value)}>
            {dates.slice(common + 1).map((date, i) => (
              <option key={date} value={common + 1 + i}>
                {date}
              </option>
            ))}
          </select>
        </label>
        <div className="st-actions">
          <button onClick={() => dialog.current?.close()}>取消</button>
          <button
            className="st-primary"
            onClick={() => {
              dialog.current?.close();
              setRun({ source: "target", to: target, dates });
            }}
          >
            确认展开
          </button>
        </div>
      </dialog>
    </section>
  );
}
