import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultFullRequest, type FullRequestV1 } from '../../lib/home/full-contracts';
import { restoreFullHomeState, serializeFullHomeState } from './full-state';

const first = defaultFullRequest('2026-11-18');

function request(mode: FullRequestV1['contribution']['mode']): FullRequestV1 {
  return { ...first, contribution: { ...first.contribution, mode } };
}

afterEach(() => vi.restoreAllMocks());

describe('full-home URL state restoration', () => {
  it('uses an explicit valid state even when session storage throws', () => {
    const explicit = request('historical');
    const restored = restoreFullHomeState(
      first,
      `?state=${encodeURIComponent(JSON.stringify(explicit))}`,
      () => { throw new Error('session storage unavailable'); },
    );

    expect(restored.request).toEqual(explicit);
    expect(restored.memories.current).toEqual(first.contribution);
    expect(restored.memories.historical).toEqual({ ...first.contribution, mode: 'historical' });
  });

  it('does not carry contribution memories from another session into an explicit state', () => {
    const explicit = request('current');
    const otherSession = {
      request: request('historical'),
      memories: {
        current: { ...first.contribution, category: 'short' as const },
        historical: { ...first.contribution, mode: 'historical' as const, category: 'ipo' as const },
      },
    };
    const restored = restoreFullHomeState(
      first,
      `?state=${encodeURIComponent(JSON.stringify(explicit))}`,
      () => JSON.stringify(otherSession),
    );

    expect(restored.request.contribution.mode).toBe('current');
    expect(restored.memories.current).toEqual(first.contribution);
    expect(restored.memories.historical.category).toBe('long');
  });

  it('keeps a non-default inactive mode while dropping default contributionState', () => {
    const active = request('current');
    const defaults = serializeFullHomeState(active, {
      current: active.contribution,
      historical: { ...first.contribution, mode: 'historical' },
    }, first);
    expect(defaults.contributionState).toBeUndefined();

    const custom = serializeFullHomeState(active, {
      current: active.contribution,
      historical: { ...first.contribution, mode: 'historical', category: 'short' },
    }, first);
    expect(JSON.parse(custom.contributionState!)).toEqual({
      historical: { ...first.contribution, mode: 'historical', category: 'short' },
    });
  });

  it('reads the legacy dual-mode contributionState link without changing its state format', () => {
    const active = request('historical');
    const memories = {
      current: { ...first.contribution, category: 'short' as const },
      historical: { ...first.contribution, mode: 'historical' as const, category: 'ipo' as const },
    };
    const restored = restoreFullHomeState(
      first,
      `?state=${encodeURIComponent(JSON.stringify(active))}&contributionState=${encodeURIComponent(JSON.stringify(memories))}`,
      () => null,
    );

    expect(restored.request).toEqual(active);
    expect(restored.memories.current.category).toBe('short');
    // The active mode is always taken from state, not from the duplicate memory.
    expect(restored.memories.historical).toEqual(active.contribution);
  });

  it('ignores an invalid inactive memory instead of carrying it into the next mode switch', () => {
    const active = request('current');
    const restored = restoreFullHomeState(
      first,
      `?state=${encodeURIComponent(JSON.stringify(active))}&contributionState=${encodeURIComponent(JSON.stringify({
        historical: { ...first.contribution, mode: 'historical', category: 'unknown', page: 0 },
      }))}`,
      () => null,
    );

    expect(restored.memories.historical).toEqual({ ...first.contribution, mode: 'historical' });
  });
});
