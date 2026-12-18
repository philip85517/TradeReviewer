import { afterEach, expect, it, vi } from "vitest";
import { tradeRepairClient } from "./trade-repair-client";

afterEach(() => vi.unstubAllGlobals());
it("requests the explicit delta and surfaces errors", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ upserts: [], removedIds: [] }) }).mockResolvedValueOnce({ ok: false, json: async () => ({ error: { message: "conflict" } }) });
  vi.stubGlobal("fetch", fetchMock);
  const request = { id: "r", instrumentId: "i", accountId: "a", reason: "test", changes: [] };
  await tradeRepairClient.reviseChanges(request);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/storage/trade-revisions?result=changes");
  await expect(tradeRepairClient.reviseChanges(request)).rejects.toThrow("conflict");
});
