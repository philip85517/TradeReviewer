import { describe, it, expect } from 'vitest';
import { homeHref, previewReturn } from './library-preview-bridge';

describe('formal simulation navigation bridge', () => {
  it('round trips the formal simulation destination', () => {
    const href = homeHref('?page=2', '/trades');
    expect(previewReturn(href.split('?')[1])).toBe('/trades?page=2&view=simulation');
    expect(previewReturn(homeHref('?view=live').split('?')[1])).toBe('/trades?view=simulation');
  });
  it('rejects unofficial, unsafe and malformed destinations', () => {
    for (const path of [
      '/library-preview', '/library-read-experiment', '/trades', '/trades?view=live',
      'https://evil.test/trades?view=simulation', '//evil.test/trades?view=simulation',
      '/trades-evil?view=simulation', '/trades?view=simulation#bad', '/trades?view=simulation&x=%ZZ',
    ]) expect(previewReturn(new URLSearchParams({ returnTo: path }).toString())).toBeNull();
    expect(() => homeHref('', '/evil' as '/trades')).toThrow();
  });
});
