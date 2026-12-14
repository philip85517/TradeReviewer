export function readScroll() {
  return document.querySelector<HTMLElement>('[data-strategy-scroll]')?.scrollTop ?? window.scrollY;
}
export function restoreScroll(y: number) {
  const container = document.querySelector<HTMLElement>('[data-strategy-scroll]');
  if (container) container.scrollTop = y;
  else window.scrollTo(0, y);
}
