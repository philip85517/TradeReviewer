import type { StrategyDefinition, StrategyDefinitionInput, StrategyRun } from "../../lib/contracts/strategy";

export class UnconfirmedSave extends Error {
  constructor() { super("无法确认保存结果。请先核对，避免重复提交。"); }
}

export function matchesSave(item: StrategyDefinition, input: StrategyDefinitionInput, previous?: StrategyDefinition) {
  return typeof item?.id === "string" && !!item.id && (!previous || previous.id === item.id)
    && typeof item.versionId === "string" && !!item.versionId && item.versionId !== previous?.versionId
    && item.version === (previous?.version ?? 0) + 1 && item.name === input.name
    && item.market === input.market && item.kind === input.kind && item.currency === input.currency
    && (["entry", "risk", "exit"] as const).every(key => {
      const group = item.rules?.[key];
      return Array.isArray(group) && group.length === input.rules[key].length && group.every((rule, i) => {
        const submitted = input.rules[key][i];
        return rule?.id === submitted.id && rule.label === submitted.label && rule.enabled === submitted.enabled;
      });
    });
}

async function request<T>(path: string, method = "GET", body?: unknown, saving = false): Promise<T> {
  const response = await fetch("/api/strategy" + path, {
    method, cache: "no-store",
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    if (saving) throw new UnconfirmedSave();
    throw new Error(method === "GET"
      ? "暂时无法连接策略服务，请重新读取。"
      : "连接中断，无法确认保存结果。请重新读取后核对。");
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409) throw new Error("运行或策略版本已更新，请重新读取。");
  if (saving && response.ok && !result) throw new UnconfirmedSave();
  if (!response.ok || !result) throw new Error((result as { error?: { message?: string } } | null)?.error?.message
    || (saving ? "无法保存策略，请稍后重试。" : "无法读取策略，请稍后重试。"));
  return result as T;
}

function checked(run: StrategyRun) {
  if (!run.checkpoint || run.checkpoint.date !== run.viewDate || run.viewDate > run.latestDate
    || [...run.bars, ...run.checkpoints, ...run.decisions].some(r => r.date > run.viewDate)) {
    throw new Error("回放数据与查看日期不一致，请重新读取。");
  }
  return run;
}

const path = (item: { id: string }) => "/" + encodeURIComponent(item.id);
export const strategyApi = {
  list: () => request<StrategyDefinition[]>(""),
  async latest(item: StrategyDefinition) {
    const runs = await request<StrategyRun[]>(path(item) + "/runs");
    const match = runs.find(r => r.strategyVersionId === item.versionId);
    return match && checked(match);
  },
  async save(input: StrategyDefinitionInput, previous?: StrategyDefinition) {
    const next = previous
      ? await request<StrategyDefinition>(path(previous), "PUT", { definition: input, expectedVersion: previous.version }, true)
      : await request<StrategyDefinition>("", "POST", input, true);
    if (!matchesSave(next, input, previous)) throw new UnconfirmedSave();
    return next;
  },
  remove: (item: StrategyDefinition) => request(path(item), "DELETE"),
  start: (item: StrategyDefinition) => request<StrategyRun>(path(item) + "/runs", "POST", {}).then(checked),
  advance: (run: StrategyRun) => request<StrategyRun>("/runs" + path(run) + "/advance", "POST", {
    expectedRevision: run.revision, idempotencyKey: crypto.randomUUID(),
  }).then(checked),
  view: (run: StrategyRun, viewDate: string) =>
    request<StrategyRun>("/runs" + path(run) + "/view", "PUT", { viewDate }).then(checked),
};
