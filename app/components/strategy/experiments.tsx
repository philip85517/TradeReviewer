"use client";

import { moveSegmentFocus } from "./segment-keys";
import { type RefObject, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { Catalog } from "../../lib/contracts/strategy-catalog";
import { sampleInstant } from "../../lib/contracts/strategy-window";
import { coverageBias } from "./experiment-coverage";
import type { Experiment } from "../../lib/contracts/strategy-experiments";
import { AnalysisWorkspace, type LibraryActions } from "./analysis-workspace";
import { FilterPopover } from "./filter-popover";
import "./experiments.css";

export type OpenExperiment = Experiment & { createdGroup?: number };

export type SaveReceipt = { id: string; copy: boolean };

type Props = Partial<LibraryActions> & {
  items: Experiment[];
  saveReceiptRef?: RefObject<SaveReceipt | undefined>;
  noticeRef?: RefObject<HTMLElement | null>;
  catalog: Catalog;
  current?: OpenExperiment;
  active: boolean;
  open: (item: Experiment) => void;
  back: () => void;
  create: () => void;
  copy: (item: Experiment) => void;
  library: () => void;
  demo: () => void;
};

const actions = {
  草稿: "继续编辑",
  未开始: "进入实验",
  暂停: "继续观察",
  完成: "查看结果",
  失败: "查看原因",
};
const terms = { "1w": "1周", "1m": "1个月", "3m": "3个月", "6m": "半年", "12m": "1年" };
const pageSize = 10;

function displayName(name: string) {
  return name.trim() || "未命名实验";
}

// Use the whole immutable ID, including for copies saved at the same instant.
// If short codes collide, append just the ID positions that distinguish them.
export function draftCodes(items: Experiment[]) {
  const buckets = new Map<string, string[]>();
  for (const { draft, status } of items) {
    if (status !== "草稿") continue;
    let hash = 2166136261;
    for (const char of draft.id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    const code = "#" + (hash & 0xffffff).toString(16).toUpperCase().padStart(6, "0");
    const bucket = buckets.get(code);
    if (bucket) bucket.push(draft.id);
    else buckets.set(code, [draft.id]);
  }
  const codes = new Map<string, string>();
  for (const [code, ids] of buckets) {
    if (ids.length === 1) codes.set(ids[0], code);
    else {
      const suffixes = ids.map(() => "");
      for (let i = 0; i < ids[0].length; i++) {
        if (ids.every((id) => id[i] === ids[0][i])) continue;
        ids.forEach((id, j) => { suffixes[j] += id[i]; });
        if (new Set(suffixes).size === ids.length) break;
      }
      ids.forEach((id, j) => codes.set(id, code + "-" + suffixes[j].toUpperCase()));
    }
  }
  return codes;
}

function versions(item: Experiment, catalog: Catalog) {
  return item.draft.groups.map(({ id, version }) => {
    const method =
      item.preview?.groups.find((g) => g.method.id === id && g.method.version === version)?.method ??
      catalog.methods.find((m) => m.id === id && m.version === version);
    return `${method?.name ?? id} v${version}`;
  });
}

function progress(item: Experiment) {
  if (item.status === "草稿") return `第 ${item.draft.step} / 4 步`;
  const dates = item.runs
    .map((r) => r.date)
    .filter(Boolean)
    .sort();
  if (!dates.length) return "进度未知";
  return dates[0] === dates.at(-1) ? `截至 ${dates[0]}` : `最早进度 ${dates[0]}`;
}

function quality(item: Experiment) {
  if (!item.preview && item.draft.universe === "sample-gaps")
    return item.draft.coverageToken ? "覆盖偏差 · 排除 C（待复核）" : "证券池缺口待确认";
  if (!item.preview) return item.status === "草稿" ? "待预览" : "覆盖未知";
  return (item.preview.window.partial ? "区间部分覆盖" : "区间完整") + coverageBias(item.preview.coverage);
}

function RunDetail({
  compose,
  reload,
  active,
  item,
  catalog,
  back,
  copy,
}: Partial<LibraryActions> & {
  active: boolean;
  item: OpenExperiment;
  catalog: Catalog;
  back: () => void;
  copy: (item: Experiment) => void;
}) {
  const { draft, status, preview, runs } = item;
  const names = versions(item, catalog);
  const [view, setView] = useState(status === "完成" && runs[0]?.netAsset !== undefined ? "结果" : "观察");

  const [index, setIndex] = useState(0);
  const run = runs[index];
  const plan = preview?.groups[index];
  const allocation = draft.groups[index];
  const aligned = runs.length > 1 && runs.every((r) => r.date && r.date === runs[0].date);
  if (preview && runs.length && runs.length === draft.groups.length)
    return (
      <AnalysisWorkspace
        {...{ active, item, names, back, copy, catalog, compose, reload }}
        createdGroup={item.createdGroup}
      />
    );
  return (
    <section className="sc-stack ex-detail">
      <header>
        <div className="st-actions">
          <button onClick={back}>返回我的实验</button>
          <button onClick={() => copy(item)}>复制为新实验</button>
        </div>
        <h1 tabIndex={-1}>{draft.name || "未命名实验"}</h1>
        <p>
          {status} · {draft.market} 合成样本 · {draft.date} {draft.time}{" "}
          {draft.timeZone === "UTC" ? "UTC" : "上海时间"} · {terms[draft.term]} ·{" "}
          {draft.blind ? "盲看" : "非盲看"} · {quality(item)}
        </p>
      </header>
      {status === "失败" && (
        <div className="st-hint" role="alert">
          <strong>{item.failure || "未记录失败原因"}</strong>
          <p>已停在最后保存的进度。可返回列表，或复制实验后重新核对设置。</p>
        </div>
      )}
      <div className="st-actions" onKeyDown={moveSegmentFocus}>
        {status === "完成" &&
          ["观察", "结果", "比较"].map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
              {v}
            </button>
          ))}
        {view !== "比较" && runs.length > 1 && (
          <select aria-label="查看组合" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {runs.map((r, i) => (
              <option key={r.id} value={i}>
                {i + 1} · {names[i] ?? r.id}
              </option>
            ))}
          </select>
        )}
        <span>已保存进度 · 只读 · 金额单位 CNY</span>
      </div>
      <div className="st-grid">
        <section className="st-card">
          {view === "比较" ? (
            <>
              <h2>组合比较</h2>
              {runs.length < 2 ? (
                <p>至少需要两个组合才能比较。</p>
              ) : !aligned ? (
                <p>各组合保存日期不同，无法进行同日比较。</p>
              ) : (
                <>
                  {runs.map((r, i) => (
                    <div className="ex-compare" key={r.id}>
                      <strong>{names[i] ?? r.id}</strong>
                      <span>{r.date}</span>
                      <span>初始资金 {draft.groups[i]?.cash ?? "—"}</span>
                      <span>净资产 {r.netAsset}</span>
                      <span>现金 {r.cash}</span>
                    </div>
                  ))}
                  <p>各组合独立使用初始资金，当前仅并列显示同日余额。</p>
                </>
              )}
            </>
          ) : run?.netAsset !== undefined ? (
            <>
              <h2>
                {view === "结果" ? "期末结果" : "观察进度"} · {names[index] ?? run.id}
              </h2>
              <dl>
                <div>
                  <dt>保存日期</dt>
                  <dd>{run.date || "—"}</dd>
                </div>
                <div>
                  <dt>净资产</dt>
                  <dd>{run.netAsset}</dd>
                </div>
                <div>
                  <dt>现金</dt>
                  <dd>{run.cash}</dd>
                </div>
                <div>
                  <dt>持仓标的</dt>
                  <dd>{run.holdings} 个</dd>
                </div>
              </dl>
              {view === "观察" && plan && (
                <>
                  <h3>起点计划 · 仅供核对</h3>
                  <p>
                    {plan.message} · 目标现金 {plan.cashWeight}%
                  </p>
                  {plan.rows
                    .filter((r) => r.quantity > 0)
                    .map((r) => (
                      <p key={r.symbol}>
                        {r.symbol} · {r.quantity} 股 · 目标 {r.weight}%
                      </p>
                    ))}
                </>
              )}
            </>
          ) : (
            <p>没有可读取的运行进度。</p>
          )}
        </section>
        <aside className="st-card">
          <h2>锁定设置</h2>
          <dl>
            <div>
              <dt>组合数</dt>
              <dd>{draft.groups.length}</dd>
            </div>
            <div>
              <dt>计划起止</dt>
              <dd>{preview ? `${preview.window.start} 至 ${preview.window.actualEnd}` : "—"}</dd>
            </div>
            {view !== "比较" && allocation && (
              <>
                <div>
                  <dt>初始资金</dt>
                  <dd>{allocation.cash}</dd>
                </div>
                <div>
                  <dt>佣金 / 税 / 滑点</dt>
                  <dd>
                    {allocation.fee}% / {allocation.tax}% / {allocation.slippage}%
                  </dd>
                </div>
              </>
            )}
          </dl>
          <p>样本区间 2023-12-01 至 2025-06-30</p>
          {preview && <small>快照 {preview.snapshot}</small>}
        </aside>
      </div>
    </section>
  );
}

