import { useEffect, useRef } from "react";

// A responsive reflow can move the active control offscreen without changing focus.
export function useResizeFocus<T extends HTMLElement = HTMLDivElement>(selector?: string) {
  const region = useRef<T>(null);
  useEffect(() => {
    const root = region.current;
    if (!root) return;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let visible: Element | null = null;

    function activeControl() {
      const control = document.activeElement;
      if (!control || !root?.contains(control) || control.closest("dialog")) return null;
      const tracked = selector ? control.matches(selector) : control instanceof HTMLElement;
      return tracked ? control : null;
    }

    function rememberVisibility(event?: Event) {
      // A resize can also dispatch scroll. Don't mistake the new layout for the old one.
      // A wheel gesture can already have moved the page before the scroll event arrives.
      if (event?.type !== "wheel" && (width !== window.innerWidth || height !== window.innerHeight)) return;
      const control = activeControl();
      const rect = control?.getBoundingClientRect();
      visible = rect && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth
        ? control
        : null;
    }

    function revealControl() {
      if (width === window.innerWidth && height === window.innerHeight) return;
      width = window.innerWidth;
      height = window.innerHeight;
      const control = activeControl();
      if (control && control === visible) {
        const rect = control.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > height || rect.left < 0 || rect.right > width) {
          control.scrollIntoView({ block: "center", inline: "nearest" });
        }
      }
      rememberVisibility();
    }

    rememberVisibility();
    root.addEventListener("focusin", rememberVisibility);
    window.addEventListener("scroll", rememberVisibility, true);
    window.addEventListener("wheel", rememberVisibility, { passive: true });
    window.addEventListener("resize", revealControl);
    return () => {
      root.removeEventListener("focusin", rememberVisibility);
      window.removeEventListener("scroll", rememberVisibility, true);
      window.removeEventListener("wheel", rememberVisibility);
      window.removeEventListener("resize", revealControl);
    };
  }, [selector]);
  return region;
}
