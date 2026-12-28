import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { Coverage, Draft } from "../../lib/contracts/strategy-experiments";

export function coverageBias(coverage?: Coverage) {
  if (!coverage) return "";
  return " · 覆盖偏差 · 排除 " + coverage.gaps.map((g) => g.id).join("、");
}

export function useCoverage(draft: Draft, validRange: boolean) {
  const { id, universe, market, date, time, timeZone, term } = draft;
  const [attempt, retry] = useState(0);
  const active = validRange && universe === "sample-gaps" && market === "CN-SH";
  // A → B → A must not reuse the first A response. Editing costs or the name keeps the same check.
  const scope = useMemo(
    () => ({ active, id, universe, market, date, time, timeZone, term, attempt }),
    [active, id, universe, market, date, time, timeZone, term, attempt],
  );
  const [result, setResult] = useState<{ scope: typeof scope; data?: Coverage; error?: string }>();
  const body = useEffectEvent(() =>
    JSON.stringify({ action: "coverage", draft: { ...draft, coverageToken: undefined } }),
  );
  useEffect(() => {
    if (!scope.active) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch("/api/strategy/experiments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body(),
      signal,
    })
      .then(async (response) => {
        const data = (await response.json()) as Coverage;
        if (!response.ok || !data.token || !data.eligible?.length || !data.gaps?.length) throw Error();
        if (!signal.aborted) setResult({ scope, data });
      })
      .catch(() => {
        if (!signal.aborted) setResult({ scope, error: "证券池覆盖核验失败，请重试或更换标的池。" });
      });
    return () => controller.abort();
  }, [scope]);
  const current = result?.scope === scope ? result : undefined;
  return { active, ...current, retry: () => retry((n) => n + 1) };
}
