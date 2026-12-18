import { describe, expect, it, vi } from "vitest";
import { generateMetadata } from "./layout";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

async function metadataUrl() {
  const { metadataBase } = await generateMetadata();
  if (typeof metadataBase !== "string" && !(metadataBase instanceof URL)) throw new Error("Missing metadata URL");
  return new URL(metadataBase);
}

describe("generateMetadata protocol", () => {
  it.each([
    ["localhost:3400", "http:"],
    ["127.0.0.1:3400", "http:"],
    ["127.255.255.255:3400", "http:"],
    ["[::1]:3400", "http:"],
    ["localhost.example:3400", "https:"],
    ["127.example:3400", "https:"],
    ["example.com", "https:"],
  ])("infers %s as %s", async (host, protocol) => {
    request.headers = new Headers({ host });
    expect((await metadataUrl()).protocol).toBe(protocol);
  });

  it("honors forwarded host and protocol", async () => {
    request.headers = new Headers({ host: "example.com", "x-forwarded-host": "127.0.0.1:3400", "x-forwarded-proto": "https" });
    expect((await metadataUrl()).href).toBe("https://127.0.0.1:3400/");
  });
});
