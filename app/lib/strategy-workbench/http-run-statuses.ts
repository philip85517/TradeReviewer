export type RemoteRunStatus = '未开始' | '暂停' | '完成' | '未知';

/** Reads only aggregate saved progress; it never initializes or advances a run. */
export async function readRemoteRunStatuses(endpoint: string, signal?: AbortSignal, request: typeof fetch = fetch): Promise<Record<string, RemoteRunStatus>> {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(endpoint)) throw new Error('服务地址无效');
  const response = await request(`${url.origin}/run-statuses`, { signal });
  if (!response.ok) throw new Error('读取状态失败');
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 1 || !('statuses' in data)) throw new Error('状态格式无效');
  const statuses = data.statuses;
  if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses) || Object.entries(statuses).some(([id, status]) => !id || !['未开始', '暂停', '完成'].includes(status as string))) throw new Error('状态格式无效');
  return statuses as Record<string, RemoteRunStatus>;
}
