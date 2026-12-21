import { build } from "vite";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "dist", "workers");
mkdirSync(outDir, { recursive: true });

const common = {
  configFile: false,
  logLevel: "error",
  resolve: { alias: { "server-only": resolve(root, "tests/server-only.ts") } },
  build: {
    copyPublicDir: false,
    outDir,
    minify: false,
    rollupOptions: { output: { format: "es" } },
  },
};

await build({
  ...common,
  build: {
    ...common.build,
    ssr: resolve(root, "scripts/library-build-entry.ts"),
    emptyOutDir: true,
    rollupOptions: {
      ...common.build.rollupOptions,
      output: { format: "es", entryFileNames: "library-worker.mjs", chunkFileNames: "library-worker-[name].mjs" },
    },
  },
});

await build({
  ...common,
  build: {
    ...common.build,
    ssr: resolve(root, "scripts/home-build-entry.ts"),
    emptyOutDir: false,
    rollupOptions: {
      ...common.build.rollupOptions,
      output: { format: "es", entryFileNames: "home-worker.mjs", chunkFileNames: "home-worker-[name].mjs" },
    },
  },
});

for (const name of ["library-worker.mjs", "home-worker.mjs"]) {
  if (!existsSync(resolve(outDir, name))) throw new Error(`Worker build did not produce ${name}`);
}
console.log(`Prebuilt workers in ${outDir}`);
