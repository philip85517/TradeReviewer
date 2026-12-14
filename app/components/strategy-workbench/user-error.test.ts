import { describe, expect, it } from 'vitest';
import { userErrorMessage } from './user-error';

describe('userErrorMessage', () => {
  it('hides native and technical exceptions, including cross-realm shapes', () => {
    const fallback = '操作失败，请重试。';
    expect(userErrorMessage(new DOMException("Failed to execute 'setItem'", 'QuotaExceededError'), fallback)).toBe('浏览器存储不可用，请检查存储空间或权限后重试。');
    expect(userErrorMessage({name:'SyntaxError',message:'Unexpected token'}, fallback)).toBe(fallback);
    expect(userErrorMessage(new Error('internal failure'), fallback)).toBe(fallback);
  });
  it('preserves actionable Chinese business errors', () => {
    expect(userErrorMessage(new Error('版本已变更，请重新读取'), '失败')).toBe('版本已变更，请重新读取');
  });
});
