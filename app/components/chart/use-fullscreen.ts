"use client";

import { useEffect, useState, type RefObject } from "react";

export function useFullscreen(
  targetRef: RefObject<HTMLElement | null>,
): {
  supported: boolean;
  isFullscreen: boolean;
  error: string | null;
  toggleFullscreen: () => Promise<void>;
} {
  const supported =
    typeof document !== "undefined" &&
    typeof document.exitFullscreen === "function" &&
    typeof HTMLElement !== "undefined" &&
    typeof HTMLElement.prototype.requestFullscreen === "function";
  // eslint-disable-next-line react-hooks/refs -- native fullscreen state must be accurate on the first mounted frame.
  const [isFullscreen, setIsFullscreen] = useState(() => typeof document !== "undefined" && targetRef.current !== null && document.fullscreenElement === targetRef.current);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(targetRef.current && document.fullscreenElement === targetRef.current));
    function exitOnEscape(event: KeyboardEvent) {
      const target = targetRef.current;
      if (!target || document.fullscreenElement !== target || event.key !== "Escape"
        || event.defaultPrevented || event.isComposing || target.querySelector('[aria-modal="true"], [role="dialog"]:not([hidden])')) return;
      void document.exitFullscreen().catch(() => {
        if (document.fullscreenElement === target) setError("无法退出全屏");
      });
    }
    window.addEventListener("keydown", exitOnEscape);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      window.removeEventListener("keydown", exitOnEscape);
      document.removeEventListener("fullscreenchange", updateFullscreen);
    };
  }, [targetRef]);

  return {
    supported,
    isFullscreen,
    error,
    toggleFullscreen: async () => {
      const target = targetRef.current;
      if (!supported || !target) return;
      setError(null);
      try {
        if (document.fullscreenElement === target) {
          await document.exitFullscreen();
        } else {
          await target.requestFullscreen();
        }
      } catch {
        setError(document.fullscreenElement === target ? "无法退出全屏" : "无法进入全屏");
      }
    },
  };
}
