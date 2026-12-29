import { describe, expect, it } from "vitest";

import { buildStrategyDemoPreview } from "./strategy-demo-preview";

describe("strategy demo preview", () => {
  it("derives the 14 June plan without exposing future bars", () => {
    const preview = buildStrategyDemoPreview();

    expect(preview.asOf).toBe("2024-06-14");
    expect(preview.nextDate).toBe("2024-06-17");
    expect(preview.initialCapital).toBe("100000.00");
    expect(preview.cash).toBe("100000.00");
    expect(preview.holdings).toBe("无持仓");
    expect(preview.orders).toEqual([
      { side: "buy", instrumentId: "CN:DEMO-A", quantity: 100, timing: "2024-06-17 开盘" },
    ]);
    expect(preview.comparison).toContain("CN:DEMO-A 10.00%");
    expect(preview.comparison).toContain("CN:DEMO-B 1.96%");
    expect(JSON.stringify(preview)).not.toContain("2024-06-18");
  });
});
