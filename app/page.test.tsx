import { expect, it, vi } from "vitest";

const redirectMock = vi.hoisted(() =>
  vi.fn((destination: string): never => {
    throw new Error(`REDIRECT:${destination}`);
  }),
);
const strategyPrototypeMock = vi.hoisted(() => vi.fn());
const creationPrototypeMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ redirect: redirectMock }));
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
