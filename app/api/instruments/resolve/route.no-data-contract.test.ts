import { describe, expect, it, vi } from "vitest";
import type { ResolvedInstrument } from "../../../lib/instruments/metadata-contracts";
import { resolveInstrumentMetadataBatch } from "../../../lib/instruments/resolve-service";
import { InstrumentMetadataProviderError, type InstrumentMetadataProvider } from "../../../lib/instruments/providers/metadata-errors";
import { TencentMetadataProvider } from "../../../lib/instruments/providers/tencent-metadata";
import { SinaMetadataProvider } from "../../../lib/instruments/providers/sina-metadata";

const { resolve } = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("../../../lib/instruments/providers/metadata-router", async (original) => ({
  ...await original<typeof import("../../../lib/instruments/providers/metadata-router")>(),
  createMetadataRouter: () => ({ resolve }),
}));
import { GET } from "./route";

async function setup(raw: string, client: string) {
  const actual = await vi.importActual<typeof import("../../../lib/instruments/providers/metadata-router")>("../../../lib/instruments/providers/metadata-router");
  const records = new Map<string, ResolvedInstrument>();
  const repository = {
    get: vi.fn(async (id: string) => records.get(id)),
    getMany: vi.fn(async (ids: string[]) => new Map(ids.flatMap(id => records.has(id) ? [[id, records.get(id)!] as const] : []))),
    put: vi.fn(async (record: ResolvedInstrument) => { records.set(`${record.market}:${record.symbol}`, record); }),
  };
  const noData = (id: "hkex" | "eastmoney"): InstrumentMetadataProvider => ({
    id, supports: (lookup) => lookup.market === "HK",
    async resolve(lookup) {
      if (id === "hkex" && lookup.symbol === "700") return { market: "HK", symbol: "700", name: "受控中文名称", assetType: "stock", source: "hkex", confidence: "official", resolvedAt: new Date().toISOString() };
      throw new InstrumentMetadataProviderError("no-data", "fixture");
    },
  });
  const providerFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://qt.gtimg.cn/q=hk02148") return new Response(raw);
    if (url === "https://hq.sinajs.cn/list=rt_hk02148") return new Response('var hq_str_rt_hk02148="";');
    throw new Error(`Unexpected provider request: ${url}`);
  };
  const router = actual.createMetadataRouter(providerFetch, Date.now, { HK: [noData("hkex"), new TencentMetadataProvider(), noData("eastmoney"), new SinaMetadataProvider()] });
  resolve.mockImplementation((lookup, signal) => router.resolve(lookup, signal));
  const responses: { status: number; body: unknown }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const response = await GET(new Request(new URL(String(input), "http://localhost"), { ...init, headers: { "x-forwarded-for": client } }));
    responses.push({ status: response.status, body: await response.clone().json() });
    return response;
  };
  return { repository, records, responses, fetcher };
}

describe("metadata no-data route and client contract", () => {
  it("keeps missing metadata unresolved while caching an independent successful instrument", async () => {
    const ctx = await setup('v_pv_none_match="1";\n', "198.51.100.231");
    const result = await resolveInstrumentMetadataBatch([{ market: "HK", symbol: "2148" }, { market: "HK", symbol: "700" }], { repository: ctx.repository, fetcher: ctx.fetcher, concurrency: 1 });
    expect(ctx.responses.map(r => r.status)).toEqual([404, 200]);
    const attempts = [
      { source: "hkex", code: "no-data", message: "hkex 未找到证券" },
      { source: "tencent", code: "no-data", message: "tencent 未找到证券" },
      { source: "eastmoney", code: "no-data", message: "eastmoney 未找到证券" },
      { source: "sina", code: "no-data", message: "sina 未找到证券" },
    ];
    expect(ctx.responses[0].body).toEqual({ error: { code: "unresolved", message: "未找到该股票或 ETF", attempts } });
    expect(result.unresolved.get("HK:2148")?.attempts).toEqual(attempts);
    expect(result.resolved.has("HK:2148")).toBe(false);
    expect(result.unresolved.has("HK:700")).toBe(false);
    expect(result.resolved.get("HK:700")?.name).toBe("受控中文名称");
    expect([...ctx.records.keys()]).toEqual(["HK:700"]);
    expect(ctx.repository.put).toHaveBeenCalledTimes(1);
    expect(ctx.repository.put).toHaveBeenCalledWith(expect.objectContaining({ market: "HK", symbol: "700", name: "受控中文名称" }));
    const again = await resolveInstrumentMetadataBatch([{ market: "HK", symbol: "700" }], { repository: ctx.repository, fetcher: ctx.fetcher });
    expect(again.cacheHits).toBe(1);
    expect(ctx.responses).toHaveLength(2);
  });
  it("preserves malformed provider failure and does not cache the instrument", async () => {
    const ctx = await setup("<html>not metadata</html>", "198.51.100.232");
    const result = await resolveInstrumentMetadataBatch([{ market: "HK", symbol: "2148" }], { repository: ctx.repository, fetcher: ctx.fetcher });
    expect(ctx.responses[0].status).toBe(502);
    const attempts = [
      { source: "hkex", code: "no-data", message: "hkex 未找到证券" },
      { source: "tencent", code: "invalid-response", message: "tencent 响应无效" },
      { source: "eastmoney", code: "no-data", message: "eastmoney 未找到证券" },
      { source: "sina", code: "no-data", message: "sina 未找到证券" },
    ];
    expect(ctx.responses[0].body).toMatchObject({ error: { code: "invalid-response", attempts } });
    expect(result.unresolved.get("HK:2148")?.attempts).toEqual(attempts);
    expect(ctx.repository.put).not.toHaveBeenCalled();
    expect(ctx.records.size).toBe(0);
  });
});
