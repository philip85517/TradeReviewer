'use client';

import { ThemeToggle } from "../theme/theme-toggle";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RoomNavIcon } from '../room-navigation';
import { PRIMARY_NAV_LABELS, PRIMARY_NAV_ROOMS, type PrimaryNavRoom } from '../navigation-contract';
import './app-shell.css';

export type Room = PrimaryNavRoom | 'settings';

export type RoomShellConfig = {
  current: Room;
  inert?: boolean;
  onSelect: (room: Room, trigger: HTMLAnchorElement) => void;
  /** Optional consumer-owned destination for stateful return/filter URLs. */
  hrefForRoom?: (room: Room) => string | undefined;
};

type Registration = { id: symbol; config: RoomShellConfig };

type RoomShellContextValue = {
  strategyLinkRef?: (link: HTMLAnchorElement | null) => void;
  shared: boolean;
  push: (href: string) => void;
  register: (id: symbol, config: RoomShellConfig) => () => void;
};

const emptyContext: RoomShellContextValue = {
  shared: false,
  push: (href) => {
    if (typeof window !== 'undefined') window.location.assign(href);
  },
  register: () => () => undefined,
};

const RoomShellContext = createContext<RoomShellContextValue>(emptyContext);

export function useStrategyLinkRef() {
  return useContext(RoomShellContext).strategyLinkRef;
}

const desktopQuery = '(min-width: 1040px)';
const subscribeDesktop = (onChange: () => void) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
  const query = window.matchMedia(desktopQuery);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
};
const getDesktopSnapshot = () =>
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia(desktopQuery).matches
    : true;
const getDesktopServerSnapshot = () => true;

function useDesktopShell() {
  return useSyncExternalStore(subscribeDesktop, getDesktopSnapshot, getDesktopServerSnapshot);
}

function currentRoom(pathname: string, search: string): Room {
  if (pathname === '/strategy') return 'strategy';
  if (pathname === '/home') return 'home';
  const view = new URLSearchParams(search).get('view');
  if (view === 'insights') return 'insights';
  if (view === 'data') return 'data';
  if (view === 'settings') return 'settings';
  return 'library';
}

function roomHref(room: Room, pathname: string, search: string) {
  if (room === 'strategy') return '/strategy';
  if (room === 'home') return '/home';
  if (room === 'library') {
    const params = new URLSearchParams(search);
    return params.get('view') === 'simulation' && pathname === '/trades'
      ? `/trades?${params.toString()}`
      : '/trades';
  }
  return `/trades?view=${room}`;
}

const roomLabels = {
  ...PRIMARY_NAV_LABELS,
  settings: '设置',
} as const;

const enabledRooms: PrimaryNavRoom[] = [...PRIMARY_NAV_ROOMS];

// The server-rendered rail is visible before React can handle a click.
const subscribeHydration = () => () => {};

function isPlainNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey
    && !event.defaultPrevented;
}

function RoomRail({ config, pathname, search }: { config: RoomShellConfig; pathname: string; search: string }) {
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const hrefFor = (room: Room) => config.hrefForRoom?.(room) ?? roomHref(room, pathname, search);
  return (
    <nav
      aria-label="主导航"
      aria-busy={!hydrated || undefined}
      className="room-rail app-shell-rail"
      inert={config.inert || undefined}
    >
      <div className="room-logo" aria-label="TradeReview">TR</div>
      <div className="room-rail-items">
        {enabledRooms.map((room) => (
          <a
            key={room}
            href={hrefFor(room)}
            className="room-item"
            aria-label={roomLabels[room]}
            aria-current={config.current === room ? 'page' : undefined}
            onClick={(event) => {
              // Keep browser-native modifier/middle-click/new-tab behavior. The
              // current page guard only belongs to an ordinary in-page click.
              if (config.inert) {
                event.preventDefault();
                return;
              }
              if (!isPlainNavigationClick(event)) return;
              event.preventDefault();
              config.onSelect(room, event.currentTarget);
            }}
          >
            <RoomNavIcon name={roomLabels[room]} />
            <span>{roomLabels[room]}</span>
          </a>
        ))}
        <ThemeToggle className="rail-theme-toggle" />
        <a
          href={hrefFor('settings')}
          className="room-item room-settings"
          aria-label={roomLabels.settings}
          aria-current={config.current === 'settings' ? 'page' : undefined}
          onClick={(event) => {
            if (config.inert) {
              event.preventDefault();
              return;
            }
            if (!isPlainNavigationClick(event)) return;
            event.preventDefault();
            config.onSelect('settings', event.currentTarget);
          }}
        >
          <RoomNavIcon name="设置" />
          <span>设置</span>
        </a>
      </div>
    </nav>
  );
}

