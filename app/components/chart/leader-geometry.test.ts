import { describe, expect, it } from "vitest";

import { crossesInterior } from "./leader-geometry";

const box = { x: 10, y: 20, w: 30, h: 20 };

describe("price leader geometry", () => {
  it("detects a segment that passes through the open interior", () => {
    expect(crossesInterior({ x: 0, y: 0 }, { x: 60, y: 60 }, box)).toBe(true);
    expect(crossesInterior({ x: 20, y: 25 }, { x: 30, y: 35 }, box)).toBe(true);
  });

  it("ignores edge and corner contact", () => {
    expect(crossesInterior({ x: 0, y: 20 }, { x: 60, y: 20 }, box)).toBe(false);
    expect(crossesInterior({ x: 0, y: 0 }, { x: 10, y: 20 }, box)).toBe(false);
    expect(crossesInterior({ x: 10, y: 20 }, { x: 40, y: 20 }, box)).toBe(false);
  });

  it("handles vertical, horizontal, reverse and degenerate segments", () => {
    expect(crossesInterior({ x: 20, y: 0 }, { x: 20, y: 60 }, box)).toBe(true);
    expect(crossesInterior({ x: 0, y: 30 }, { x: 60, y: 30 }, box)).toBe(true);
    expect(crossesInterior({ x: 60, y: 60 }, { x: 0, y: 0 }, box)).toBe(true);
    expect(crossesInterior({ x: 15, y: 25 }, { x: 15, y: 25 }, box)).toBe(true);
    expect(crossesInterior({ x: 10, y: 25 }, { x: 10, y: 25 }, box)).toBe(false);
    expect(crossesInterior({ x: 0, y: 0 }, { x: 5, y: 5 }, box)).toBe(false);
  });
});
