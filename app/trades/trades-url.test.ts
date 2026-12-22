import { describe, expect, it } from "vitest";
import { readFormalWorkspaceView, readTradesRoute, serializeTradesSearchParams } from "./trades-url";

describe("trades URL compatibility", () => {
  it("keeps server searchParams arrays from selecting a room", () => {
    expect(readFormalWorkspaceView("settings")).toBe("settings");
    expect(readFormalWorkspaceView("not-a-room")).toBeUndefined();
    expect(readFormalWorkspaceView(["settings", "data"])).toBeUndefined();
    expect(readTradesRoute({ view: ["settings", "data"] })).toEqual({
      kind: "workspace", view: "library",
    });
  });

  it("keeps simulation separate and preserves each entrance's repeated-key semantics", () => {
    const params = { view: "simulation", account: ["A", "B"], mode: "stocks" };
    expect(readTradesRoute(params)).toEqual({ kind: "simulation" });
    expect(serializeTradesSearchParams(params)).toBe("view=simulation&mode=stocks");
    expect(readTradesRoute({ view: ["simulation", "data"] })).toEqual({ kind: "workspace", view: "library" });
    expect(readTradesRoute(new URL("http://localhost/trades?view=simulation&view=data"))).toEqual({ kind: "simulation" });
    expect(readTradesRoute(new URL("http://localhost/trades?view=settings&view=data"))).toEqual({ kind: "workspace", view: "settings" });
  });

  it("leaves non-trades URLs to the outer router", () => {
    expect(readTradesRoute(new URL("http://localhost/strategy"))).toEqual({ kind: "external" });
  });
});
