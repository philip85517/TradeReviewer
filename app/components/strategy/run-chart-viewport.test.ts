import { describe, expect, it } from "vitest";

import { centerRunRange, revealRunIndex } from "./run-chart-viewport";

describe("strategy run chart viewport", () => {
  it("centers T0 and leaves room around a short run", () => {
    expect(centerRunRange(1)).toEqual({ from: -2, to: 2 });
    expect(centerRunRange(2)).toEqual({ from: -2.5, to: 3.5 });
    expect(centerRunRange(3)).toEqual({ from: -2.5, to: 4.5 });
  });

  it("keeps growing runs spread out before moving to a trailing window", () => {
    expect(centerRunRange(8)).toEqual({ from: -2.5, to: 9.5 });
    expect(centerRunRange(30)).toEqual({ from: 11.5, to: 29.5 });
  });

  it("translates only as much as needed to reveal a new bar", () => {
    expect(revealRunIndex({ from: 0, to: 5 }, 6)).toEqual({ from: 1.5, to: 6.5 });
    expect(revealRunIndex({ from: 4, to: 9 }, 2)).toEqual({ from: 1.5, to: 6.5 });
    expect(revealRunIndex({ from: 0, to: 5 }, 3)).toEqual({ from: 0, to: 5 });
  });
});
