import type { HomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";
import type { DailyMarketDataRead } from "../../lib/storage/market-data-repository";
import type { ApiMarketDataRepository } from "../../lib/storage/sqlite-repositories";

type Request = { id: string; startDate: string; endDate: string };
type Entry = {
  request: Request;
  resolve: (data: DailyMarketDataRead) => void;
  reject: (error: unknown) => void;
};

// One inventory effect owns the queue and its cancellation signal. Only group
// reads issued in the same tick. Interactive reads keep their reserved slot.
export function createDailyInventoryReader(
  repository: Pick<ApiMarketDataRepository, "getDailyMarketBatch">,
  scheduler: HomeMarketReadScheduler,
  signal: AbortSignal,
) {
  let queue: Entry[] = [];
  function flush() {
    const waiting = queue;
    queue = [];
    for (let offset = 0; offset < waiting.length; offset += 8) {
      const group = waiting.slice(offset, offset + 8);
      const items = group.map(entry => entry.request);
      const key = "daily-inventory:" + JSON.stringify(items);
      void scheduler.read(key, readSignal => repository.getDailyMarketBatch(items, readSignal), signal)
        .then(results => {
          for (const entry of group) {
            const row = results.get(entry.request.id);
            if (row) entry.resolve(row);
            else entry.reject(new Error("未能读取该标的的本地行情"));
          }
        })
        .catch(error => { for (const entry of group) entry.reject(error); });
    }
  }
  return (request: Request) => new Promise<DailyMarketDataRead>((resolve, reject) => {
    if (queue.length === 0) queueMicrotask(flush);
    queue.push({ request, resolve, reject });
  });
}
