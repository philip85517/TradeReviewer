import { describe, expect, it } from "vitest";

import type { RecallDocument } from "./types";
import { fetchRecallDocument, saveRecallDocument } from "./repository";

const document: RecallDocument = {
  version: 1,
  episodeId: "episode",
  revision: 0,
  decisions: [],
  snapshots: [],
  working: {
    drawings: [],
    timeframe: "1D",
    cursor: "2026-01-01T00:00:00.000Z",
    executionCursor: "2026-01-01T00:00:00.000Z",
    selectedDecisionId: null,
  },
  status: "in-progress",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Recall browser repository", () => {
  it("loads a nullable document from the GET endpoint", async () => {
    const fetcher = async () => new Response(JSON.stringify(document), { status: 200 });
    await expect(fetchRecallDocument("episode", fetcher)).resolves.toEqual(document);
    const missing = async () => new Response(JSON.stringify({ error: { code: "not-found", message: "Recall document not found" } }), { status: 404 });
    await expect(fetchRecallDocument("episode", missing)).resolves.toBeNull();
  });

  it("does not turn non-canonical 404s or service failures into an empty draft", async () => {
    const cases = [
      { status: 404, body: { error: { code: "storage-unavailable", message: "upstream failed" } } },
      { status: 404, body: { error: { code: "episode-not-found", message: "round not found" } } },
      { status: 404, body: { error: { message: "unexpected not found" } } },
      { status: 503, body: { error: { code: "storage-unavailable", message: "storage offline" } } },
    ];

    for (const result of cases) {
      const fetcher = async () => Response.json(result.body, { status: result.status });
      await expect(fetchRecallDocument("episode", fetcher)).rejects.toMatchObject({ status: result.status });
    }
  });

  it("rejects a valid document that does not acknowledge this episode and revision", async () => {
    for (const result of [document, { ...document, revision: 2 }, { ...document, episodeId: "other", revision: 1 }]) {
      const fetcher = async () => Response.json(result);
      await expect(saveRecallDocument(document, { fetcher })).rejects.toMatchObject({ code: "invalid-response" });
    }
    const other = async () => Response.json({ ...document, episodeId: "other" });
    await expect(fetchRecallDocument("episode", other)).rejects.toMatchObject({ code: "invalid-response" });
  });

  it("sends an explicit CAS save envelope and maps conflict responses", async () => {
    let request: RequestInit | undefined;
    const fetcher = async (_input: string, init?: RequestInit) => {
      request = init;
      return new Response(JSON.stringify({ ...document, revision: 1 }), { status: 200 });
    };
    await saveRecallDocument(document, { expectedRevision: 0, finalize: false, fetcher });
    expect(request?.method).toBe("PUT");
    expect(JSON.parse(String(request?.body))).toMatchObject({ expectedRevision: 0, finalize: false });

    const conflict = async () => new Response(JSON.stringify({ error: { code: "conflict", message: "stale" } }), { status: 409 });
    await expect(saveRecallDocument(document, { fetcher: conflict })).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});
