"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Catalog,
  ManagedPackage,
  ManagementCommand,
  Method,
  PackageKind,
} from "../../lib/contracts/strategy-catalog";
import { packageKinds } from "../../lib/contracts/strategy-catalog";
import { trapDialogTab } from "./dialog-focus";
import { moveSegmentFocus } from "./segment-keys";
import { FilterPopover } from "./filter-popover";
import "./catalog.css";

const PAGE_SIZE = 5;
const lifecycleLabels = { active: "未归档", all: "全部状态", archived: "已归档" };
const kindLabels: Record<PackageKind | "strategy", string> = {
  strategy: "完整策略",
  screen: "标的筛选",
  entry: "买入信号",
  exit: "止盈止损",
};
const kindShort: Record<PackageKind, string> = { screen: "筛选", entry: "入场", exit: "退出" };
type Detail = { type: "method"; item: Method; history: Method[] } | { type: "package"; item: ManagedPackage };
type SortKey = "manual" | "recent" | "oldest" | "name" | "nameDesc" | "references" | "referencesAsc";
type ListContext = {
  query: string;
  tag: string;
  source: string;
  lifecycle: "active" | "all" | "archived";
  sort: SortKey;
  page: number;
};

export type CatalogPanelProps = {
  catalog: Catalog;
  manage: (command: ManagementCommand) => Promise<void>;
  reload: () => Promise<void>;
  edit: (method: Method, copy: boolean) => void;
  initialMethod?: Method;
  onOpenChange?: (open: boolean) => void;
};

