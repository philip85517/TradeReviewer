import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const anchor = "\t\tawait clientReferencePreloader.preload();\n";
const sha256 = "2ea4d6711aa2fd99e29fae25977ad65e347df9c1cbe7f77537caeffc553a729b";
const failure = "vinext SSR 按需引用适配不兼容，需要重新审查适配";

export function transformEntry(source: string, vinextVersion: string, rscVersion: string): string {
  if (vinextVersion !== "0.0.50" || rscVersion !== "0.5.26" ||
      createHash("sha256").update(source).digest("hex") !== sha256 ||
      source.split(anchor).length !== 2) throw new Error(failure);
  return source.replace(anchor, "");
}

export function onDemandRsc(): Plugin {
  let root = process.cwd();
  let hits = 0;
  let target: string | undefined;
  const dependency = (path: string) => resolve(root, "node_modules", path);
  const verifyDependencies = () => {
    try {
      const vinextEntry = realpathSync(fileURLToPath(import.meta.resolve("vinext")));
      const vinextRoot = dirname(dirname(vinextEntry));
      if (realpathSync(dependency("vinext")) !== vinextRoot || root !== process.cwd()) throw new Error();
      const projectRequire = createRequire(resolve(root, "package.json"));
      const vinextRequire = createRequire(vinextEntry);
      let rscEntry: string;
      try { rscEntry = projectRequire.resolve("@vitejs/plugin-rsc"); }
      catch { rscEntry = vinextRequire.resolve("@vitejs/plugin-rsc"); }
      const rscRoot = dirname(dirname(realpathSync(rscEntry)));
      if (realpathSync(dependency("@vitejs/plugin-rsc")) !== rscRoot) throw new Error();
      let transforms: string;
      try { transforms = projectRequire.resolve("@vitejs/plugin-rsc/transforms"); }
      catch { transforms = vinextRequire.resolve("@vitejs/plugin-rsc/transforms"); }
      if (realpathSync(transforms) !== realpathSync(resolve(rscRoot, "dist/transforms/index.js"))) throw new Error();
      const version = (path: string) => JSON.parse(readFileSync(resolve(path, "package.json"), "utf8")).version as string;
      return [version(vinextRoot), version(rscRoot)] as const;
    } catch { throw new Error(`${failure}: 依赖解析不一致`); }
  };
  return {
    name: "on-demand-rsc-ssr",
    apply: "build",
    enforce: "pre",
    configResolved(config) {
      root = config.root;
      if (config.build.watch) throw new Error(`${failure}: 不支持 watch 构建`);
      for (const alias of config.resolve.alias) {
        const affected = ["vinext", "vinext/example", "@vitejs/plugin-rsc", "@vitejs/plugin-rsc/ssr", "@vitejs/plugin-rsc/transforms"];
        if (affected.some((id) => typeof alias.find === "string"
          ? id === alias.find || id.startsWith(`${alias.find}/`)
          : (alias.find.lastIndex = 0, alias.find.test(id))))
          throw new Error(`${failure}: 不支持依赖别名`);
      }
    },
    buildStart() { if (this.environment.name === "ssr") hits = 0; },
    buildApp: { order: "post", async handler(builder) {
      if (!builder.environments.ssr?.isBuilt) throw new Error(`${failure}: SSR 环境未构建`);
    } },
    transform(code, id) {
      if (this.environment.name !== "ssr") return;
      try { target ??= realpathSync(dependency("vinext/dist/server/app-ssr-entry.js")); }
      catch { throw new Error(`${failure}: SSR 入口不存在`); }
      let actual: string;
      try { actual = realpathSync(id.split("?", 1)[0]); }
      catch { return; }
      if (actual !== target) return;
      hits++;
      if (hits !== 1) throw new Error(`${failure}: SSR 入口重复命中`);
      const [vinext, rsc] = verifyDependencies();
      return { code: transformEntry(code, vinext, rsc), map: null };
    },
    buildEnd(error) {
      if (!error && this.environment.name === "ssr" && hits !== 1) throw new Error(`${failure}: SSR 入口未命中`);
    },
  };
}
