import { afterEach, describe, expect, it, vi } from 'vitest';
import { readScroll, restoreScroll } from './strategy-scroll';
describe('strategy scroll context', () => {
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });
  it('reads and restores the actual strategy container', () => {
    const node = document.createElement('main'); node.dataset.strategyScroll = ''; document.body.appendChild(node);
    node.scrollTop = 125; expect(readScroll()).toBe(125); restoreScroll(42); expect(node.scrollTop).toBe(42);
  });
  it('falls back to window without a strategy shell', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    restoreScroll(19); expect(scroll).toHaveBeenCalledWith(0, 19);
  });
});
