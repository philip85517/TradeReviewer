import { expect, it, vi } from "vitest";

const openAsBlobMock = vi.hoisted(() => vi.fn());

const redirectMock = vi.hoisted(() =>
  vi.fn((destination: string): never => {
    throw new Error(`REDIRECT:${destination}`);
  }),
);
const strategyPrototypeMock = vi.hoisted(() => vi.fn());
const creationPrototypeMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("node:fs", () => ({ openAsBlob: openAsBlobMock }));
vi.mock("./components/trade-review-workspace", () => ({
  TradeReviewWorkspace: () => <div data-testid="legacy-workspace" />,
}));
vi.mock("./components/strategy-prototype/strategy-prototype", () => ({
  StrategyPrototype: strategyPrototypeMock,
}));
vi.mock("./components/strategy-prototype/creation-prototype", () => ({
  CreationPrototype: creationPrototypeMock,
}));
vi.mock("./lib/demo/server-replay-provider", () => ({
  getDemoReplayFrame: vi.fn(),
}));

import Home from "./page";
import { proxy } from "../proxy";

it("redirects the ordinary root request to the real homepage", async () => {
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow(
    "REDIRECT:/home",
  );
  expect(redirectMock).toHaveBeenCalledWith("/home");
  redirectMock.mockClear();
});

it("preserves homepage query state when redirecting the root", async () => {
  await expect(
    Home({
      searchParams: Promise.resolve({
        state: "saved-state",
        contributionState: ["current", "historical"],
      }),
    }),
  ).rejects.toThrow(
    "REDIRECT:/home?state=saved-state&contributionState=current&contributionState=historical",
  );
  redirectMock.mockClear();
});

it.each(["A", "B"] as const)(
  "keeps the development strategy %s prototype reachable",
  async (variant) => {
  const result = await Home({
    searchParams: Promise.resolve({ prototype: "strategy", variant }),
  });

  expect(result).toMatchObject({ type: strategyPrototypeMock, props: { variant } });
  expect(redirectMock).not.toHaveBeenCalled();
  },
);

it("keeps the development strategy creation prototype reachable", async () => {
  const result = await Home({
    searchParams: Promise.resolve({ prototype: "strategy-create", variant: "A" }),
  });

  expect(result).toMatchObject({ type: creationPrototypeMock, props: {} });
  expect(redirectMock).not.toHaveBeenCalled();
});

it("forwards the original query before the page probe, leaving other routes and developer prototypes alone", async () => {
  const query = "?tag=x%20y&state=one&tag=x+y&state=two";
  const request = (path: string, method = "GET") => new Request(`http://localhost${path}`, { method });
  for (const method of ["GET", "HEAD"]) {
    const response = await proxy(request(`/${query}`, method));
    expect(response?.status).toBe(307);
    expect(response?.headers.get("Location")).toBe(`/home${query}`);
  }
  expect(proxy(request("/?prototype=strategy&variant=A"))).toBeUndefined();
  expect(proxy(request("/home?state=x"))).toBeUndefined();
  expect(proxy(request("/?state=x", "POST"))).toBeUndefined();
});

it("serves the exact OCR WASM resource only in production", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const bytes = new Uint8Array([0, 1, 2]);
  const blob = { size: bytes.byteLength, stream: () => new Response(bytes).body! };
  openAsBlobMock.mockResolvedValue(blob);
  const request = (method: "GET" | "HEAD") =>
    new Request("http://localhost/ocr/ort/ort-wasm-simd-threaded.jsep.wasm?cache=1", { method });
  try {
    const get = await proxy(request("GET"));
    expect(get?.status).toBe(200);
    expect(get?.headers.get("Content-Type")).toBe("application/wasm");
    expect(get?.headers.get("Content-Length")).toBe(String(blob.size));
    expect(await get?.arrayBuffer()).toEqual(bytes.buffer);

    const head = await proxy(request("HEAD"));
    expect(head?.status).toBe(200);
    expect(head?.body).toBeNull();
    expect(openAsBlobMock).toHaveBeenCalledTimes(2);
    expect(openAsBlobMock).toHaveBeenCalledWith(
      expect.stringMatching(/dist[\\/]client[\\/]ocr[\\/]ort[\\/]ort-wasm-simd-threaded\.jsep\.wasm$/),
      { type: "application/wasm" },
    );
  } finally {
    vi.unstubAllEnvs();
    openAsBlobMock.mockReset();
  }
});

it("leaves OCR requests to static handling outside production or when the file is absent", async () => {
  const request = () => new Request("http://localhost/ocr/ort/ort-wasm-simd-threaded.jsep.wasm");
  vi.stubEnv("NODE_ENV", "development");
  try {
    expect(await proxy(request())).toBeUndefined();
    expect(openAsBlobMock).not.toHaveBeenCalled();

    vi.stubEnv("NODE_ENV", "production");
    openAsBlobMock.mockRejectedValueOnce(new Error("missing fixture"));
    expect(await proxy(request())).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    openAsBlobMock.mockReset();
  }
});
