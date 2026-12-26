import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CashSummary } from "../../lib/cash/cash-model";
import type { CashBaselineMutation } from "../../lib/cash/cash-baseline-contracts";
import { useWorkspaceCash } from "./use-workspace-cash";

const responseSummary: CashSummary = {
  todayProceeds: {
    baseCurrency: "CNY",
    originalByCurrency: { CNY: "0" },
    convertedCny: "0",
    converted: "0",
    convertedHkd: null,
    targetCurrency: "CNY",
    conversion: "same-currency",
    fxSnapshotId: null,
    note: "test",
  },
  cashTotal: {
    baseCurrency: "CNY",
    originalByCurrency: { CNY: "0" },
    convertedCny: "0",
    converted: "0",
    convertedHkd: null,
    targetCurrency: "CNY",
    conversion: "same-currency",
    fxSnapshotId: null,
    note: "test",
  },
  todayProceedsStatus: "zero",
  cashTotalStatus: "available",
  coverage: { included: 0, excluded: 0, missing: 0 },
  asOf: null,
  missingReasons: [],
  byScope: {},
  updatedAt: null,
};

const emptyBaselines = { version: 1, records: [] };

const savedBaseline = {
  version: 1,
  records: [{
    id: "cash:live:account-a:CNY",
    scope: { nature: "live" as const, simulationRunId: null },
    accountId: "account-a",
    currency: "CNY" as const,
    balance: "123.45",
    asOf: "2026-09-01T00:00:00.000Z",
    source: "隔离测试",
    revision: 0,
    updatedAt: "2026-09-01T00:00:00.000Z",
  }],
  history: [],
};

function saveMutation(accountId = "account-a"): CashBaselineMutation {
  return {
    scope: { nature: "live", simulationRunId: null },
    accountId,
    currency: "CNY",
    balance: "123.45",
    asOf: "2026-09-01T00:00:00.000Z",
    source: "隔离测试",
    expectedRevision: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(nextResolve => { resolve = nextResolve; });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/cash/baselines")) return Promise.resolve(Response.json(emptyBaselines));
    return Promise.resolve(Response.json(responseSummary));
  }));
});

