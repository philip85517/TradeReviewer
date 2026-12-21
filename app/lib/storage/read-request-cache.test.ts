import { describe, expect, it } from "vitest";
import { createReadRequestCache } from "./read-request-cache";

describe("read request cache", () => {
  it("shares one in-flight read and releases it after completion", async () => {
    const cache = createReadRequestCache();
    let calls = 0;
    let resolve!: (value: string) => void;
    const loader = () => { calls++; return new Promise<string>(done => { resolve = done; }); };
    const first = cache.read("settings", loader);
    const second = cache.read("settings", loader);
    expect(calls).toBe(0); // loaders are scheduled together in one microtask
    await Promise.resolve();
    resolve("one");
    await expect(Promise.all([first, second])).resolves.toEqual(["one", "one"]);
    await cache.read("settings", async () => "two");
    expect(calls).toBe(1);
  });

  it("lets a write/refresh bypass an older flight", async () => {
    const cache = createReadRequestCache();
    let oldResolve!: (value: string) => void;
    const old = cache.read("fx", () => new Promise<string>(resolve => { oldResolve = resolve; }));
    const fresh = cache.read("fx", async () => "fresh", { force: true });
    await Promise.resolve();
    oldResolve("old");
    await expect(fresh).resolves.toBe("fresh");
    await expect(old).resolves.toBe("old");
  });
});
