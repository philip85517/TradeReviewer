type ScrollContainer = HTMLElement;

function isScrollable(element: HTMLElement, view: Window | null) {
  const style = view?.getComputedStyle(element);
  if (!style || !/(auto|scroll|overlay)/.test(style.overflowY)) return false;
  return element.scrollHeight > element.clientHeight + 1;
}

/** Resolve the container that actually owns the page's vertical scroll. */
export function findScrollContainer(node: HTMLElement): ScrollContainer {
  const view = node.ownerDocument.defaultView;
  let current = node.parentElement;
  while (current) {
    if (isScrollable(current, view)) return current;
    current = current.parentElement;
  }
  return (node.ownerDocument.scrollingElement as HTMLElement | null) ?? node.ownerDocument.documentElement;
}

/** Align a focused return target to its saved viewport position. */
export function alignScrollReturn(target: Element, savedTop: number, containerAnchor: HTMLElement) {
  if (!Number.isFinite(savedTop)) return;
  const container = findScrollContainer(containerAnchor);
  const view = target.ownerDocument.defaultView;
  const rect = target.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const viewportBottom = Math.min(
    view?.innerHeight ?? containerRect.bottom,
    containerRect.bottom,
  );
  const top = Math.max(containerRect.top, Math.min(savedTop, viewportBottom - rect.height));
  const delta = rect.top - top;
  if (Math.abs(delta) < 0.5) return;
  container.scrollTop = Math.max(0, container.scrollTop + delta);
}
