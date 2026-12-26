import { expect, it } from "vitest";
import { ApiAbortedError, ApiForbiddenError, ApiPayloadTooLargeError } from "./errors";
import {
  assertSameOriginMutation,
  DEFAULT_JSON_BODY_LIMIT,
  drainMutationBody,
  readBoundedJson,
  readSameOriginJson,
} from "./request";

const url = "http://127.0.0.1:3333/api/example";
it("rejects a foreign port and a conflicting fetch site before consuming the body", () => {
  for (const headers of [
    new Headers({ origin: "http://127.0.0.1:3334" }),
    new Headers({ origin: new URL(url).origin, "sec-fetch-site": "same-site" }),
  ]) {
    const request = new Request(url, { method: "POST", body: "{}", headers });
    expect(() => assertSameOriginMutation(request)).toThrow(ApiForbiddenError);
    expect(request.bodyUsed).toBe(false);
  }
});

it("rejects a foreign origin before reading the JSON body", async () => {
  const request = new Request(url, {
    method: "POST",
    body: "{",
    headers: { origin: "http://127.0.0.1:3334" },
  });

  await expect(readSameOriginJson(request)).rejects.toThrow(ApiForbiddenError);
  expect(request.bodyUsed).toBe(false);
});

it("counts incoming bytes, including ignored payloads, while accepting bodyless operations", async () => {
  const post = (body?: string) => new Request(url, { method: "POST", body });
  await expect(readBoundedJson(post('"港"'), 5)).resolves.toBe("港");
  await expect(readBoundedJson(post('"港"'), 4)).rejects.toThrow(ApiPayloadTooLargeError);
  await expect(drainMutationBody(post())).resolves.toBeUndefined();
  await expect(drainMutationBody(post(" ".repeat(DEFAULT_JSON_BODY_LIMIT + 1)))).rejects.toThrow(ApiPayloadTooLargeError);
});

it("cancels a pending body read on disconnect before a handler can write", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  const init = { method: "POST", body: stream, signal: controller.signal, duplex: "half" };
  const pending = readBoundedJson(new Request(url, init));
  controller.abort();
  await expect(pending).rejects.toThrow(ApiAbortedError);
  expect(cancelled).toBe(true);
});
