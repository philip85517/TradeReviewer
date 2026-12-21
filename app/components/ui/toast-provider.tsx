"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import styles from "./toast.module.css";

export type ToastVariant = "status" | "alert";

export type ToastOptions = {
  message: string;
  variant?: ToastVariant;
  durationMs?: number;
};

type ToastItem = ToastOptions & { id: number };

type ToastContextValue = {
  showToast: (options: ToastOptions) => number;
  dismissToast: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue>({
  showToast: () => -1,
  dismissToast: () => {},
});

const DEFAULT_DURATION_MS = 4_500;

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismissToast = useCallback((id: number) => {
    setItems(current => current.filter(item => item.id !== id));
  }, []);

  const showToast = useCallback((options: ToastOptions) => {
    const id = ++nextId.current;
    setItems(current => [...current, { ...options, id }].slice(-4));
    return id;
  }, []);

  const value = { showToast, dismissToast };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={styles.region} aria-label="通知" aria-live="polite">
        {items.map(item => (
          <ToastNotice key={item.id} item={item} onDismiss={dismissToast} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastNotice({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => onDismiss(item.id), item.durationMs ?? DEFAULT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [item.id, item.durationMs, onDismiss, paused]);



  return (
    <div
      className={`${styles.toast} ${styles[item.variant ?? "status"]}`}
      role={item.variant === "alert" ? "alert" : "status"}
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDismiss(item.id);
        }
      }}
    >
      <span>{item.message}</span>
      <span className={styles.pausedHint} aria-hidden={!paused}>已暂停</span>
      <button type="button" aria-label="关闭通知" onClick={() => onDismiss(item.id)}>×</button>
    </div>
  );
}
