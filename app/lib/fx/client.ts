import type {
  FxReadResponse,
  FxRefreshResponse,
} from "./contracts";
import { createReadRequestCache } from "../storage/read-request-cache";

export type FxRatesClient = {
  getSnapshot: () => Promise<FxReadResponse>;
  refresh: () => Promise<FxRefreshResponse>;
};

export type { FxReadResponse, FxRefreshResponse, FxSnapshot } from "./contracts";

type FxFetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function parseBody<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok && !(body && typeof body === "object" && "status" in body)) {
    const message = body && typeof body === "object" && "error" in body &&
      body.error && typeof body.error === "object" && "message" in body.error
      ? String(body.error.message)
      : "汇率状态读取失败";
    throw new Error(message);
  }
  return body as T;
}

export function createFxRatesClient(
  fetcher: FxFetcher = (input, init) => fetch(input, init),
): FxRatesClient {
  const reads = createReadRequestCache();
  const readKey = "GET /api/fx";
  return {
    getSnapshot: async () => reads.read(readKey, () => fetcher("/api/fx", { cache: "no-store" }).then(parseBody<FxReadResponse>)),
    refresh: async () => {
      reads.invalidate(readKey);
      try {
        return await fetcher("/api/fx", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }).then(parseBody<FxRefreshResponse>);
      } finally { reads.invalidate(readKey); }
    },
  };
}