export function useRoomShell(config: RoomShellConfig | null) {
  const context = useContext(RoomShellContext);
  const id = useRef(Symbol('room-shell-consumer'));
  const latest = useRef(config);
  const current = config?.current;
  const inert = Boolean(config?.inert);
  const register = context.register;
  // Resolve the two stateful destinations as values so a changed filter/return
  // URL can refresh the registered rail without depending on an inline lambda.
  const homeHref = config?.hrefForRoom?.('home');
  const libraryHref = config?.hrefForRoom?.('library');

  // A room can open a review or change filters without changing its active rail item.
  useLayoutEffect(() => {
    latest.current = config;
  }, [config]);

  useLayoutEffect(() => {
    if (!current) return;
    return register(id.current, {
      current,
      inert,
      // Read the latest consumer config without making registration depend on
      // an inline resolver recreated by a rendering page.
      hrefForRoom: (room) => {
        if (room === 'home') return homeHref;
        if (room === 'library') return libraryHref;
        return latest.current?.hrefForRoom?.(room);
      },
      onSelect: (room, trigger) => {
        const active = latest.current;
        if (active && !active.inert) active.onSelect(room, trigger);
      },
    });
  }, [current, inert, register, homeHref, libraryHref]);

  return { shared: context.shared, push: context.push };
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const desktop = useDesktopShell();
  const search = searchParams.toString();
  const shellRoute = pathname === '/home' || pathname === '/trades' || pathname === '/strategy';
  const current = currentRoom(pathname, search);
  const [registration, setRegistration] = useState<Registration | null>(null);

  // Strategy has no embedded navigation. Other narrow workspaces own theirs.
  const showRail = desktop || pathname === '/strategy';
  const strategyOrigin = useRef<string | null>(null);
  const restoreStrategy = useRef(false);
  const push = useCallback((href: string) => {
    restoreStrategy.current = false;
    strategyOrigin.current = href === '/strategy' && window.location.pathname === '/trades'
      && document.activeElement?.matches('.app-nav a[href="/strategy"]')
      ? window.location.href : null;
    router.push(href);
  }, [router]);

  // The embedded navigation remounts after the workspace data arrives. Only
  // restore a real history return to its source, never a reload or direct visit.
  useLayoutEffect(() => {
    if (pathname !== '/strategy') return;
    const onPop = () => {
      restoreStrategy.current = strategyOrigin.current === window.location.href;
      strategyOrigin.current = null;
    };
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, [pathname]);

  const strategyLinkRef = useCallback((link: HTMLAnchorElement | null) => {
    if (!link || !restoreStrategy.current) return;
    restoreStrategy.current = false;
    if (document.activeElement !== document.body) return;
    const target = link.getClientRects().length
      ? link : link.closest('aside')?.querySelector<HTMLButtonElement>('.mobile-nav-trigger');
    target?.focus({ preventScroll: true });
  }, []);

  const register = useCallback((id: symbol, config: RoomShellConfig) => {
    setRegistration((previous) => previous?.id === id && previous.config === config ? previous : { id, config });
    return () => setRegistration((previous) => (previous?.id === id ? null : previous));
  }, []);

  const defaultConfig = useMemo<RoomShellConfig>(() => ({
    current,
    onSelect: (room) => {
      if (room !== current) push(roomHref(room, pathname, search));
    },
  }), [current, pathname, push, search]);

  const contextValue = useMemo<RoomShellContextValue>(() => ({
    shared: shellRoute && showRail,
    strategyLinkRef,
    push,
    register,
  }), [showRail, push, register, shellRoute, strategyLinkRef]);

  const config = registration?.config ?? defaultConfig;

  return (
    <RoomShellContext.Provider value={contextValue}>
      {shellRoute ? (
        <div className={`app-shell${showRail ? ' app-shell-desktop' : ''}`}>
          {showRail && <RoomRail config={config} pathname={pathname} search={search} />}
          <div className="app-shell-content">{children}</div>
        </div>
      ) : children}
    </RoomShellContext.Provider>
  );
}
