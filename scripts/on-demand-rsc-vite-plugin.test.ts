import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { onDemandRsc, transformEntry } from "../build/on-demand-rsc-vite-plugin";

const source = readFileSync("node_modules/vinext/dist/server/app-ssr-entry.js", "utf8");
const target = realpathSync("node_modules/vinext/dist/server/app-ssr-entry.js");
const alias = resolve("node_modules/vinext/dist/server/app-ssr-entry.js");
const anchor = "\t\tawait clientReferencePreloader.preload();\n";
// Invoke actual hooks with the environment Vite supplies; this is not a build.
function harness() {
  const plugin = onDemandRsc();
  const transform = plugin.transform as (this: unknown, code: string, id: string) => { code: string } | undefined;
  const end = plugin.buildEnd as (this: unknown, error?: Error) => void;
  const start = plugin.buildStart as (this: unknown) => void;
  const config = plugin.configResolved as (config: unknown) => void;
  const app = (plugin.buildApp as { handler: (builder: unknown) => Promise<void> } | undefined)?.handler;
  const invoke = (environment: string, id: string, code = source) => transform.call({ environment: { name: environment } }, code, id);
  return { plugin, invoke, start: () => start.call({ environment: { name: "ssr" } }), end: (environment: string, error?: Error) => end.call({ environment: { name: environment } }, error), config, app };
}
describe("vinext SSR adapter", () => {
  it("removes only the installed eager call and rejects compatibility drift", () => {
    expect(transformEntry(source, "0.0.50", "0.5.26")).toBe(source.replace(anchor, ""));
    for (const [code, vinext, rsc] of [[source, "0.0.51", "0.5.26"], [source, "0.0.50", "0.5.27"], [source.replace(anchor, ""), "0.0.50", "0.5.26"], [source + anchor, "0.0.50", "0.5.26"]]) {
      expect(() => transformEntry(code, vinext, rsc)).toThrow("需要重新审查适配");
    }
  });
  it("is build-only and ignores unrelated environments and files", () => {
    const h = harness();
    expect(h.plugin.apply).toBe("build");
    expect(h.invoke("rsc", target)).toBeUndefined();
    expect(h.invoke("ssr", resolve("app-ssr-entry.js"))).toBeUndefined();
    expect(h.invoke("ssr", target)?.code).toBe(source.replace(anchor, ""));
    expect(() => h.end("ssr")).not.toThrow();
  });
  it.each([target + "?v=1", alias, alias + "?v=1"])("recognizes target identity %s", (id) => {
    const h = harness();
    expect(h.invoke("ssr", id)?.code).toBe(source.replace(anchor, ""));
    expect(() => h.end("ssr")).not.toThrow();
  });
  it("rejects a dependency whose resolved entry belongs to another package", () => {
    const original = process.cwd();
    const fixture = mkdtempSync(resolve(tmpdir(), "trade-rsc-fixture-"));
    try {
      mkdirSync(resolve(fixture, "node_modules/@vitejs/plugin-rsc/dist"), { recursive: true });
      symlinkSync(realpathSync("node_modules/vinext"), resolve(fixture, "node_modules/vinext"));
      symlinkSync(realpathSync("node_modules/@vitejs/plugin-rsc/dist/index.js"), resolve(fixture, "node_modules/@vitejs/plugin-rsc/dist/index.js"));
      writeFileSync(resolve(fixture, "package.json"), "{}");
      writeFileSync(resolve(fixture, "node_modules/@vitejs/plugin-rsc/package.json"), JSON.stringify({ name: "@vitejs/plugin-rsc", version: "0.5.26", main: "dist/index.js" }));
      process.chdir(fixture);
      const h = harness();
      expect(() => h.invoke("ssr", target)).toThrow("依赖解析不一致");
    } finally {
      process.chdir(original);
      rmSync(fixture, { recursive: true, force: true });
    }
  });
  it("rejects changed source through the actual transform hook", () => {
    expect(() => harness().invoke("ssr", target, source + "\n// drift")).toThrow("需要重新审查适配");
  });
  it("resets each SSR build, preserves prior errors and rejects watch or missing SSR", async () => {
    const h = harness();
    h.start(); h.invoke("ssr", target); h.end("ssr");
    h.start(); h.invoke("ssr", target); h.end("ssr");
    h.start(); expect(() => h.end("ssr", new Error("original"))).not.toThrow();
    expect(() => h.config({ root: process.cwd(), build: { watch: {} } })).toThrow("需要重新审查适配");
    expect(() => h.config({ root: process.cwd(), build: {}, resolve: { alias: [{ find: "@vitejs/plugin-rsc", replacement: "/other" }] } })).toThrow("需要重新审查适配");
    await expect(h.app!({ environments: {} })).rejects.toThrow("需要重新审查适配");
    await expect(h.app!({ environments: { ssr: { isBuilt: true } } })).resolves.toBeUndefined();
  });
  it("fails missing or repeated SSR hits without counting other environments", () => {
    const missing = harness();
    missing.invoke("rsc", target);
    expect(() => missing.end("rsc")).not.toThrow();
    expect(() => missing.end("ssr")).toThrow("需要重新审查适配");
    const duplicate = harness();
    duplicate.invoke("ssr", target);
    expect(() => duplicate.invoke("ssr", target)).toThrow("需要重新审查适配");
  });
});
