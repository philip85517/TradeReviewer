import { ThemeToggle } from "../theme/theme-toggle";
import { useState } from "react";
import { BarChart3, BookOpenCheck, Database, LayoutDashboard, Menu, Settings2, Workflow } from "lucide-react";
import { RoomNavIcon } from "../room-navigation";
import { useStrategyLinkRef, type Room } from "../shell/app-shell";
import { PRIMARY_NAV_HREFS, PRIMARY_NAV_LABELS, PRIMARY_NAV_ROOMS, type PrimaryNavRoom } from "../navigation-contract";

// Embedded workspaces and the existing narrow-screen menu don't own the desktop shell.
export function WorkspaceNavigation({ current, roomRail, library, inert, onSelect }: {
  current: Room | null;
  roomRail: boolean;
  library: boolean;
  inert: boolean;
  onSelect: (room: Room) => void;
}) {
  const strategyLinkRef = useStrategyLinkRef();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  function select(room: Room) {
    setMobileNavOpen(false);
    onSelect(room);
  }
  function icon(room: PrimaryNavRoom) {
    if (roomRail) return <RoomNavIcon name={PRIMARY_NAV_LABELS[room]} />;
    if (room === "home") return <LayoutDashboard size={16} aria-hidden="true" />;
    if (room === "library") return <BookOpenCheck size={16} aria-hidden="true" />;
    if (room === "insights") return <BarChart3 size={16} aria-hidden="true" />;
    if (room === "strategy") return <Workflow size={16} aria-hidden="true" />;
    return <Database size={16} aria-hidden="true" />;
  }
  function label(room: PrimaryNavRoom) {
    return room === "home" && !roomRail && !library ? "我的交易室" : PRIMARY_NAV_LABELS[room];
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
          {PRIMARY_NAV_ROOMS.map(room => {
            const props = {
              className: current === room ? "active" : "",
              "aria-current": current === room ? "page" as const : undefined,
              "aria-label": label(room),
              title: label(room),
            };
            const content = <>{icon(room)}<span className="app-nav-label">{label(room)}</span></>;
            if (room !== "strategy") {
              return <button key={room} type="button" {...props} onClick={() => select(room)}>{content}</button>;
            }
            return (
              <a key={room} ref={strategyLinkRef} href={PRIMARY_NAV_HREFS.strategy} {...props} onClick={event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                event.preventDefault();
                select(room);
              }}>{content}</a>
            );
          })}
        </nav>
        <div className="app-nav-secondary" aria-label="辅助导航">
          <ThemeToggle />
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
