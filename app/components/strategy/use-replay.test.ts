import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlayback } from "./replay-controls";
import { useReplay } from "./use-replay";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const dates = ["2024-06-14", "2024-06-17", "2024-06-18", "2024-06-19"];
function snapshot(common: number, append = false) {
  const date = dates[common];
  const days = dates.slice(append ? common : 0, common + 1).map((date) => ({
    date,
    at: date + "T15:00:00+08:00",
    revision: dates.indexOf(date),
    executionThrough: dates.indexOf(date) ? date : null,
  }));
  return {
    id: "exp",
    version: common + 4,
    group: 0,
    common,
    days,
    progress: [{ revision: common, date, view: common }],
    seen: common ? { date, source: "target" } : null,
    bars: { A: days.map(({ date }) => ({ date })), B: [] },
    ...(append && { appendFrom: common - 1 }),
  };
}

it("leaves Space to the rules summary while retaining playback shortcuts elsewhere", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => Response.json(snapshot(0)));
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => usePlayback(useReplay("exp"), 3, true));
  await act(async () => vi.advanceTimersToNextFrame());
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  const label = document.createElement("span");
  summary.appendChild(label);
  details.appendChild(summary);
  document.body.appendChild(details);
  const space = (target: Element) => fireEvent.keyDown(target, { code: "Space", key: " " });
  try {
    summary.focus();
    for (const target of [summary, label]) {
      expect(space(target)).toBe(true);
      expect(result.current.run).toBeUndefined();
    }
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(fetch).toHaveBeenCalledTimes(1);
    summary.blur();
    expect(space(document.body)).toBe(false);
    expect(result.current.run?.source).toBe("play");
    expect(space(document.body)).toBe(false);
    expect(result.current.run).toBeUndefined();
  } finally {
    details.remove();
  }
});

it("appends only matching target days, stops on malformed bars and retries the same key in full", async () => {
  vi.useFakeTimers();
  const bad = snapshot(2, true);
  bad.bars.A[0].date = dates[3];
  const responses = [snapshot(0), snapshot(1, true), bad, snapshot(2)];
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(responses.shift()));
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => {
    const state = useReplay("exp");
    return { state, playback: usePlayback(state, 3, true) };
  });
  const frame = () => act(async () => vi.advanceTimersToNextFrame());
  await frame();
  act(() => result.current.playback.setRun({ source: "target", to: 3, dates }));
  await frame();
  expect(result.current.state.data).toEqual(snapshot(1));
  await frame();
  expect(result.current.state.canRetry).toBe(true);
  expect(result.current.state.data).toEqual(snapshot(1));
  expect(result.current.playback.run).toBeUndefined();
  await act(async () => {
    await result.current.state.retry();
  });
  await frame();
  expect(result.current.state.data).toEqual(snapshot(2));
  expect(
    fetch.mock.calls.map(([, options]) => new Headers(options?.headers).get("X-Strategy-Replay")),
  ).toEqual([null, "append-v1", "append-v1", null]);
  expect(fetch.mock.calls[3][1]?.body).toBe(fetch.mock.calls[2][1]?.body);
});

it.each(["finish", "pause", "blur", "target", "retry"])(
  "opens the latest result only after an uninterrupted reveal (%s)",
  async (action) => {
    vi.useFakeTimers();
    const last = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json(snapshot(1)))
        .mockResolvedValueOnce(Response.json(snapshot(2, true)))
        .mockReturnValueOnce(last.promise)
        .mockResolvedValueOnce(Response.json(snapshot(3))),
    );
    const complete = vi.fn();
    const { result } = renderHook(() => {
      const state = useReplay("exp");
      return { state, playback: usePlayback(state, 3, true, complete) };
    });
    const frame = () => act(async () => vi.advanceTimersToNextFrame());
    await frame();
    act(() =>
      result.current.playback.setRun({ source: "target", to: 3, dates, showResults: action !== "target" }),
    );
    await frame();
    await frame();
    expect(result.current.state.data).toEqual(snapshot(2));
    expect(result.current.state.busy).toBe(true);
    expect(complete).not.toHaveBeenCalled();
    if (action === "pause") act(() => result.current.playback.pause());
    if (action === "blur")
      act(() => {
        window.dispatchEvent(new Event("blur"));
      });
    await act(async () => {
      if (action === "retry") last.reject(new Error("lost receipt"));
      else last.resolve(Response.json(snapshot(3, true)));
    });
    if (action === "retry")
      await act(async () => {
        await result.current.state.retry();
      });
    await frame();
    expect(result.current.state.data).toEqual(snapshot(3));
    expect(complete.mock.calls).toEqual(action === "finish" ? [[snapshot(3)]] : []);
  },
);

it("targets only a pristine T0 on creation and rereads the saved view after a lost receipt", async () => {
  vi.useFakeTimers();
  const saved = snapshot(1);
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useReplay("exp", undefined, 21));
  await act(async () => vi.advanceTimersToNextFrame());
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
    id: "exp", action: "view", group: 21, revision: 0, version: 0, key: expect.any(String),
  });
  expect(result.current.canRetry).toBe(true);
  await act(async () => result.current.reload());
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.current.data).toEqual(saved);
});