function dateValue(value: string): number | null {
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}
function refs(item: ManagedPackage) {
  return item.references.latest;
}
function formatRef(value: number | null) {
  return value === null ? "—" : `${value} 个`;
}
function compareNullableNumber(a: number | null, b: number | null, direction: 1 | -1) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * direction;
}
function compareText(a: string, b: string, direction: 1 | -1) {
  return a.localeCompare(b, "zh") * direction;
}
function compareMethod(a: Method, b: Method, sort: SortKey) {
  switch (sort) {
    case "oldest":
      return compareNullableNumber(dateValue(a.publishedAt), dateValue(b.publishedAt), 1);
    case "name":
      return compareText(a.name, b.name, 1);
    case "nameDesc":
      return compareText(a.name, b.name, -1);
    case "references":
      return compareNullableNumber(a.experiments, b.experiments, -1);
    case "referencesAsc":
      return compareNullableNumber(a.experiments, b.experiments, 1);
    case "recent":
    default:
      return compareNullableNumber(dateValue(a.publishedAt), dateValue(b.publishedAt), -1);
  }
}
function comparePackage(a: ManagedPackage, b: ManagedPackage, sort: SortKey) {
  switch (sort) {
    case "oldest":
      return compareNullableNumber(dateValue(a.publishedAt), dateValue(b.publishedAt), 1);
    case "name":
      return compareText(a.name, b.name, 1);
    case "nameDesc":
      return compareText(a.name, b.name, -1);
    case "references":
      return compareNullableNumber(refs(a), refs(b), -1);
    case "referencesAsc":
      return compareNullableNumber(refs(a), refs(b), 1);
    case "manual":
      return a.order - b.order;
    case "recent":
    default:
      return compareNullableNumber(dateValue(a.publishedAt), dateValue(b.publishedAt), -1);
  }
}
export function CatalogPanel({ catalog, manage, reload, edit, initialMethod, onOpenChange }: CatalogPanelProps) {
  const [tab, setTab] = useState<PackageKind | "strategy">("strategy");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const [source, setSource] = useState("all");
  const [lifecycle, setLifecycle] = useState<"active" | "all" | "archived">("active");
  const [sort, setSort] = useState<SortKey>("recent");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Detail>();

  const [order, setOrder] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [archive, setArchive] = useState<ManagedPackage>();
  const [managementNote, setManagementNote] = useState("");
  const [managementTags, setManagementTags] = useState("");
  const contexts = useRef<Partial<Record<PackageKind | "strategy", ListContext>>>({});
  const focus = useRef({ id: "", y: 0 });
  const lastSaved = useRef<Method | undefined>(undefined);
  const list = useRef<HTMLElement>(null);
  const openDetail = useCallback(
    (next: Detail) => {
      focus.current = { id: next.item.id, y: window.scrollY };
      setDetail(next);
      setError("");
      setMessage("");
      onOpenChange?.(true);
    },
    [onOpenChange],
  );
  useEffect(() => {
    if (!initialMethod || lastSaved.current === initialMethod) return;
    lastSaved.current = initialMethod;
    openDetail({
      type: "method",
      item: initialMethod,
      history: catalog.methods.filter((m) => m.id === initialMethod.id),
    });
    setMessage("已保存 " + initialMethod.name + " · v" + initialMethod.version);
  }, [initialMethod, catalog.methods, openDetail]);
  const full = !!detail || !!order;
  useEffect(() => {
    if (!full) return;
    window.scrollTo?.(0, 0);
    list.current?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [full, initialMethod]);
  function close() {
    setDetail(undefined);
    setOrder(undefined);
    setMessage("");
    setError("");
    onOpenChange?.(false);
    requestAnimationFrame(() => {
      const root = list.current;
      const el = Array.from(root?.querySelectorAll<HTMLElement>("[data-ref]") ?? []).find(
        (x) => x.dataset.ref === focus.current.id,
      );
      (el ?? root?.querySelector("input"))?.focus({ preventScroll: true });
      window.scrollTo?.(0, focus.current.y);
    });
  }
  async function commit(command: ManagementCommand) {
    if (busy) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await manage(command);
      if (command.type === "sort") {
        close();
        setSort("manual");
        try {
          localStorage.setItem("strategy:manual:" + command.kind, "true");
        } catch {}
      } else if (command.changes.archived !== undefined) {
        setArchive(undefined);
        if (detail) close();
        if (!command.changes.archived) setSort("manual");
      }
      setMessage("已保存管理信息");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setBusy(true);
    try {
      await reload();
      if (full) close();
      setError("");
      setMessage("已重新读取最新版本");
    } catch {
      setError("重新读取失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  function switchTab(next: PackageKind | "strategy") {
    const showList = () =>
      requestAnimationFrame(() => {
        const active = list.current?.querySelector<HTMLElement>("[aria-selected=true]");
        active?.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      });
    showList();
    if (next === tab) return;
    contexts.current[tab] = { query, tag, source, lifecycle, sort, page };
    const saved = contexts.current[next];
    setTab(next);
    setQuery(saved?.query ?? "");
    setTag(saved?.tag ?? "");
    setSource(saved?.source ?? "all");
    setLifecycle(saved?.lifecycle ?? "active");
    let preferred: SortKey = "recent";
    try {
      if (localStorage.getItem("strategy:manual:" + next)) preferred = "manual";
    } catch {}
    setSort(saved?.sort ?? preferred);
    setPage(saved?.page ?? 1);
    setMessage("");
    setError("");
  }
  const sources = useMemo(
    () =>
      [...new Set((tab === "strategy" ? catalog.methods : catalog.packages).map((item) => item.source))].sort(),
    [catalog, tab],
  );
  const items = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (tab === "strategy") {
      const latest = new Map<string, Method>();
      for (const method of catalog.methods) {
        const current = latest.get(method.id);
        if (!current || method.version > current.version) latest.set(method.id, method);
      }
      const rows = [...latest.values()].filter((item) => {
        const haystack = `${item.name} ${item.description} ${item.id} ${item.source}`.toLocaleLowerCase();
        return (source === "all" || item.source === source) && (!needle || haystack.includes(needle));
      });
      return rows
        .map((item, index) => ({ item, index }))
        .sort((a, b) => compareMethod(a.item, b.item, sort) || a.index - b.index)
        .map(({ item }) => item);
    }
    const rows = catalog.packages.filter((item) => {
      const haystack =
        `${item.name} ${item.description} ${item.id} ${item.source} ${item.tags.join(" ")}`.toLocaleLowerCase();
      return (
        item.kind === tab &&
        (!needle || haystack.includes(needle)) &&
        (!tag.trim() ||
          item.tags.some((value) => value.toLocaleLowerCase().includes(tag.trim().toLocaleLowerCase()))) &&
        (source === "all" || item.source === source) &&
        (lifecycle === "all" || (lifecycle === "archived" ? item.archived : !item.archived))
      );
    });
    return rows
      .map((item, index) => ({ item, index }))
      .sort((a, b) => {
        if (a.item.pinned !== b.item.pinned) return a.item.pinned ? -1 : 1;
        return comparePackage(a.item, b.item, sort) || a.index - b.index;
      })
      .map(({ item }) => item);
  }, [catalog, lifecycle, query, sort, source, tab, tag]);
  const methodHistory = useMemo(() => {
    const grouped = new Map<string, Method[]>();
    for (const method of catalog.methods)
      grouped.set(
        method.id,
        [...(grouped.get(method.id) ?? []), method].sort((a, b) => b.version - a.version),
      );
    return grouped;
  }, [catalog.methods]);
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = items.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const orderItems = useMemo(
    () =>
      tab === "strategy"
        ? []
        : catalog.packages
            .filter((item) => item.kind === tab && !item.archived)
            .sort((a, b) => (a.pinned === b.pinned ? a.order - b.order : a.pinned ? -1 : 1)),
    [catalog.packages, tab],
  );

  const change = (
    item: ManagedPackage,
    changes: Partial<Pick<ManagedPackage, "tags" | "note" | "archived" | "pinned">>,
  ) => void commit({ type: "manage", id: item.id, changes });
  const current = detail?.type === "package" ? catalog.packages.find((p) => p.id === detail.item.id) : undefined;
  const reset = () => {
    setSource("all");
    setTag("");
    setQuery("");
    setLifecycle("active");
    setPage(1);
    setSort("recent");
  };
  return (
    <section
      ref={list}
      className="sc-library"
      aria-label="策略库目录"
      onKeyDown={(e) => {
        if (full && !archive && !busy && e.key === "Escape") close();
      }}
    >
      {error && !archive && (
        <div role="alert" className="sc-error">
          {error}
          <button disabled={busy} onClick={refresh}>
            重新读取
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {detail ? (
        <DetailPanel
          key={detail.item.id + "@" + detail.item.version}
          detail={current ? { type: "package", item: current } : detail}
          managementNote={managementNote}
          managementTags={managementTags}
          setManagementNote={setManagementNote}
          setManagementTags={setManagementTags}
          busy={busy}
          onClose={close}
          onEdit={edit}
          onManage={change}
          onArchive={setArchive}
        />
      ) : order && tab !== "strategy" ? (
        <Ordering
          rows={order.map((id) => catalog.packages.find((p) => p.id === id)!)}
          setOrder={setOrder}
          cancel={close}
          save={() => void commit({ type: "sort", kind: tab, ids: order })}
          busy={busy}
        />
      ) : (
        <>
          <div className="sc-tabs" onKeyDown={moveSegmentFocus} role="tablist" aria-label="策略目录类型">
            {(["strategy", "screen", "entry", "exit"] as const).map((kind) => (
              <button
                key={kind}
                role="tab"
                id={`sc-tab-${kind}`}
                aria-selected={tab === kind}
                className={tab === kind ? "is-active" : ""}
                onClick={() => switchTab(kind)}
              >
                {kindLabels[kind]}
              </button>
            ))}
          </div>
          <div className="sc-tools st-card">
            <label className="sc-search">
              <span className="sr-only">搜索策略库</span>
              <input
                type="search"
                role="searchbox"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="搜索名称、说明、标签或标识"
              />
            </label>
            <FilterPopover
              label="策略库筛选"
              summary={[
                source === "all" ? "全部来源" : source,
                tab !== "strategy" && lifecycleLabels[lifecycle],
                tab !== "strategy" && tag && `标签 ${tag}`,
              ].filter(Boolean).join(" · ")}
              apply={(draft) => {
                setSource(String(draft.get("source")));
                if (tab !== "strategy") {
                  setTag(String(draft.get("tag")).trim());
                  setLifecycle(draft.get("lifecycle") as ListContext["lifecycle"]);
                }
                setPage(1);
              }}
            >
              {tab !== "strategy" && (
                <label>
                  标签筛选
                  <input aria-label="标签筛选" name="tag" defaultValue={tag} placeholder="标签" />
                </label>
              )}
              <label>
                来源筛选
                <select aria-label="来源筛选" name="source" defaultValue={source}>
                  <option value="all">全部来源</option>
                  {sources.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              {tab !== "strategy" && (
                <label>
                  生命周期筛选
                  <select aria-label="生命周期筛选" name="lifecycle" defaultValue={lifecycle}>
                    {Object.entries(lifecycleLabels).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
              )}
            </FilterPopover>
            <select
              aria-label="排序方式"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as SortKey);
                setPage(1);
              }}
            >
              <option value="recent">版本发布 · 最新优先</option>
              <option value="oldest">版本发布 · 最早优先</option>
              <option value="name">名称 · 升序</option>
              <option value="nameDesc">名称 · 降序</option>
              <option value="references">引用数 · 由多到少</option>
              <option value="referencesAsc">引用数 · 由少到多</option>
              {tab !== "strategy" && <option value="manual">置顶优先 · 手动顺序</option>}
            </select>
            <button onClick={reset}>重置</button>
          </div>
          <div className="sc-main-grid">
            <section
              className={"sc-list " + (tab === "strategy" ? "" : "sc-packages")}
              aria-labelledby="sc-list-title"
            >
              <div className="sc-section-head">
                <h2 id="sc-list-title">{kindLabels[tab]}</h2>
                <small>
                  {items.length} 个结果 {tab !== "strategy" && " · 置顶优先"}
                </small>
                {tab !== "strategy" && (
                  <button
                    disabled={!orderItems.length || busy}
                    data-ref="order"
                    onClick={() => {
                      focus.current = { id: "order", y: window.scrollY };
                      setOrder(orderItems.map((x) => x.id));
                      setMessage("");
                      setError("");
                      onOpenChange?.(true);
                    }}
                  >
                    整理顺序
                  </button>
                )}
              </div>
              {visible.length ? (
                <>
                  <div className="sc-table-head" aria-hidden="true">
                    {tab === "strategy" ? (
                      <>
                        <span>名称</span>
                        <span>版本</span>
                        <span>三包组成</span>
                      </>
                    ) : (
                      <span>包身份及版本</span>
                    )}
                    <span>引用</span>
                    <span>管理</span>
                  </div>
                  <div className="sc-rows">
                    {tab === "strategy"
                      ? (visible as Method[]).map((m) => (
                          <MethodRow
                            key={m.id}
                            method={m}
                            onOpen={() =>
                              openDetail({ type: "method", item: m, history: methodHistory.get(m.id)! })
                            }
                            onEdit={() => edit(m, false)}
                            onCopy={() => edit(m, true)}
                          />
                        ))
                      : (visible as ManagedPackage[]).map((item) => (
                          <PackageRow
                            key={item.id}
                            item={item}
                            busy={busy}
                            onOpen={() => {
                              setManagementNote(item.note);
                              setManagementTags(item.tags.join("、"));
                              openDetail({ type: "package", item });
                            }}
                            onPin={() => change(item, { pinned: !item.pinned })}
                            onArchive={() => {
                              setError("");
                              setArchive(item);
                            }}
                          />
                        ))}
                  </div>
                </>
              ) : (
                <div className="sc-empty">
                  <strong>
                    {query || tag || source !== "all" || lifecycle !== "active"
                      ? "没有符合条件的策略"
                      : "目录暂时为空"}
                  </strong>
                  <p>可重置筛选或切换目录。</p>
                </div>
              )}
              {totalPages > 1 && (
                <nav className="sc-pager" aria-label="目录分页">
                  <button disabled={safePage === 1} onClick={() => setPage(safePage - 1)}>
                    上一页
                  </button>
                  第 {safePage} / {totalPages} 页
                  <button disabled={safePage === totalPages} onClick={() => setPage(safePage + 1)}>
                    下一页
                  </button>
                </nav>
              )}
            </section>
            <aside className="sc-summary st-card">
              <h2>策略包目录</h2>
              <p>三类职责独立管理 · 计数只含已保存引用</p>
              {packageKinds.map((k) => {
                const rows = catalog.packages.filter((p) => p.kind === k && !p.archived);
                const count = rows.some((p) => p.references.latest === null)
                  ? "—"
                  : rows.reduce((sum, p) => sum + (refs(p) ?? 0), 0);
                return (
                  <button key={k} className={"sc-summary-row sc-" + k} onClick={() => switchTab(k)}>
                    <strong>{kindLabels[k]}策略包</strong>
                    <span>
                      <b>{rows.length} 个包</b>
                      <small>{count} 个策略引用</small>
                    </span>
                  </button>
                );
              })}
            </aside>
          </div>
          <section className="sc-manage st-card">
            <div className="sc-section-head">
              <h2>管理偏好</h2>
              <small>个人顺序不影响执行，管理操作不产生新版本</small>
            </div>
            <div className="sc-overview-actions">
              {packageKinds.map((k) => (
                <button key={k} onClick={() => switchTab(k)}>
                  管理{kindLabels[k]}包
                </button>
              ))}
              <span>
                已置顶 {catalog.packages.filter((x) => x.pinned).length} · 已归档{" "}
                {catalog.packages.filter((x) => x.archived).length}
              </span>
            </div>
            <p>在包目录中编辑标签、备注，或整理同组顺序。归档会隐藏新增选择，已有引用保留。</p>
          </section>
        </>
      )}
      {archive && (
        <ArchiveDialog
          item={archive}
          busy={busy}
          error={error}
          onCancel={() => {
            setArchive(undefined);
          }}
          onConfirm={() => change(archive, { archived: !archive.archived })}
        />
      )}
    </section>
  );
}
function MethodRow({
  method,
  onOpen,
  onEdit,
  onCopy,
}: {
  method: Method;
  onOpen: (trigger?: HTMLElement) => void;
  onEdit: () => void;
  onCopy: () => void;
}) {
  return (
    <article className="sc-row">
      <div className="sc-row-copy">
        <button
          className="sc-link"
          onClick={(event) => onOpen(event.currentTarget)}
          data-ref={method.id}
          aria-label={`查看${method.name}`}
        >
          {method.name}
        </button>
        <small>{method.description || method.source}</small>
      </div>
      <span className="sc-version">v{method.version}</span>
      <span className="sc-slots">
        筛选 v{method.slots.screen.version} · 入场 v{method.slots.entry.version} · 退出 v
        {method.slots.exit.version}
      </span>
      <span className="sc-refs">{method.experiments === null ? "—" : `${method.experiments} 个实验`}</span>
      <div className="sc-row-actions">
        <button onClick={onEdit}>编辑</button>
        <button onClick={onCopy}>复制</button>
      </div>
    </article>
  );
}
function PackageRow({
  item,
  busy,
  onOpen,
  onPin,
  onArchive,
}: {
  item: ManagedPackage;
  busy: boolean;
  onOpen: (trigger?: HTMLElement) => void;
  onPin: () => void;
  onArchive: () => void;
}) {
  return (
    <article className="sc-row sc-package-row">
      <div className="sc-row-copy">
        <button
          className="sc-link"
          onClick={(event) => onOpen(event.currentTarget)}
          data-ref={item.id}
          aria-label={`查看${item.name}`}
        >
          {item.name}
        </button>
        <small>{item.description}</small>
        <span className="sc-meta">
          {item.archived ? "已归档" : item.source} · {item.publishedAt} · v{item.version} ·{" "}
          {item.tags.length ? item.tags.join("、") : "无标签"}
        </span>
      </div>
      <span className="sc-refs">
        引用 {formatRef(item.references.latest)}
        <small>当前 {formatRef(item.references.current)}</small>
      </span>
      <div className="sc-row-actions">
        <button disabled={busy || item.archived} aria-pressed={item.pinned} onClick={onPin}>
          {item.pinned ? "已置顶" : "置顶"}
        </button>
        <button disabled={busy} onClick={onArchive}>
          {item.archived ? "恢复" : "归档"}
        </button>
      </div>
    </article>
  );
}
function DetailPanel({
  detail,
  managementNote,
  managementTags,
  setManagementNote,
  setManagementTags,
  busy,
  onClose,
  onEdit,
  onManage,
  onArchive,
}: {
  detail: Detail;
  managementNote: string;
  managementTags: string;
  setManagementNote: (value: string) => void;
  setManagementTags: (value: string) => void;
  busy: boolean;
  onClose: () => void;
  onEdit: (method: Method, copy: boolean) => void;
  onManage: (
    item: ManagedPackage,
    changes: Partial<Pick<ManagedPackage, "pinned" | "archived" | "tags" | "note">>,
  ) => void;
  onArchive: (item: ManagedPackage) => void;
}) {
  const [v, setV] = useState<number>();
  const [inspection, setInspection] = useState<{ kind: PackageKind; trigger: HTMLButtonElement }>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    if (typeof node.showModal === "function") node.showModal();
    else node.open = true;
  }, [inspection]);
  function closePackage() {
    dialog.current?.close?.();
    setInspection(undefined);
    inspection?.trigger.focus({ preventScroll: true });
  }
  if (detail.type === "method") {
    const method = detail.history.find((m) => m.version === v) ?? detail.item;
    const pkg = inspection && method.packages[inspection.kind];
    const slot = inspection && method.slots[inspection.kind];
    return (
      <section className="sc-detail st-card" aria-labelledby="sc-detail-title">
        <header>
          <div>
            <small>策略详情 · v{method.version}</small>
            <h2 tabIndex={-1} id="sc-detail-title">
              {method.name}
            </h2>
            <p>{method.description}</p>
          </div>
          <button aria-label="关闭详情" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="sc-detail-grid">
          <dl>
            <div>
              <dt>策略标识</dt>
              <dd>{method.id}</dd>
            </div>
            {method.sourceVersion && (
              <div>
                <dt>来源版本</dt>
                <dd>
                  {method.sourceVersion.id} · v{method.sourceVersion.version}
                </dd>
              </div>
            )}
            <div>
              <dt>来源</dt>
              <dd>{method.source}</dd>
            </div>
            <div>
              <dt>发布日期</dt>
              <dd>{method.publishedAt}</dd>
            </div>
            <div>
              <dt>调仓方式</dt>
              <dd>{method.rebalance === "daily" ? "每日" : "持有"}</dd>
            </div>
            <div>
              <dt>数量</dt>
              <dd>{method.quantity}</dd>
            </div>
            <div>
              <dt>实验引用</dt>
              <dd>{method.experiments === null ? "—" : `${method.experiments} 个`}</dd>
            </div>
          </dl>
          <div className="sc-detail-packages">
            <h3>三类规则包</h3>
            {(["screen", "entry", "exit"] as const).map((kind) => (
              <div className="sc-detail-package" key={kind}>
                <span className={`sc-kind-dot sc-${kind}`} />
                <div>
                  <strong>
                    {kindShort[kind]} · {method.packages[kind].name}
                  </strong>
                  <small>
                    v{method.slots[kind].version} · {method.slots[kind].preset} · {method.slots[kind].value}
                    {method.packages[kind].unit} · {method.packages[kind].description}
                  </small>
                </div>
                <button
                  aria-haspopup="dialog"
                  aria-label={`查看${method.packages[kind].name}包详情`}
                  onClick={(event) => setInspection({ kind, trigger: event.currentTarget })}
                >
                  详情
                </button>
              </div>
            ))}
            <h3 className="sc-history-title">历史版本</h3>
            <div className="sc-history">
              {detail.history.map((version) => (
                <div key={`${version.id}@${version.version}`}>
                  <button aria-pressed={version.version === method.version} onClick={() => setV(version.version)}>
                    v{version.version}
                  </button>
                  <span>{version.publishedAt.slice(0, 10)}</span>
                  <small>
                    {version.source} · {version.description}
                  </small>
                </div>
              ))}
            </div>
          </div>
        </div>
        <footer>
          <button onClick={onClose}>返回策略库</button>
          <button onClick={() => onEdit(method, true)}>创建副本</button>
          <button
            disabled={detail.history[0].version !== method.version}
            className="st-primary"
            onClick={() => onEdit(method, false)}
          >
            编辑策略
          </button>
        </footer>
        {pkg && slot && (
          <dialog
            ref={dialog}
            className="sc-package-dialog"
            aria-labelledby="sc-locked-package-title"
            onKeyDown={(event) => {
              trapDialogTab(event);
              if (event.key !== "Escape") return;
              event.stopPropagation();
              event.preventDefault();
              closePackage();
            }}
            onCancel={(event) => {
              event.preventDefault();
              closePackage();
            }}
          >
            <header>
              <div>
                <small>{kindLabels[pkg.kind]} · 只读详情</small>
                <h2 id="sc-locked-package-title">{pkg.name}</h2>
              </div>
              <button aria-label="关闭包详情" onClick={closePackage}>
                ×
              </button>
            </header>
            <div className="sc-package-body" role="region" aria-label="包说明与参数" tabIndex={0}>
              <p>{pkg.description || "未提供"}</p>
              <div className="sc-detail-fields">
                <dl>
                  {[
                    ["来源与版本", `${pkg.source} · ${pkg.id} · v${pkg.version}`],
                    ["生效参数", `${pkg.parameter} ${slot.value}${pkg.unit} · ${slot.preset}`],
                    ["参数范围", `${pkg.min} – ${pkg.max}${pkg.unit}`],
                    ["输入", pkg.input],
                    ["输出", pkg.output],
                    ["市场", pkg.market],
                    ["预热", pkg.warmup],
                    ["脚本", "无外部脚本"],
                    ["兼容性", pkg.compatibility],
                    ["执行语义", pkg.semantics],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value || "未提供"}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
            <footer>
              <button onClick={closePackage}>返回策略详情</button>
            </footer>
          </dialog>
        )}
      </section>
    );
  }
  const item = detail.item;
  return (
    <section className="sc-detail st-card" aria-labelledby="sc-detail-title">
      <header>
        <div>
          <small>{kindLabels[item.kind]} · 包身份详情</small>
          <h2 tabIndex={-1} id="sc-detail-title">
            {item.name}
          </h2>
          <p>{item.description}</p>
        </div>
        <button aria-label="关闭详情" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="sc-detail-grid">
        <dl>
          <div>
            <dt>包标识</dt>
            <dd>{item.id}</dd>
          </div>
          <div>
            <dt>导入日期</dt>
            <dd>{item.importedAt ?? "—"}</dd>
          </div>
          <div>
            <dt>当前版本</dt>
            <dd>v{item.version}</dd>
          </div>
          <div>
            <dt>首次开发</dt>
            <dd>{item.firstDevelopedAt}</dd>
          </div>
          <div>
            <dt>版本发布</dt>
            <dd>{item.publishedAt}</dd>
          </div>
          <div>
            <dt>引用策略数</dt>
            <dd>{formatRef(item.references.latest)}</dd>
          </div>
          <div>
            <dt>当前版本引用</dt>
            <dd>{formatRef(item.references.current)}</dd>
          </div>
          <div>
            <dt>历史版本引用</dt>
            <dd>{formatRef(item.references.historical)}</dd>
          </div>
          <div>
            <dt>锁定实验</dt>
            <dd>{formatRef(item.references.experiments)}</dd>
          </div>
        </dl>
        <div className="sc-detail-copy">
          <h3>规则与数据</h3>
          <p>{item.description}</p>
          <p>
            <strong>输入：</strong>
            {item.input}　<strong>输出：</strong>
            {item.output}
          </p>
          <p>
            <strong>市场：</strong>
            {item.market}　<strong>预热：</strong>
            {item.warmup}
          </p>
          <p>
            <strong>语义：</strong>
            {item.semantics}　<strong>兼容：</strong>
            {item.compatibility}
          </p>
          <h3 className="sc-history-title">历史版本</h3>
          <div className="sc-history">
            {[item, ...item.versions.filter((version) => version.version !== item.version)].map((version) => (
              <div key={`${version.id}@${version.version}`}>
                <strong>v{version.version}</strong>
                <span>{version.publishedAt.slice(0, 10)}</span>
                <small>{version.description}</small>
              </div>
            ))}
          </div>
          <label>
            标签
            <input
              value={managementTags}
              onChange={(e) => setManagementTags(e.target.value)}
              placeholder="用顿号分隔标签"
            />
          </label>
          <label>
            备注
            <textarea value={managementNote} onChange={(e) => setManagementNote(e.target.value)} rows={3} />
          </label>
          <button
            disabled={busy}
            onClick={() =>
              onManage(item, {
                tags: managementTags
                  .split(/[、,，]/)
                  .map((tag) => tag.trim())
                  .filter(Boolean),
                note: managementNote,
              })
            }
          >
            保存管理信息
          </button>
        </div>
      </div>
      <footer>
        <button onClick={onClose}>返回目录</button>
        <button disabled={busy || item.archived} onClick={() => onManage(item, { pinned: !item.pinned })}>
          {item.pinned ? "取消置顶" : "置顶"}
        </button>
        <button disabled={busy} onClick={() => onArchive(item)}>
          {item.archived ? "恢复包" : "归档包"}
        </button>
      </footer>
    </section>
  );
}
function ArchiveDialog({
  item,
  error,
  busy,
  onCancel,
  onConfirm,
}: {
  error: string;
  item: ManagedPackage;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Close while the dialog is still connected so the browser can restore its opener.
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onKeyDown={trapDialogTab}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      className="sc-confirm st-card"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sc-confirm-title"
    >
      <h2 id="sc-confirm-title">{item.archived ? "恢复策略包" : "归档策略包"}</h2>
      <p>
        {item.archived
          ? `恢复“${item.name}”后，它会回到普通组末尾，不会自动置顶。`
          : `归档“${item.name}”会隐藏全部版本的新选择，但不会删除历史引用。`}
      </p>
      <p className="sc-confirm-impact">
        当前引用：{formatRef(item.references.latest)}　锁定实验：{formatRef(item.references.experiments)}
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={onCancel} disabled={busy}>
          取消
        </button>
        <button className={item.archived ? "st-primary" : "sc-warning"} onClick={onConfirm} disabled={busy}>
          {busy ? "保存中…" : item.archived ? "确认恢复" : "确认归档"}
        </button>
      </footer>
    </dialog>
  );
}
function Ordering({
  rows,
  setOrder,
  cancel,
  save,
  busy,
}: {
  rows: ManagedPackage[];
  setOrder: (ids: string[]) => void;
  cancel: () => void;
  save: () => void;
  busy: boolean;
}) {
  const [selected, setSelected] = useState(rows[0].id);
  const index = rows.findIndex((p) => p.id === selected);
  const group = rows.filter((x) => x.pinned === rows[index].pinned);
  const offset = rows.indexOf(group[0]);
  const limit = offset + group.length - 1;
  function move(from: number, to: number) {
    if (busy || !rows[from] || !rows[to] || rows[from].pinned !== rows[to].pinned) return;
    const ids = rows.map((r) => r.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id);
    setSelected(id);
    setOrder(ids);
  }
  return (
    <section className="st-card sc-manage">
      <h2 tabIndex={-1}>{kindLabels[rows[0].kind]} · 整理顺序</h2>
      <p>本类型所有未归档包已合并显示。拖动行，或勾选一项后在组内移动。取消可恢复原查询。</p>
      <div className="sc-order-list">
        {rows.map((p, i) => (
          <label
            key={p.id}
            className="sc-order-row"
            draggable={!busy}
            onDragStart={(e) => e.dataTransfer.setData("text/plain", p.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              move(
                rows.findIndex((x) => x.id === e.dataTransfer.getData("text/plain")),
                i,
              );
            }}
          >
            <input
              type="radio"
              name="selected-package"
              checked={selected === p.id}
              aria-label={p.name}
              onChange={() => setSelected(p.id)}
            />
            <strong>{p.name}</strong>
            <span>
              v{p.version} · {formatRef(p.references.latest)}引用
            </span>
            <small>{p.pinned ? "置顶" : "普通"}</small>
          </label>
        ))}
      </div>
      <div className="sc-order-controls">
        <button disabled={busy || index === offset} onClick={() => move(index, index - 1)}>
          上移
        </button>
        <button disabled={busy || index === limit} onClick={() => move(index, index + 1)}>
          下移
        </button>
        <select
          disabled={busy}
          value={index}
          aria-label="移至组内位置"
          onChange={(e) => move(index, Number(e.target.value))}
        >
          {group.map((p, i) => (
            <option key={p.id} value={offset + i}>
              移至第 {i + 1} 位
            </option>
          ))}
        </select>
        <button className="st-primary" disabled={busy} onClick={save}>
          保存顺序
        </button>
        <button disabled={busy} onClick={cancel}>
          取消
        </button>
      </div>
    </section>
  );
}
