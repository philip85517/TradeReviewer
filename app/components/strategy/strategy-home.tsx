"use client";
import { Menu } from "lucide-react";
import { RoomNavIcon } from "../room-navigation";
import { moveSegmentFocus } from "./segment-keys";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Catalog,
  CatalogResult,
  ManagementCommand,
  Method,
  SaveMethod,
} from "../../lib/contracts/strategy-catalog";
import type { StrategyDemoPreview } from "../../lib/strategy/strategy-demo-preview";
import { StrategyWorkbench } from "./workbench";
import { readReviewPosition } from "./linked-reviews";
import { ExperimentPanel } from "./experiment-panel";
import { Composer } from "./compose";
import { CatalogPanel } from "./catalog";
import "./strategy-home.css";

type CatalogResponse = Partial<Catalog & CatalogResult> & { error?: string | { message?: string } };

async function request<T>(options: RequestInit = {}): Promise<T> {
  const writing = options.method === "POST";
  const fallback = writing ? "暂时无法确认策略库是否已保存，请稍后重试。" : "无法读取策略库，请重试。";
  const r = await fetch("/api/strategy/catalog", { cache: "no-store", ...options }).catch(() => {
    throw new Error(fallback);
  });
  const data = await r.json().catch(() => null) as CatalogResponse | null;
  if (!r.ok) {
    const detail = typeof data?.error === "string" ? data.error : data?.error?.message;
    const reason = typeof detail === "string" ? detail.trim() : "";
    const outcome = r.status >= 500 || r.status === 408
      ? "暂时无法确认策略库是否已保存。"
      : "未能保存策略库更改。";
    const message = writing
      ? `${outcome}${reason || "请稍后重试。"}`
      : reason || fallback;
    throw Object.assign(new Error(message), { status: r.status });
  }
  const catalog = writing ? data?.catalog : data;
  if (!Array.isArray(catalog?.methods) || !Array.isArray(catalog?.packages)) throw new Error(fallback);
  return data as T;
}
const rooms = [
  ["首页", "/home"],
  ["交易库", "/trades"],
  ["分析", "/trades?view=insights"],
  ["策略", "/strategy"],
  ["数据", "/trades?view=data"],
  ["设置", "/trades?view=settings"],
] as const;

function CompactNavigation({ editing }: { editing: boolean }) {
  return (
    <details
      className="sc-compact-nav"
      onKeyDown={(event) => {
        // The native disclosure owns Space even when replay shortcuts are active.
        if (event.key === " ") event.stopPropagation();
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label="主导航">
        策略台
        <Menu size={22} aria-hidden="true" />
      </summary>
      <nav aria-label="主导航">
        {rooms.map(([name, href]) => (
          <a
            key={href}
            href={href}
            aria-current={name === "策略" ? "page" : undefined}
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
              if (name === "策略") {
                event.preventDefault();
                const menu = event.currentTarget.closest("details");
                if (menu) {
                  menu.open = false;
                  menu.querySelector("summary")?.focus();
                }
              } else if (editing && !window.confirm("离开策略组装？未保存的修改将丢失。")) {
                event.preventDefault();
              }
            }}
          >
            <RoomNavIcon name={name} />
            {name}
          </a>
        ))}
      </nav>
    </details>
  );
}

