import { useCallback, useEffect, useRef, useState } from "react";
import type { Replay, ReplayDelta, ReplayLocation, ReplayRequest } from "../../lib/contracts/strategy-replay";

function canAppend(data: Replay, body: ReplayRequest) {
  const { common, progress, group, days } = data;
  return (
    body.action === "step" &&
    body.source === "target" &&
    body.id === data.id &&
    body.group === group &&
    body.version === data.version &&
    body.expected === common &&
    progress[group]?.view === common &&
    days.length === common + 1 &&
    days[common].revision === common &&
    progress.every((p) => !p.failure && p.revision === common && p.date === days[common].date)
  );
}

function appendDay(base: Replay, delta: ReplayDelta, date: string): Replay {
  const { appendFrom, days, bars, ...next } = delta;
  const previous = base.days[base.common];
  const day = days[0];
  if (
    appendFrom !== base.common ||
    next.id !== base.id ||
    next.version !== base.version + 1 ||
    next.group !== base.group ||
    next.common !== base.common + 1 ||
    next.event !== undefined ||
    next.progress.length !== base.progress.length ||
    next.progress[next.group].view !== next.common ||
    next.progress.some(
      (p) =>
        p.failure ||
        p.revision !== next.common ||
        p.date !== date ||
        !Number.isSafeInteger(p.view) ||
        p.view < 0 ||
        p.view > next.common,
    ) ||
    typeof next.seen?.date !== "string" ||
    next.seen.date < date ||
    (base.seen && next.seen.date < base.seen.date) ||
    !Array.isArray(days) ||
    days.length !== 1 ||
    day.revision !== next.common ||
    day.amountPrecision !== previous.amountPrecision ||
    day.date !== date ||
    date <= previous.date ||
    day.executionThrough !== date ||
    !day.at.startsWith(date + "T") ||
    !(Date.parse(day.at) > Date.parse(previous.at)) ||
    Array.isArray(bars) ||
    Object.keys(bars).length !== Object.keys(base.bars).length
  )
    throw new Error("Invalid replay delta");

  const merged = { ...base.bars };
  for (const [symbol, extra] of Object.entries(bars)) {
    if (
      !Object.hasOwn(base.bars, symbol) ||
      !Array.isArray(extra) ||
      extra.length > 1 ||
      (extra.length && extra[0].date !== date)
    )
      throw new Error("Invalid replay bars");
    if (extra.length) merged[symbol] = base.bars[symbol].concat(extra);
  }
  return { ...next, days: base.days.concat(day), bars: merged };
}

export function useReplay(id: string, initial?: ReplayLocation & { version: number }, createdGroup?: number) {
  const requested = useRef(initial);
  const [data, setData] = useState<Replay>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<ReplayRequest | null>(null);
  const [failed, setFailed] = useState<ReplayRequest | null>(null);
  const request = useCallback(async function send(
    body: ReplayRequest,
    append?: { base: Replay; date: string },
  ): Promise<void> {
    if (pending.current) return;
    pending.current = body;
    setBusy(true);
    setError("");
    setFailed(null);
    try {
      const res = await fetch("/api/strategy/replay", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(append && { "X-Strategy-Replay": "append-v1" }),
        },
        body: JSON.stringify(body),
      });
      const result = (await res.json()) as (Replay | ReplayDelta) & { error?: { message?: string } };
      if (pending.current !== body) return;
      if (!res.ok) {
        setError(result.error?.message || "进度读取失败，请重新加载");
        return;
      }
      // Enter the group explicitly selected on the result page before rendering a chart.
      const target = requested.current;
      if (body.action === "open" && target) {
        pending.current = null;
        return send({
          action: "view",
          revision: target.revision,
          event: target.event,
          id: body.id,
          group: target.group,
          version: result.version,
          key: crypto.randomUUID(),
        });
      }
      requested.current = undefined;
      if ("appendFrom" in result) {
        if (!append) throw new Error("Unexpected replay delta");
        setData(appendDay(append.base, result, append.date));
      } else setData(result);
    } catch {
      if (pending.current !== body) return;
      setFailed(body);
      setError("未收到进度回执，请重试原请求或重新读取。");
    } finally {
      if (pending.current === body) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, []);
  const reload = useCallback(() => request({ id, action: "open" }), [id, request]);
  useEffect(() => {
    // Only the first view of a fresh experiment can match version zero.
    // Keep creation out of requested so reload never reapplies it over a saved view.
    const target = requested.current ?? (createdGroup === undefined
      ? undefined
      : { group: createdGroup, revision: 0, version: 0, event: undefined });
    const frame = requestAnimationFrame(() => {
      if (!target) return void reload();
      void request({
        id,
        action: "view",
        version: target.version,
        group: target.group,
        revision: target.revision,
        event: target.event,
        key: crypto.randomUUID(),
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      pending.current = null;
    };
  }, [reload, id, request, createdGroup]);
  function change(params: Omit<ReplayRequest, "version" | "id" | "key">, date?: string) {
    if (!data || error) return;
    const body = { id, group: data.group, key: crypto.randomUUID(), version: data.version, ...params };
    // A retry sends only the same body/key and always requests a complete projection.
    return request(body, date && canAppend(data, body) ? { base: data, date } : undefined);
  }
  return {
    data,
    busy,
    error,
    reload,
    change,
    canRetry: !!failed,
    retry: () => failed && request(failed),
  };
}
