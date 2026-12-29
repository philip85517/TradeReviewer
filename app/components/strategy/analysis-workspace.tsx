import { useEffect, useRef, useState } from "react";
import type { Catalog, Method, SaveMethod } from "../../lib/contracts/strategy-catalog";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import type { ReplayLocation, ResultSnapshot } from "../../lib/contracts/strategy-replay";
import { rememberObservation } from "./replay-preferences";
import { Observation, useRecoveryFocus } from "./observation";
import { Composer } from "./compose";
import { revealReportFocus } from "./comparison";
import type { ComparisonUpdate } from "./comparison-preferences";
import { Report } from "./report";

export type LibraryActions = {
  compose: (command: SaveMethod) => Promise<Method>;
  reload: () => Promise<void>;
};
type Props = Partial<LibraryActions> & {
  item: Experiment;
  createdGroup?: number;
  names: string[];
  back: () => void;
  copy: (item: Experiment) => void;
  active: boolean;
  catalog: Catalog;
};

function PreviousComparison({ update, group }: { update: NonNullable<ComparisonUpdate>; group: number }) {
  const { dates, preferences: { start, end, mode, selected, filter, pair } } = update;
  const included = selected.flatMap((on, i) => on ? [i + 1] : []);
  return (
    <div className="st-hint">
      <p><strong>原比较条件 · {mode}</strong>　起始收盘 {dates[start]} · 原结果截止 {dates[end]}</p>
      <p>纳入 {included.length} 组{included.length > 0 && `（${included.join("、")}） · 突出第 ${group + 1} 组`}</p>
      <p>标的筛选 · {filter || "全部"}{pair && ` · 核对第 ${pair[0] + 1} 组减第 ${pair[1] + 1} 组`}</p>
    </div>
  );
}

export function AnalysisWorkspace(props: Props) {
  return <ExperimentAnalysis key={props.item.draft.id} {...props} />;
}

function ExperimentAnalysis(props: Props) {
  const { item, back, compose, reload, catalog } = props;
  const [entry, setEntry] = useState<{ group: number; update?: ComparisonUpdate } | undefined>(
    item.status === "完成" && item.runs[0].netAsset !== undefined ? { group: 0 } : undefined,
  );
  const [createdGroup, setCreatedGroup] = useState(props.createdGroup);
  const [location, setLocation] = useState<ReplayLocation & { version: number }>();
  const [snapshot, setSnapshot] = useState<ResultSnapshot>();
  const [comparison, setComparison] = useState(false);
  const [method, setMethod] = useState<Method>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const retryButton = useRecoveryFocus(error, props.active && !location && !method);
  const source = useRef<{ control: Element | null; y: number }>(null);
  function leave() {
    source.current = { control: document.activeElement, y: window.scrollY };
    window.scrollTo(0, 0);
  }
  function restore() {
    requestAnimationFrame(() => {
      const saved = source.current;
      window.scrollTo({ top: saved?.y ?? 0, behavior: "instant" });
      if (saved?.control instanceof HTMLElement && saved.control.isConnected) {
        saved.control.focus({ preventScroll: true });
        if (document.activeElement === saved.control) revealReportFocus(saved.control);
      }
    });
  }
  const id = item.draft.id;
  useEffect(() => {
    if (!entry) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/strategy/results?id=" + encodeURIComponent(id), {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = (await response.json()) as ResultSnapshot & { error?: { message: string } };
        if (!response.ok || data.id !== id) throw Error(data.error?.message || "读取结果失败");
        if (!controller.signal.aborted) setSnapshot(data);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "读取结果失败");
      }
    }
    void load();
    return () => controller.abort();
  }, [entry, id]);
  function refresh(group: number, update?: ComparisonUpdate) {
    setSnapshot(undefined);
    setError("");
    setNotice("");
    setEntry({ group, update });
    window.scrollTo(0, 0);
  }
  return (
    <>
      {(!entry || location) && (
        <Observation
          {...props}
          initial={location}
          createdGroup={createdGroup}
          fromComparison={comparison}
          result={(data, mode) => {
            setCreatedGroup(undefined);
            rememberObservation("");
            if (mode === "latest") {
              setLocation(undefined);
              setComparison(false);
              return refresh(data.group);
            }
            if (!location) return refresh(data.group);
            setLocation(undefined);
            if (
              snapshot &&
              (data.common !== snapshot.common ||
                data.seen?.date !== snapshot.seen?.date ||
                JSON.stringify(data.progress.map((g) => g.failure)) !==
                  JSON.stringify(snapshot.progress.map((g) => g.failure)))
            ) {
              setNotice("观察进度已变化，当前仍为原截止快照。更新结果可查看最新进度。");
            }
            if (snapshot) setSnapshot({ ...snapshot, version: data.version, seen: data.seen });
            restore();
          }}
        />
      )}
      {entry && (
        <div hidden={!!location || !!method}>
          {notice && <p role="status">{notice}</p>}
          {snapshot ? (
            <Report
              {...props}
              snapshot={snapshot}
              initialGroup={entry.group}
              update={entry.update}
              comparison={comparison}
              switchMode={setComparison}
              inspect={(target) => {
                leave();
                setLocation({ ...target, version: snapshot.version });
              }}
              refresh={refresh}
              duplicate={(m) => {
                leave();
                setMethod(m);
              }}
            />
          ) : (
            <section className="st-card sr-result-request" data-failed={!!error}>
              <header>
                <h1>{comparison ? "组合对比" : "阶段结果"} · {error ? "读取失败" : "读取中"}</h1>
                <p>{item.draft.name}</p>
              </header>
              {entry.update ? (
                <PreviousComparison update={entry.update} group={entry.group} />
              ) : (
                <p>第 {entry.group + 1} 组 · {props.names[entry.group]}</p>
              )}
              {error ? (
                <p role="alert">{error} · {comparison ? "比较结果尚未更新" : "尚未读取结果"}</p>
              ) : (
                <p role="status">正在读取已提交账本…</p>
              )}
              <div className="st-actions">
                {error && (
                  <>
                    <button className="st-primary" ref={retryButton} onClick={() => refresh(entry.group, entry.update)}>
                      重试
                    </button>
                    <button onClick={() => {
                      setError("");
                      setComparison(false);
                      setEntry(undefined);
                    }}>回放观察</button>
                  </>
                )}
                <button onClick={back}>返回我的实验</button>
              </div>
            </section>
          )}
        </div>
      )}
      {method && compose && reload && (
        <Composer
          catalog={catalog}
          method={method}
          copy
          copyOnly
          reload={reload}
          cancel={() => {
            setMethod(undefined);
            restore();
          }}
          save={async (command) => {
            const saved = await compose(command);
            setNotice("已保存到策略库 · " + saved.name + " v" + saved.version + "，原实验保持不变。");
            setMethod(undefined);
            restore();
          }}
        />
      )}
    </>
  );
}
