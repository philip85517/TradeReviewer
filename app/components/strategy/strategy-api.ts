import type { StrategyDefinition, StrategyDefinitionInput, StrategyRun } from "../../lib/contracts/strategy";

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch("/api/strategy" + path, {
    method, cache: "no-store",
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new Error(method === "GET"
      ? "暂时无法连接策略服务，请重新读取。"
      : "连接中断，无法确认保存结果。请重新读取后核对。");
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409) throw new Error("运行或策略版本已更新，请重新读取。");
  if (!response.ok || !result) throw new Error((result as { error?: { message?: string } } | null)?.error?.message || "无法读取策略，请稍后重试。");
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
  save: (input: StrategyDefinitionInput, previous?: StrategyDefinition) => previous
    ? request<StrategyDefinition>(path(previous), "PUT", { definition: input, expectedVersion: previous.version })
    : request<StrategyDefinition>("", "POST", input),
  remove: (item: StrategyDefinition) => request(path(item), "DELETE"),
  start: (item: StrategyDefinition) => request<StrategyRun>(path(item) + "/runs", "POST", {}).then(checked),
  advance: (run: StrategyRun) => request<StrategyRun>("/runs" + path(run) + "/advance", "POST", {
    expectedRevision: run.revision, idempotencyKey: crypto.randomUUID(),
  }).then(checked),
  view: (run: StrategyRun, viewDate: string) =>
    request<StrategyRun>("/runs" + path(run) + "/view", "PUT", { viewDate }).then(checked),
};
