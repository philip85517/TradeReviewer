import { useState } from "react";
import { BarChart3, BookOpenCheck, Database, LayoutDashboard, Menu, Settings2, Workflow } from "lucide-react";
import { RoomNavIcon } from "../room-navigation";
import type { Room } from "../shell/app-shell";

// Embedded workspaces and the existing narrow-screen menu don't own the desktop shell.
export function WorkspaceNavigation({ current, roomRail, library, inert, onSelect }: {
  current: Room | null;
  roomRail: boolean;
  library: boolean;
  inert: boolean;
  onSelect: (room: Room) => void;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  function select(room: Room) {
    setMobileNavOpen(false);
    onSelect(room);
  }
  return (
    <>
      <aside className={`app-header app-sidebar ${roomRail ? "room-rail" : ""} ${mobileNavOpen ? "mobile-nav-open" : ""}`} inert={inert} aria-label="主导航">
        <div className="brand">
          <div className="brand-mark">
            <BookOpenCheck size={19} />
          </div>
          <div>
            <strong>TradeReview</strong>
            <span>历史交易复盘</span>
          </div>
        </div>
        <button
          type="button"
          className="mobile-nav-trigger"
          aria-label="导航"
          aria-expanded={mobileNavOpen}
          aria-controls="primary-navigation"
          onClick={() => setMobileNavOpen((open) => !open)}
          onKeyDown={event => { if (event.key === "Escape") setMobileNavOpen(false); }}
        >
          <Menu size={18} />
          <span>导航</span>
        </button>
        <nav id="primary-navigation" className="app-nav" aria-label="主导航" onKeyDown={event => { if (event.key === "Escape") { setMobileNavOpen(false); document.querySelector<HTMLButtonElement>(".mobile-nav-trigger")?.focus(); } }}>
          <button
            type="button"
            className={current === "home" ? "active" : ""}
            aria-current={current === "home" ? "page" : undefined}
            aria-label={roomRail ? "首页" : "我的交易室"}
            title="我的交易室"
            onClick={() => select("home")}>
            {roomRail ? <RoomNavIcon name="首页" /> : <LayoutDashboard size={16} aria-hidden="true" />}
            <span className="app-nav-label">{roomRail || library ? "首页" : "我的交易室"}</span>
          </button>
          <button
            type="button"
            className={current === "library" ? "active" : ""}
            aria-current={current === "library" ? "page" : undefined}
            aria-label="交易库"
            title="交易库"
            onClick={() => select("library")}>
            {roomRail ? <RoomNavIcon name="交易库" /> : <BookOpenCheck size={16} aria-hidden="true" />}
            <span className="app-nav-label">交易库</span>
          </button>
          <button
            type="button"
            className={current === "insights" ? "active" : ""}
            aria-current={current === "insights" ? "page" : undefined}
            aria-label="分析"
            title="分析"
            onClick={() => select("insights")}>
            {roomRail ? <RoomNavIcon name="分析" /> : <BarChart3 size={16} aria-hidden="true" />}
            <span className="app-nav-label">分析</span>
          </button>
          <button
            type="button"
            className={current === "data" ? "active" : ""}
            aria-current={current === "data" ? "page" : undefined}
            aria-label="数据"
            title="数据"
            onClick={() => select("data")}>
            {roomRail ? <RoomNavIcon name="数据" /> : <Database size={16} aria-hidden="true" />}
            <span className="app-nav-label">数据</span>
          </button>
          <button type="button" className="app-nav-disabled" disabled aria-disabled="true" aria-label="策略，未开放" title="策略功能尚未开放">
            {roomRail ? <RoomNavIcon name="策略" /> : <Workflow size={16} aria-hidden="true" />}
            <span className="app-nav-label">策略</span>
            <small>未开放</small>
          </button>
        </nav>
        <div className="app-nav-secondary" aria-label="辅助导航">
          <button type="button" className={current === "settings" ? "active" : ""} aria-current={current === "settings" ? "page" : undefined} aria-label="设置" title="设置" onClick={() => select("settings")}>
            {roomRail ? <RoomNavIcon name="设置" /> : <Settings2 size={16} aria-hidden="true" />}
            <span className="app-nav-label">设置</span>
          </button>
        </div>
      </aside>

      {mobileNavOpen && <button className="mobile-navigation-backdrop" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)} />}
    </>
  );
}
