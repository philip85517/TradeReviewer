import { ThemeToggle } from "./theme/theme-toggle";
import "./room-navigation.css";
import { Menu, Settings2 } from "lucide-react";
import { useRef, useState } from "react";
import type { KeyboardEventHandler, MouseEventHandler } from "react";
import { PRIMARY_NAV_HREFS } from "./navigation-contract";

// The same glyphs and visible names on the homepage and both library routes.
const paths = {
  首页: "M3 10L12 3l9 7M5 9v12h5v-7h4v7h5V9",
  交易库: "M5 3h14v18H5zM8 7h8M8 11h8M8 15h5",
  分析: "M3 3v18h18M6 16l5-6 4 3 6-8",
  数据: "M3 6c0-4 18-4 18 0v12c0 4-18 4-18 0zM3 6c0 4 18 4 18 0M3 12c0 4 18 4 18 0",
  策略: "M6 3v18M6 7h8a4 4 0 0 1 4 4v6M15 14l3 3 3-3",
};

type RoomName = keyof typeof paths | "设置";

const compactRooms = [
  ["首页", "/home"],
  ["交易库", "/trades"],
  ["分析", "/trades?view=insights"],
  ["策略", PRIMARY_NAV_HREFS.strategy],
  ["数据", "/trades?view=data"],
  ["设置", "/trades?view=settings"],
] as const satisfies ReadonlyArray<readonly [RoomName, string]>;

export function RoomNavIcon({ name }: { name: keyof typeof paths | "设置" }) {
  return name === "设置" ? <Settings2 aria-hidden="true" size={24} strokeWidth={1.5} /> : (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export type CompactRoomNavigationProps = {
  current: "home" | "strategy";
  editing?: boolean;
  onLibrary?: MouseEventHandler<HTMLButtonElement>;
};

/** The single narrow-screen entry point shared by homepage and strategy. */
export function CompactRoomNavigation({ current, editing = false, onLibrary }: CompactRoomNavigationProps) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    const menu = menuRef.current;
    if (!menu) return;
    menu.open = false;
    setOpen(false);
    menu.querySelector("summary")?.focus();
  };
  const onKeyDown: KeyboardEventHandler<HTMLDetailsElement> = (event) => {
    if (event.key === " ") event.stopPropagation();
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    close();
  };
  const active = current === "strategy" ? "策略" : "首页";

  return (
    <details
      ref={menuRef}
      className="room-mobile-nav"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={onKeyDown}
    >
      <summary aria-label="导航">
        <strong>TradeReview</strong>
        <span><Menu size={18} aria-hidden="true" />导航</span>
      </summary>
      <nav aria-label="主导航">
        {compactRooms.map(([name, href]) => {
          const isLibraryAction = current === "home" && name === "交易库";
          if (isLibraryAction) {
            return (
              <button
                key={href}
                type="button"
                onClick={(event) => {
                  close();
                  onLibrary?.(event);
                }}
              >
                <RoomNavIcon name={name} />
                {name}
              </button>
            );
          }
          return (
            <a
              key={href}
              href={current === "home" && name === "首页" ? "#performance-heading" : href}
              aria-current={name === active ? "page" : undefined}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                if (name === active) {
                  event.preventDefault();
                  close();
                  return;
                }
                if (editing && !window.confirm("离开策略组装？未保存的修改将丢失。")) {
                  event.preventDefault();
                  return;
                }
                close();
              }}
            >
              <RoomNavIcon name={name} />
              {name}
            </a>
          );
        })}
      </nav>
      <ThemeToggle showLabel />
    </details>
  );
}

type LinkedRailProps =
  | { current: "home"; onLibrary: MouseEventHandler<HTMLButtonElement> }
  | { current: "simulation"; homeHref: string; onHome?: () => void };

// Cross-document destinations use links. The workspace handles its own guarded
// in-place switches so that pending edits, return targets and drafts survive.
export function LinkedRoomRail(props: LinkedRailProps) {
  const home = props.current === "home";
  const Tag = home ? "nav" : "aside";
  const libraryLabel = <><RoomNavIcon name="交易库" /><span>交易库</span></>;
  return (
    <Tag className={home ? "hp-nav room-rail" : "room-rail"} aria-label="主导航">
      {home ? <a className="room-logo" href="/home" aria-label="TradeReview 首页">TR</a>
        : <strong className="room-logo">TR</strong>}
      <a className="room-item" href={home ? "#performance-heading" : props.homeHref}
        aria-current={home ? "page" : undefined} onClick={home ? undefined : props.onHome}>
        <RoomNavIcon name="首页" /><span>首页</span>
      </a>
      {home ? <button type="button" className="room-item" onClick={props.onLibrary}>{libraryLabel}</button>
        : <span className="room-item" aria-current="page">{libraryLabel}</span>}
      <a className="room-item" href="/trades?view=insights"><RoomNavIcon name="分析" /><span>分析</span></a>
      <a className="room-item" href={PRIMARY_NAV_HREFS.strategy}><RoomNavIcon name="策略" /><span>策略</span></a>
      <a className="room-item" href="/trades?view=data"><RoomNavIcon name="数据" /><span>数据</span></a>
      <ThemeToggle className="rail-theme-toggle" />
      <a className="room-item room-settings" href="/trades?view=settings"><RoomNavIcon name="设置" /><span>设置</span></a>
    </Tag>
  );
}