export function StrategyHome({ demoPreview }: { demoPreview: StrategyDemoPreview }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState("");
  const [detail, setDetail] = useState(false);
  const [tab, setTab] = useState<"library" | "experiments" | "demo">("library");
  const [editing, setEditing] = useState<{ method?: Method; copy: boolean }>();
  const [saved, setSaved] = useState<Method>();
  const source = useRef<HTMLElement | null>(null);
  const position = useRef(0);
  const tabs = useRef({ library: 0, demo: 0, experiments: 0 });
  const libraryFocus = useRef<HTMLElement | null>(null);
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const token = ++sequence.current;
    const fresh = await request<Catalog>();
    if (token === sequence.current) {
      setCatalog(fresh);
      setError("");
    }
  }, []);
  const load = useCallback(() => {
    setError("");
    void reload().catch(() => setError("策略库读取失败，请重试。"));
  }, [reload]);
  useEffect(() => {
    // The linked review and the active tab are browser-session state.
    const frame = requestAnimationFrame(() => {
      try {
        const saved = sessionStorage.getItem("strategy:tab");
        setTab(
          readReviewPosition() || saved === "demo"
            ? "demo"
            : saved === "experiments"
              ? "experiments"
              : "library",
        );
      } catch {}
      load();
    });
    return () => cancelAnimationFrame(frame);
  }, [load]);
  function switchTab(value: typeof tab) {
    try {
      sessionStorage.setItem("strategy:tab", value);
    } catch {}
    tabs.current[tab] = window.scrollY;
    setTab(value);
    requestAnimationFrame(() => {
      if (value === "experiments") return;
      if (value === "library" && libraryFocus.current?.isConnected) {
        libraryFocus.current.focus({ preventScroll: true });
      }
      window.scrollTo(0, tabs.current[value]);
    });
    if (value !== "demo" && !catalog) load();
  }
  async function submit(command: ManagementCommand | SaveMethod) {
    const token = ++sequence.current;
    const result = await request<CatalogResult>({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: catalog!.revision, command }),
    });
    if (sequence.current === token) setCatalog(result.catalog);
    return result;
  }
  function edit(method?: Method, copy = false) {
    source.current = document.activeElement as HTMLElement;
    position.current = window.scrollY;
    setEditing({ method, copy });
    window.scrollTo(0, 0);
  }
  function cancel() {
    setEditing(undefined);
    requestAnimationFrame(() => {
      source.current?.focus({ preventScroll: true });
      window.scrollTo(0, position.current);
    });
  }
  async function save(cmd: SaveMethod) {
    const { saved } = await submit(cmd);
    if (!saved) throw new Error("未收到保存回执，请重试");
    setSaved(saved);
    setEditing(undefined);
    window.scrollTo(0, 0);
  }
  return (
    <>
      <CompactNavigation editing={!!editing} />
      <main className="st-workbench sc-library" hidden={(tab !== "library" && !!catalog) || tab === "demo"}>
        <div
          hidden={!!editing}
          className="sc-stack"
          onFocusCapture={(event) => {
            if (!event.target.closest(".sc-heading")) libraryFocus.current = event.target;
          }}
        >
          {!detail && (
            <header className="sc-heading">
              <h1>策略库</h1>
              <p>管理可复用的方法。完整策略与三类策略包分开查看，版本和引用关系始终可追溯。</p>
              <nav onKeyDown={moveSegmentFocus} aria-label="策略台">
                <button data-segment aria-current="page" onClick={() => window.scrollTo(0, 0)}>
                  策略库
                </button>
                <button data-segment onClick={() => switchTab("experiments")}>我的实验</button>
                <button className="st-primary" disabled={!catalog} onClick={() => edit()}>
                  新建策略
                </button>
              </nav>
            </header>
          )}
          {catalog ? (
            <CatalogPanel
              catalog={catalog}
              manage={async (c) => {
                await submit(c);
              }}
              reload={reload}
              edit={edit}
              initialMethod={saved}
              onOpenChange={setDetail}
            />
          ) : error ? (
            <div role="alert">
              {error} <button onClick={load}>重新读取</button>
            </div>
          ) : (
            <p role="status">正在读取策略库…</p>
          )}
        </div>
        {editing && catalog && (
          <Composer
            catalog={catalog}
            method={editing.method}
            copy={editing.copy}
            save={save}
            cancel={cancel}
            reload={reload}
          />
        )}
      </main>
      {catalog && (
        <main className="st-workbench sc-library" hidden={tab !== "experiments"}>
          <ExperimentPanel
            active={tab === "experiments"}
            catalog={catalog}
            library={() => switchTab("library")}
            demo={() => switchTab("demo")}
            reload={reload}
            compose={async (command) => {
              const { saved } = await submit(command);
              if (!saved) throw Error("未收到策略保存回执");
              return saved;
            }}
          />
        </main>
      )}
      {tab === "demo" && (
        <>
          <nav onKeyDown={moveSegmentFocus} aria-label="策略台" className="st-workbench sc-heading sc-demo">
            <button data-segment onClick={() => switchTab("library")}>策略库</button>
            <button data-segment onClick={() => switchTab("experiments")}>我的实验</button>
            <span>复盘清单与固定演示 · 独立于组合策略</span>
          </nav>
          <StrategyWorkbench demoPreview={demoPreview} />
        </>
      )}
    </>
  );
}
