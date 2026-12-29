import { afterEach, describe, expect, it, vi } from "vitest";

import { readAnalysisDraftState, readAnalysisSession, writeAnalysisDrafts } from "./analysis-session";

afterEach(() => sessionStorage.clear());

describe("analysis session recovery", () => {
  it("preserves the account and tab while clearing only an unparseable date field", () => {
    sessionStorage.setItem("tradereview:analysis:session:v1", JSON.stringify({
      scope: { nature: "live", reportCurrency: "CNY", accountIds: ["account-a"], simulationRunId: null },
      market: "US",
      tab: "patterns",
      filters: { preset: "custom", customStart: "bad", customEnd: "2025-04-30" },
    }));
    const session = readAnalysisSession();
    expect(session.scope.accountIds).toEqual(["account-a"]);
    expect(session.market).toBe("US");
    expect(session.tab).toBe("patterns");
    expect(session.filters).toEqual({ preset: "custom", customStart: "", customEnd: "2025-04-30" });
    expect(session.sessionIssue).toBe("partial");
  });

  it("keeps valid drafts in memory and reports corrupt storage without writing it back", () => {
    sessionStorage.setItem("tradereview:analysis:session:v1:drafts", "not-json");
    const state = readAnalysisDraftState();
    expect(state.drafts).toEqual({});
    expect(state.issue).toBe("unavailable");
    expect(sessionStorage.getItem("tradereview:analysis:session:v1:drafts")).toBe("not-json");
  });

  it("reports a persistence failure when storage rejects a draft write", () => {
    const removeItem = vi.spyOn(sessionStorage, "removeItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(writeAnalysisDrafts({})).toBe(false);
    removeItem.mockRestore();
  });
});
