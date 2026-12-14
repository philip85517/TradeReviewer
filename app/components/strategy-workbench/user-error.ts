/** Turn browser and implementation errors into actionable user-facing copy. */
export function userErrorMessage(error: unknown, fallback: string): string {
  if (typeof error !== 'object' || error === null) return fallback;
  const value = error as { name?: unknown; message?: unknown };
  if (typeof value.name === 'string' && ['QuotaExceededError', 'SecurityError', 'InvalidStateError'].includes(value.name)) {
    return '浏览器存储不可用，请检查存储空间或权限后重试。';
  }
  if (value.name === 'SyntaxError') return fallback;
  return typeof value.message === 'string' && /[\u3400-\u9fff]/.test(value.message) ? value.message : fallback;
}