export function Experiments({
  compose,
  reload,
  items,
  saveReceiptRef,
  noticeRef,
  catalog,
  current,
  active,
  open,
  back,
  create,
  copy,
  library,
  demo,
}: Props) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("最近更新");
  const [page, setPage] = useState(1);
  const [inlineReceipt, setInlineReceipt] = useState<SaveReceipt>();
  const [copyId, setCopyId] = useState<string>();
  const descriptionPrefix = useId();
  const receipt = useRef<HTMLElement>(null);
  const source = useRef<{ element: HTMLElement; y: number; row?: string } | null>(null);
  const lastControl = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const key = current?.draft.id;
  function clearReceipt() {
    setCopyId(undefined);
    setInlineReceipt(undefined);
  }
  if ((!active || key) && (copyId || inlineReceipt)) clearReceipt();

  function changePage(next: number) {
    clearReceipt();
    setPage(next);
  }

  function leave(element: HTMLElement, action: () => void) {
    source.current = {
      element,
      y: window.scrollY,
      row: element.closest<HTMLElement>("[data-experiment]")?.dataset.experiment,
    };
    action();
  }
  const codes = draftCodes(items);
  const nameCounts = new Map<string, number>();
  for (const { draft } of items) {
    const name = displayName(draft.name).replace(/\s+/g, " ");
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const needle = query.trim().toLowerCase();
  const exactCode = /^#[a-f0-9]{6}(?:-[a-f0-9-]+)?$/.test(needle) ? needle.toUpperCase() : undefined;
  const filtered = items
    .filter((item) => {
      if (status && status !== item.status) return false;
      if (!needle) return true;
      if (exactCode) return codes.get(item.draft.id) === exactCode;
      return [item.draft.name, item.draft.date, ...versions(item, catalog)].some((s) =>
        s.toLowerCase().includes(needle),
      );
    })
    .sort((a, b) => {
      const byDate = (Date.parse(sampleInstant(a.draft)) || 0) - (Date.parse(sampleInstant(b.draft)) || 0);
      return sort === "起点最早"
        ? byDate
        : sort === "起点最新"
          ? -byDate
          : b.updatedAt.localeCompare(a.updatedAt);
    });
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visiblePage = Math.min(page, pages);
  const visible = filtered.slice((visiblePage - 1) * pageSize, visiblePage * pageSize);

  const listPage = key ? 0 : visiblePage;
  const savedIndex = useEffectEvent((id: string) => filtered.findIndex((item) => item.draft.id === id));
  useLayoutEffect(() => {
    if (!active) return;
    const saved = source.current;
    if (key) {
      root.current?.querySelector("h1")?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    } else if (saveReceiptRef?.current || saved) {
      const confirmed = saveReceiptRef?.current;
      if (confirmed) {
        const index = savedIndex(confirmed.id);
        const targetPage = Math.floor(index / pageSize) + 1;
        if (index >= 0 && targetPage !== listPage) {
          setPage(targetPage);
          return;
        }
      }
      const row = confirmed?.id ?? saved?.row;
      const trigger = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-experiment]") ?? [])
        .find((element) => element.dataset.experiment === row)
        ?.querySelector("button");
      if (confirmed?.copy && trigger && copyId !== confirmed.id) {
        // Measure the final action cell before deciding whether the notice fits.
        setCopyId(confirmed.id);
        return;
      }
      const notice = noticeRef?.current;
      if (confirmed && trigger && notice && !inlineReceipt &&
          trigger.getBoundingClientRect().bottom + 12 - notice.getBoundingClientRect().top > window.innerHeight) {
        // Lay out the short visual receipt before the single focus and scroll handoff.
        setInlineReceipt(confirmed);
        return;
      }
      source.current = null;
      if (confirmed && saveReceiptRef) {
        saveReceiptRef.current = undefined;
        const target = trigger ?? search.current;
        if (target) {
          target.focus({ preventScroll: true });
          const bottom = window.scrollY + (receipt.current ?? target).getBoundingClientRect().bottom;
          // Keep the list position if the saved draft, feedback and action fit there.
          const first = receipt.current ? target.closest("article") : notice;
          const top = window.scrollY + (first ?? target).getBoundingClientRect().top;
          const preferred = !confirmed.copy && saved?.row === confirmed.id ? saved.y : 0;
          window.scrollTo(0, Math.max(0, Math.min(preferred, Math.floor(top)), Math.ceil(bottom + 12 - window.innerHeight)));
        }
        return;
      }
      if (!saved) return;
      const control =
        saved.element.isConnected && !saved.element.matches(":disabled")
          ? saved.element
          : (trigger ?? search.current);
      control?.focus({ preventScroll: true });
      window.scrollTo(0, saved.y);
    }
  }, [active, key, saveReceiptRef, listPage, noticeRef, inlineReceipt, copyId]);

  return (
    <div ref={root} className="ex-root">
      {current ? (
        <RunDetail
          key={key + String(!!current.runs[0]?.netAsset)}
          active={active}
          compose={compose}
          reload={reload}
          item={current}
          catalog={catalog}
          back={back}
          copy={copy}
        />
      ) : (
        <div className="sc-stack ex-list">
          <header className="sc-heading">
            <h1>我的实验</h1>
            <p>查看已保存的研究进度，或新建实验并选择策略。当前使用 CN-SH 合成样本。</p>
            <nav onKeyDown={moveSegmentFocus} aria-label="策略台">
              <button data-segment onClick={(e) => leave(lastControl.current ?? e.currentTarget, library)}>
                策略库
              </button>
              <button data-segment aria-current="page" onClick={() => window.scrollTo(0, 0)}>
                我的实验
              </button>
              <button className="st-primary" onClick={(e) => leave(e.currentTarget, create)}>
                新建实验
              </button>
            </nav>
          </header>
          <div
            onFocusCapture={(e) => {
              lastControl.current = e.target;
            }}
            className="ex-body"
          >
            <div className="ex-tools">
              <label>
                搜索实验
                <input
                  ref={search}
                  type="search"
                  value={query}
                  placeholder="实验名称、#编号、策略版本或起点日期"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    changePage(1);
                  }}
                />
              </label>
              <FilterPopover
                label="实验筛选"
                summary={status || "全部状态"}
                apply={(draft) => {
                  setStatus(String(draft.get("status")));
                  changePage(1);
                }}
              >
                <label>
                  实验状态
                  <select aria-label="实验状态" name="status" defaultValue={status}>
                    <option value="">全部状态</option>
                    {Object.keys(actions).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </FilterPopover>
              <select
                aria-label="实验排序"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  changePage(1);
                }}
              >
                <option>最近更新</option>
                <option>起点最新</option>
                <option>起点最早</option>
              </select>
              {(query || status) && (
                <button
                  onClick={() => {
                    setQuery("");
                    setStatus("");
                    changePage(1);
                    search.current?.focus();
                  }}
                >
                  清除筛选
                </button>
              )}
            </div>
            <div className="st-actions ex-title">
              <h2>实验列表</h2>
              <small role="status">{filtered.length} 条记录 · 打开不会自动推进</small>
            </div>
            {visible.length ? (
              <>
                <div className="ex-table">
                  <div className="ex-row ex-head" aria-hidden="true">
                    <span>名称</span>
                    <span>状态</span>
                    <span>起点与期限</span>
                    <span>策略版本</span>
                    <span>下一步</span>
                  </div>
                  {visible.map((item) => {
                    const { draft, status } = item;
                    const names = versions(item, catalog);
                    const name = displayName(draft.name);
                    const code = codes.get(draft.id);
                    const duplicate = (nameCounts.get(name.replace(/\s+/g, " ")) ?? 0) > 1;
                    const description = descriptionPrefix + draft.id;
                    const savedCopy = status === "草稿" && draft.id === copyId;
                    return (
                      <article
                        key={draft.id}
                        className="ex-row"
                        data-saved-copy={savedCopy || undefined}
                        data-experiment={draft.id}
                      >
                        <div className="ex-name">
                          <strong>{name}</strong>
                          <small>
                            {progress(item)}
                            {code && <span className={duplicate ? "ex-code ex-duplicate" : "ex-code"}>{code}</span>}
                          </small>
                          {item.lastView && item.lastView.date !== item.runs[item.lastView.group]?.date && (
                            <small>组合 {item.lastView.group + 1} 上次查看 {item.lastView.date}</small>
                          )}
                        </div>
                        <span className="ex-badge" data-status={status}>
                          {status === "完成" ? "已完成" : status}
                        </span>
                        <div className="ex-date">
                          {draft.date || "日期待定"} · {terms[draft.term]}
                          <small>
                            {draft.time || "时间待定"} · {draft.timeZone === "UTC" ? "UTC" : "上海时间"}
                          </small>
                        </div>
                        <div className="ex-method">
                          <span title={names.join("、")}>
                            {names[0] || "未选择"}
                            {names.length > 1 && ` 等 ${names.length} 组`}
                          </span>
                          <small>
                            {draft.groups.length} 个组合 · {quality(item)}
                          </small>
                        </div>
                        <div className="ex-action">
                          {code && (
                            <span hidden id={description}>
                              {savedCopy ? "刚另存的副本" : "草稿"}「{name}」 {code}
                            </span>
                          )}
                          {savedCopy && (
                            <span aria-hidden="true" className="ex-copy-label">
                              <span>刚另存的副本</span>
                              <span>回车编辑副本</span>
                            </span>
                          )}
                          <button
                            aria-describedby={code ? description : undefined}
                            onClick={(e) => leave(e.currentTarget, () => open(item))}
                          >
                            {actions[status]}
                          </button>
                        </div>
                        {draft.id === inlineReceipt?.id && (
                          <strong ref={receipt} className="ex-receipt" aria-hidden="true">
                            {inlineReceipt.copy ? "已另存副本，原草稿未修改。" : "草稿已保存。"} {code}
                          </strong>
                        )}
                      </article>
                    );
                  })}
                </div>
                {pages > 1 && (
                  <nav aria-label="实验分页" className="sc-pager">
                    <button disabled={visiblePage === 1} onClick={() => changePage(visiblePage - 1)}>
                      上一页
                    </button>
                    <span>
                      {visiblePage} / {pages}
                    </span>
                    <button disabled={visiblePage === pages} onClick={() => changePage(visiblePage + 1)}>
                      下一页
                    </button>
                  </nav>
                )}
              </>
            ) : (
              <div className="st-card ex-empty">
                {items.length ? (
                  <h3>没有符合条件的实验</h3>
                ) : (
                  <>
                    <h3>还没有实验</h3>
                    <p>选择上方的“新建实验”，设置研究起点并选择策略。</p>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="ex-demo">
            <button onClick={(e) => leave(e.currentTarget, demo)}>固定演示</button>
            <small>查看旧版复盘清单和演示运行</small>
          </div>
        </div>
      )}
    </div>
  );
}
