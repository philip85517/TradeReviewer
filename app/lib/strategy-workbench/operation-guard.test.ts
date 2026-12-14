import { expect, it } from 'vitest';
import { createOperationGuard } from './operation-guard';

it('rejects reentry and aborts the original operation on leave', () => {
  const guard = createOperationGuard();
  const first = guard.start();
  expect(first).not.toBeNull();
  expect(guard.start()).toBeNull();
  guard.cancel();
  expect(first?.aborted).toBe(true);
  expect(guard.start()).toBeNull();
  guard.finish(first!);
  expect(guard.start()).not.toBeNull();
});