describe("useWorkspaceCash initial readiness gate", () => {
  it("waits for the first persisted inputs, then reads cash and baseline once", async () => {
    const input = {
      activeView: "library" as "library" | "settings",
      settingsOpened: false,
      initialCashReady: false,
      showDemo: false,
      sharedScope: { nature: "live" as const, accountIds: [], reportCurrency: "CNY" as const, simulationRunId: null },
      sharedAccountOptions: [],
      instrumentMetadata: undefined,
      fxSnapshot: undefined,
      importedExecutions: [],
    };
    const { result, rerender } = renderHook((props: typeof input) => useWorkspaceCash(props), { initialProps: input });

    await waitFor(() => expect(vi.mocked(fetch)).not.toHaveBeenCalled());
    rerender({ ...input, activeView: "settings", settingsOpened: true });
    await waitFor(() => expect(vi.mocked(fetch)).not.toHaveBeenCalled());
    rerender({ ...input, activeView: "settings", settingsOpened: true, initialCashReady: true });

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/trading-room/cash?")).length).toBe(1);
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/cash/baselines")).length).toBe(1);
    await waitFor(() => expect(result.current.cashLoadingForScope).toBe(false));
  });

  it("hides the prior baseline after a read-only refresh fails", async () => {
    const baseline = {
      version: 1,
      records: [{
        id: "cash:live:account-a:CNY",
        scope: { nature: "live", simulationRunId: null },
        accountId: "account-a",
        currency: "CNY",
        balance: "100",
        asOf: "2026-09-01T00:00:00.000Z",
        updatedAt: "2026-09-01T00:00:00.000Z",
      }],
    };
    let failSummary = false;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/cash/baselines")) return Promise.resolve(Response.json(baseline));
      if (failSummary) return Promise.resolve(Response.json({ error: { code: "storage-unavailable", message: "摘要读取失败" } }, { status: 503 }));
      return Promise.resolve(Response.json(responseSummary));
    }));

    const input = {
      activeView: "settings" as "library" | "settings",
      settingsOpened: true,
      initialCashReady: true,
      showDemo: false,
      sharedScope: { nature: "live" as const, accountIds: ["account-a"], reportCurrency: "CNY" as const, simulationRunId: null },
      sharedAccountOptions: [{ id: "account-a", label: "账户 A" }],
      instrumentMetadata: undefined,
      fxSnapshot: undefined,
      importedExecutions: [],
    };
    const { result } = renderHook(() => useWorkspaceCash(input));
    await waitFor(() => expect(result.current.cashLoadingForScope).toBe(false));
    expect(result.current.cashBaselineForScope.records).toHaveLength(1);

    failSummary = true;
    await act(async () => {
      await expect(result.current.refreshCashData()).resolves.toBe(false);
    });
    expect(result.current.cashErrorForScope).toBe("摘要读取失败");
    expect(result.current.cashBaselineForScope.records).toHaveLength(0);
    expect(result.current.cashBaselineDetailsForScope).toHaveLength(0);
  });

  it("re-reads the returned account after an in-flight save crosses an unrelated account", async () => {
    const saveResponse = deferred<Response>();
    const calls: string[] = [];
    let baselineState: typeof emptyBaselines | typeof savedBaseline = emptyBaselines;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "PUT") return saveResponse.promise;
      return Promise.resolve(Response.json(url.includes("/cash/baselines") ? baselineState : responseSummary));
    }));
    const input = {
      activeView: "settings" as const,
      settingsOpened: true,
      initialCashReady: true,
      showDemo: false,
      sharedScope: { nature: "live" as const, accountIds: ["account-a"], reportCurrency: "CNY" as const, simulationRunId: null },
      sharedAccountOptions: [{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }],
      instrumentMetadata: undefined,
      fxSnapshot: undefined,
      importedExecutions: [],
    };
    const { result, rerender } = renderHook((props: typeof input) => useWorkspaceCash(props), { initialProps: input });
    await waitFor(() => expect(calls.filter(call => call.startsWith("GET ")).length).toBe(2));

    let savePromise!: Promise<unknown>;
    await act(async () => {
      savePromise = result.current.saveCashBaseline(saveMutation());
    });
    rerender({ ...input, sharedScope: { ...input.sharedScope, accountIds: ["account-b"] } });
    expect(result.current.cashSaving).toBe(false);
    await waitFor(() => expect(calls.filter(call => call.includes("accountId=account-b")).length).toBeGreaterThan(0));
    rerender(input);
    expect(result.current.cashSaving).toBe(true);
    const readsBeforeSaveResponse = calls.filter(call => call.startsWith("GET ")).length;

    await act(async () => {
      baselineState = savedBaseline;
      saveResponse.resolve(Response.json(savedBaseline));
      await savePromise;
    });

    await waitFor(() => expect(result.current.cashSaving).toBe(false));
    await waitFor(() => expect(result.current.cashBaselineForScope.records.map(record => record.accountId)).toEqual(["account-a"]));
    expect(calls.filter(call => call.startsWith("GET ")).length).toBe(readsBeforeSaveResponse + 2);
    expect(calls.filter(call => call.startsWith("PUT "))).toHaveLength(1);
  });

  it("keeps each same-account scope locked while two writes settle independently", async () => {
    const accountASave = deferred<Response>();
    const accountBSave = deferred<Response>();
    const calls: string[] = [];
    let baselineState: typeof emptyBaselines | typeof savedBaseline = emptyBaselines;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { accountId: string };
        return body.accountId === "account-a" ? accountASave.promise : accountBSave.promise;
      }
      return Promise.resolve(Response.json(url.includes("/cash/baselines") ? baselineState : responseSummary));
    }));
    const input = {
      activeView: "settings" as const,
      settingsOpened: true,
      initialCashReady: true,
      showDemo: false,
      sharedScope: { nature: "live" as const, accountIds: ["account-a"], reportCurrency: "CNY" as const, simulationRunId: null },
      sharedAccountOptions: [{ id: "account-a", label: "账户 A" }, { id: "account-b", label: "账户 B" }],
      instrumentMetadata: undefined,
      fxSnapshot: undefined,
      importedExecutions: [],
    };
    const { result, rerender } = renderHook((props: typeof input) => useWorkspaceCash(props), { initialProps: input });
    await waitFor(() => expect(calls.filter(call => call.startsWith("GET ")).length).toBe(2));
    let accountASavePromise!: Promise<unknown>;
    await act(async () => {
      accountASavePromise = result.current.saveCashBaseline(saveMutation("account-a"));
    });
    rerender({ ...input, sharedScope: { ...input.sharedScope, accountIds: ["account-b"] } });
    expect(result.current.cashSaving).toBe(false);
    let accountBSavePromise!: Promise<unknown>;
    await act(async () => {
      accountBSavePromise = result.current.saveCashBaseline(saveMutation("account-b"));
    });
    expect(result.current.cashSaving).toBe(true);
    rerender(input);
    expect(result.current.cashSaving).toBe(true);

    await act(async () => {
      accountBSave.resolve(Response.json({
        ...savedBaseline,
        records: [{ ...savedBaseline.records[0], id: "cash:live:account-b:CNY", accountId: "account-b" }],
      }));
      await accountBSavePromise;
    });
    expect(result.current.cashSaving).toBe(true);
    await act(async () => {
      baselineState = savedBaseline;
      accountASave.resolve(Response.json(savedBaseline));
      await accountASavePromise;
    });
    await waitFor(() => expect(result.current.cashSaving).toBe(false));
    expect(calls.filter(call => call.startsWith("PUT "))).toHaveLength(2);
  });
});
