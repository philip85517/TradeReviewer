import { StrictMode, useEffect, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useHomeMarketReadScheduler } from "./use-home-market-read-scheduler";

const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
const aborted = { name: "AbortError" };

it("survives Strict effect replay and preserves the facade on ordinary rerender", async () => {
  const owner = {};
  const hook = renderHook(({ input }) => useHomeMarketReadScheduler(input), { initialProps: { input: owner }, wrapper: strict });
  const first = hook.result.current;
  await expect(first.read("one", async () => 1)).resolves.toBe(1);
  hook.rerender({ input: owner });
  expect(hook.result.current).toBe(first);
  await expect(first.read("two", async () => 2)).resolves.toBe(2);
  hook.unmount();
  await expect(first.read("closed", async () => 3)).rejects.toMatchObject(aborted);
});

it("separates owners, cancels active and queued reads and ignores old late completion", async () => {
  const owner = {}, other = {}, pending = deferred<number>(), late = vi.fn(), queuedTask = vi.fn(async () => 3);
  const hook = renderHook(({ input }) => useHomeMarketReadScheduler(input), { initialProps: { input: owner } });
  const old = hook.result.current;
  const active = Array.from({ length: 3 }, (_, i) => old.read(`active${i}`, () => pending.promise));
  const queued = old.read("queued", queuedTask);
  const rejected = Promise.all([...active, queued].map(p => p.catch(e => e)));
  const chain = active[0].then(value => { late(value); return old.read("continued", async () => 4); }).catch(() => undefined);
  hook.rerender({ input: other });
  const current = hook.result.current;
  expect(current).not.toBe(old);
  for (const error of await rejected) expect(error).toMatchObject(aborted);
  await expect(old.read("old", async () => 0)).rejects.toMatchObject(aborted);
  await expect(current.read("active0", async () => 9)).resolves.toBe(9);
  pending.resolve(42); await chain;
  expect(late).not.toHaveBeenCalled(); expect(queuedTask).not.toHaveBeenCalled();
  hook.unmount(); await expect(current.read("closed", async () => 0)).rejects.toMatchObject(aborted);
});

it("an old pause lease cannot resume the new owner's paused scheduler", async () => {
  const hook = renderHook(({ input }) => useHomeMarketReadScheduler(input), { initialProps: { input: {} } });
  const releaseOld = hook.result.current.pauseBackground();
  hook.rerender({ input: {} });
  const current = hook.result.current, releaseNew = current.pauseBackground(), task = vi.fn(async () => 7);
  const promise = current.read("paused", task);
  act(() => releaseOld());
  await Promise.resolve(); expect(task).not.toHaveBeenCalled();
  act(() => releaseNew());
  await waitFor(() => expect(task).toHaveBeenCalledOnce());
  await expect(promise).resolves.toBe(7); hook.unmount();
});

it("unmount cancels active and queued work, and aborted old chains cannot read in a later generation", async () => {
  const owner = {}, pending = deferred<number>(), controller = new AbortController(), continuation = vi.fn(), queuedTask = vi.fn(async () => 1);
  const hook = renderHook(() => useHomeMarketReadScheduler(owner));
  const scheduler = hook.result.current;
  const reads = Array.from({ length: 3 }, (_, i) => scheduler.read(`key${i}`, () => pending.promise, controller.signal));
  const queued = scheduler.read("queued", queuedTask, controller.signal);
  const chain = reads[0].then(async () => { continuation(); return scheduler.read("next", async () => 2, controller.signal); }).catch(() => undefined);
  const settled = Promise.all([...reads, queued].map(p => p.catch(e => e)));
  hook.unmount(); controller.abort();
  for (const error of await settled) expect(error).toMatchObject(aborted);
  const next = renderHook(() => useHomeMarketReadScheduler(owner));
  await expect(next.result.current.read("key0", async () => 5)).resolves.toBe(5);
  pending.resolve(9); await chain;
  expect(continuation).not.toHaveBeenCalled(); expect(queuedTask).not.toHaveBeenCalled();
  next.unmount();
});


it("Strict replay isolates same-facade generations with the original request signal", async () => {
  const owner = {}, oldTask = deferred<number>(), started = vi.fn(), published = vi.fn(), continued = vi.fn();
  let setups = 0, facade: ReturnType<typeof useHomeMarketReadScheduler> | undefined;
  let releaseOld!: () => void, releaseNew!: () => void, oldFlow!: Promise<void>;
  const hook = renderHook(() => {
    const scheduler = useHomeMarketReadScheduler(owner);
    useEffect(() => {
      setups++;
      if (setups === 1) {
        facade = scheduler;
        const controller = new AbortController();
        oldFlow = scheduler.read("same", () => { started(); return oldTask.promise; }, controller.signal)
          .then(value => { published(value); })
          .catch(async () => {
            await scheduler.read("continued", async () => { continued(); return 1; }, controller.signal).catch(() => undefined);
          });
        releaseOld = scheduler.pauseBackground();
        return () => { controller.abort(); };
      }
      expect(scheduler).toBe(facade);
      releaseNew = scheduler.pauseBackground();
    }, [scheduler]);
    return scheduler;
  }, { reactStrictMode: true });
  expect(setups).toBe(2); expect(started).toHaveBeenCalledOnce();
  const nextTask = vi.fn(async () => 9);
  const next = hook.result.current.read("same", nextTask);
  releaseOld(); await Promise.resolve(); expect(nextTask).not.toHaveBeenCalled();
  releaseNew(); await expect(next).resolves.toBe(9);
  oldTask.resolve(42); await oldFlow;
  expect(published).not.toHaveBeenCalled(); expect(continued).not.toHaveBeenCalled();
  hook.unmount();
});
