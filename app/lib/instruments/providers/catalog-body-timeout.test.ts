import { describe, expect, it, vi } from "vitest";
import { loadCatalogFile } from "./nasdaq-directory";
import { InstrumentMetadataProviderError } from "./metadata-errors";

describe("catalog response body failures", () => {
  for (const error of [
    new DOMException("timed out", "TimeoutError"),
    new DOMException("aborted", "AbortError"),
    new InstrumentMetadataProviderError("source-timeout", "timeout"),
  ]) {
    it(`classifies ${error.name} as timeout without caching`, async () => {
      const put = vi.fn();
      const response = new Response(
        new ReadableStream({
          start(controller) {
            controller.error(error);
          },
        }),
      );
      await expect(
        loadCatalogFile({
          cache: { match: async () => undefined, put },
          fetcher: async () => response,
          key: "https://example.test/catalog",
          now: 1,
          providerLabel: "catalog",
          validate: () => {},
        }),
      ).rejects.toMatchObject({ code: "source-timeout" });
      expect(put).not.toHaveBeenCalled();
    });
  }
  it("classifies other body failures as invalid response", async () => {
    const put = vi.fn();
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("broken"));
        },
      }),
    );
    await expect(
      loadCatalogFile({
        cache: { match: async () => undefined, put },
        fetcher: async () => response,
        key: "https://example.test/catalog",
        now: 1,
        providerLabel: "catalog",
        validate: () => {},
      }),
    ).rejects.toMatchObject({ code: "invalid-response" });
    expect(put).not.toHaveBeenCalled();
  });
});
