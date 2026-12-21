'use client';

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RoomNavIcon } from '../room-navigation';
import './app-shell.css';

export type Room = 'home' | 'library' | 'insights' | 'data' | 'settings';

export type RoomShellConfig = {
  current: Room;
  inert?: boolean;
  onSelect: (room: Room, trigger: HTMLButtonElement) => void;
};

type Registration = { id: symbol; config: RoomShellConfig };

type RoomShellContextValue = {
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
  if (pathname === '/home') return 'home';
  const view = new URLSearchParams(search).get('view');
  if (view === 'insights') return 'insights';
  if (view === 'data') return 'data';
  if (view === 'settings') return 'settings';
  return 'library';
}

function roomHref(room: Room, pathname: string, search: string) {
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
  home: '首页',
  library: '交易库',
  insights: '分析',
  data: '数据',
  settings: '设置',
} as const;

const enabledRooms: Room[] = ['home', 'library', 'insights', 'data'];

// The server-rendered rail is visible before React can handle a click.
const subscribeHydration = () => () => {};

function RoomRail({ config }: { config: RoomShellConfig }) {
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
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
          <button
            key={room}
            type="button"
            disabled={!hydrated}
            className="room-item"
            aria-label={roomLabels[room]}
            aria-current={config.current === room ? 'page' : undefined}
            onClick={(event) => {
              if (!config.inert) config.onSelect(room, event.currentTarget);
            }}
          >
            <RoomNavIcon name={roomLabels[room]} />
            <span>{roomLabels[room]}</span>
          </button>
        ))}
        <button
          type="button"
          className="room-item room-strategy"
          disabled
          aria-disabled="true"
          aria-label="策略，未开放"
          title="策略功能尚未开放"
        >
          <RoomNavIcon name="策略" />
          <span>策略</span>
          <small>未开放</small>
        </button>
        <button
          type="button"
          className="room-item room-settings"
          disabled={!hydrated}
          aria-label={roomLabels.settings}
          aria-current={config.current === 'settings' ? 'page' : undefined}
          onClick={(event) => {
            if (!config.inert) config.onSelect('settings', event.currentTarget);
          }}
        >
          <RoomNavIcon name="设置" />
          <span>设置</span>
        </button>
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

  // A room can open a review or change filters without changing its active rail item.
  useLayoutEffect(() => {
    latest.current = config;
  }, [config]);

  useLayoutEffect(() => {
    if (!current) return;
    return register(id.current, {
      current,
      inert,
      onSelect: (room, trigger) => {
        const active = latest.current;
        if (active && !active.inert) active.onSelect(room, trigger);
      },
    });
  }, [current, inert, register]);

  return { shared: context.shared, push: context.push };
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const desktop = useDesktopShell();
  const search = searchParams.toString();
  const shellRoute = pathname === '/home' || pathname === '/trades';
  const current = currentRoom(pathname, search);
  const [registration, setRegistration] = useState<Registration | null>(null);

  const push = useCallback((href: string) => router.push(href), [router]);
  const register = useCallback((id: symbol, config: RoomShellConfig) => {
    setRegistration((previous) => (previous?.id === id ? previous : { id, config }));
    return () => setRegistration((previous) => (previous?.id === id ? null : previous));
  }, []);

  const defaultConfig = useMemo<RoomShellConfig>(() => ({
    current,
    onSelect: (room) => {
      if (room !== current) push(roomHref(room, pathname, search));
    },
  }), [current, pathname, push, search]);

  const contextValue = useMemo<RoomShellContextValue>(() => ({
    shared: shellRoute && desktop,
    push,
    register,
  }), [desktop, push, register, shellRoute]);

  const config = registration?.config ?? defaultConfig;

  return (
    <RoomShellContext.Provider value={contextValue}>
      {shellRoute ? (
        <div className={`app-shell${shellRoute && desktop ? ' app-shell-desktop' : ''}`}>
          {desktop && <RoomRail config={config} />}
          <div className="app-shell-content">{children}</div>
        </div>
      ) : children}
    </RoomShellContext.Provider>
  );
}
