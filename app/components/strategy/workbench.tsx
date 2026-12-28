"use client";

import { useEffect, useRef, useState } from "react";
import type { StrategyDefinition, StrategyDefinitionInput, StrategyRun } from "../../lib/contracts/strategy";
import { DefinitionEditor } from "./definition-editor";
import { strategyApi as api, matchesSave, UnconfirmedSave } from "./strategy-api";
import { RunPanel } from "./run-panel";
import { LinkedReviews, readReviewPosition } from "./linked-reviews";
import { ChecklistPreview, DemoPreview } from "./demo-preview";
import type { StrategyDemoPreview } from "../../lib/strategy/strategy-demo-preview";
import "./workbench.css";

const storageKey = "strategy:selected";
function remember(id: string) {
  try { sessionStorage.setItem(storageKey, id); } catch { /* navigation still works */ }
}

export function StrategyWorkbench({ demoPreview }: { demoPreview: StrategyDemoPreview }) {
  const [items, setItems] = useState<StrategyDefinition[]>([]);
  const [selected, setSelected] = useState<StrategyDefinition>();
  const [run, setRun] = useState<StrategyRun>();
  const [editor, setEditor] = useState<"new" | "edit">();
  const [pendingCheck, setPendingCheck] = useState<StrategyDefinitionInput>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [linked, setLinked] = useState(false);
  const [position, setPosition] = useState<ReturnType<typeof readReviewPosition>>();
  const linkedTrigger = useRef<HTMLButtonElement>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const definitions = await api.list();
      let last = "";
      try { last = sessionStorage.getItem(storageKey) ?? ""; } catch { /* select first */ }
      const source = readReviewPosition();
      const current = definitions.find(d => d.id === (source?.strategy ?? last)) ?? definitions[0];
      const restored = current && await api.latest(current);
      if (cancelled) return;
      if (source && source.strategy === current?.id) {
        setPosition(source);
        setLinked(true);
      }
      setItems(definitions);
      setSelected(current);
      setRun(restored);
      setBusy(false);
    }
    void load().catch(e => {
      if (!cancelled) { setError(e.message); setBusy(false); }
    });
    return () => { cancelled = true; };
  }, [attempt]);

  async function execute(work: () => Promise<void>) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "请求失败，请重试");
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function choose(definition: StrategyDefinition | undefined, active?: StrategyRun) {
    remember(definition?.id ?? "");
    setSelected(definition);
    setRun(active);
  }
  useEffect(() => {
    if (editor || busy || !editorTrigger.current) return;
    if (document.activeElement === document.body) editorTrigger.current.focus({ preventScroll: true });
    editorTrigger.current = null;
  }, [editor, busy]);

  const previous = editor === "edit" ? selected : undefined;
  function saved(next: StrategyDefinition) {
    setItems([next, ...items.filter(d => d.id !== next.id)]);
    choose(next);
    setPendingCheck(undefined);
    setEditor(undefined);
  }
  function save(input: StrategyDefinitionInput) {
    void execute(async () => {
      try {
        saved(await api.save(input, previous));
      } catch (e) {
        if (e instanceof UnconfirmedSave) setPendingCheck(input);
        throw e;
      }
    });
  }
  function verifySave() {
    if (!pendingCheck) return;
    void execute(async () => {
      const definitions = await api.list();
      const candidates = definitions.filter(d => previous ? d.id === previous.id && d.version !== previous.version
        : d.name === pendingCheck.name && !items.some(old => old.id === d.id));
      if (candidates.length === 1 && matchesSave(candidates[0], pendingCheck, previous)) {
        saved(candidates[0]);
      } else if (candidates.length) {
        setError("列表中有其他变更。请复制草稿后刷新核对，避免重复提交。");
      } else {
        setPendingCheck(undefined);
        setError("暂未查到本次保存。请确认未写入后再提交。");
      }
    });
  }
  function remove() {
    if (!selected || !window.confirm(`确认删除策略“${selected.name}”？已保存的运行记录将保留。`)) return;
    void execute(async () => {
      await api.remove(selected);
      const remaining = items.filter(d => d.id !== selected.id);
      setItems(remaining);
      choose(remaining[0]);
      if (remaining[0]) setRun(await api.latest(remaining[0]));
    });
  }
  const open = (action: "new" | "edit", trigger: HTMLButtonElement) => {
    setError("");
    editorTrigger.current = trigger;
    setEditor(action);
  };
  const closeEditor = () => {
    setPendingCheck(undefined);
    setEditor(undefined);
    setError("");
  };
  const checklist = selected && selected.kind !== "daily-relative-strength-demo";
  return <main className="st-workbench">
    <header className="st-heading" onKeyDown={e => {
      if (e.key === "Enter" && e.repeat && e.target instanceof HTMLButtonElement) e.preventDefault();
    }}>
      <div><h1>策略工作台</h1><p>{checklist ? "复盘清单 · 历史绑定按版本保留" : "日涨幅轮动（演示） · 双标的模拟行情 · 人民币"}</p></div>
      <div className="st-actions">
        {selected && <>
          <select aria-label="选择策略" value={selected.id} disabled={busy}
            onChange={e => {
              const item = items.find(d => d.id === e.target.value)!;
              void execute(async () => choose(item, await api.latest(item)));
            }}>
            {items.map(d => <option key={d.id} value={d.id}>{d.name} · v{d.version}</option>)}
          </select>
          <button ref={linkedTrigger} disabled={busy} aria-haspopup="dialog" onClick={() => setLinked(true)}>关联复盘</button>
          <button disabled={busy} onClick={e => open("edit", e.currentTarget)}>编辑</button>
          <button disabled={busy} onClick={remove}>删除</button>
        </>}
        <button className="st-primary" disabled={busy || (!items.length && !!error)}
          onClick={e => open("new", e.currentTarget)}>新建策略</button>
      </div>
    </header>
    {linked && selected && <LinkedReviews definition={selected} position={position} close={() => {
      setLinked(false);
      setPosition(undefined);
      const state = { ...history.state };
      delete state.strategyReview;
      history.replaceState(state, "", "/strategy");
      requestAnimationFrame(() => linkedTrigger.current?.focus({ preventScroll: true }));
    }} />}
    {!editor && error && <div className="st-error" role="alert">{error}
      <button disabled={busy} onClick={() => { setBusy(true); setError(""); setAttempt(a => a + 1); }}>重新读取</button>
    </div>}
    {editor && <DefinitionEditor definition={editor === "edit" ? selected : undefined}
      busy={busy} error={error} verify={pendingCheck ? verifySave : undefined} save={save} cancel={closeEditor} />}
    {selected && run ? <RunPanel key={run.id} definition={selected} run={run} preview={demoPreview}
      busy={busy} suspended={linked || !!editor || !!error}
      advance={() => execute(async () => setRun(await api.advance(run)))}
      view={date => execute(async () => setRun(await api.view(run, date)))} /> :
      checklist ? <ChecklistPreview definition={selected} /> :
      selected ? <DemoPreview definition={selected} preview={demoPreview} busy={busy || !!error}
        start={() => void execute(async () => setRun(await api.start(selected)))} /> :
        <section className="st-card st-start">
          <h2>{busy ? "正在读取策略…" : error ? "策略暂不可用" : "尚未创建策略"}</h2>
          {!busy && !error && <p>新建策略，保存入场、风控和退出检查清单后，观察逐日调仓。</p>}
        </section>}
    <p className="st-caption">高市值 · 流动性 · 周线回撤 EMA20　暂缺可核验的历史市值与真实成交额，尚未开放运行。</p>
  </main>;
}
