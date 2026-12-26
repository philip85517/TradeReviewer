import vinext from "vinext";
import { defineConfig, type Plugin } from "vite";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import hostingConfig from "./.openai/hosting.json";
import { sites } from "./build/sites-vite-plugin";
import { onDemandRsc } from "./build/on-demand-rsc-vite-plugin";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
};

// Keep React DOM in the static graph, but let the browser process input
// between renderer initialization and taking over the inert trading shell.
function splitLibraryStartup(): Plugin {
  return {
    name: "split-library-startup",
    applyToEnvironment: (environment) => environment.name === "client",
    transform(code, id) {
      if (id !== "\0virtual:vinext-app-browser-entry") return;
      const path = resolve(this.environment.config.root, "app/trades/prepare-renderer.ts");
      return { code: `import ${JSON.stringify(path)};\n${code}`, map: null };
    },
  };
}

function liveWorkspaceSsr(): Plugin {
  let hits = 0;
  return {
    name: "live-workspace-ssr",
    enforce: "pre",
    buildStart() {
      if (this.environment.name === "ssr") hits = 0;
    },
    resolveId(source, importer) {
      if (
        this.environment.name !== "ssr" ||
        source !== "../components/trade-review-workspace" ||
        importer !== resolve(this.environment.config.root, "app/trades/live-workspace.tsx")
      ) return;
      if (++hits !== 1) this.error("Duplicate live workspace SSR import");
      return resolve(this.environment.config.root, "app/components/workspace-connecting.tsx");
    },
    buildEnd(error) {
      if (!error && this.environment.name === "ssr" && hits !== 1) {
        this.error("Missing live workspace SSR import");
      }
    },
  };
}

export default defineConfig(async ({ command, mode }) => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const plugins = [vinext(), sites(), onDemandRsc()];
  if (command === "build") {
    if (mode === "production") plugins.push(liveWorkspaceSsr(), splitLibraryStartup());
    const { cloudflare } = await import("@cloudflare/vite-plugin");
    plugins.push(
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
      }),
    );
  }

  return {
    // Shared icons otherwise produce a request per glyph on the desktop entry.
    // Leave route-only icons with their consumers and keep Vinext's framework group.
    environments: command === "build" && mode === "production" ? {
      client: {
        build: {
          rolldownOptions: {
            output: {
              codeSplitting: {
                groups: [{
                  name: "shared-icons",
                  test: /[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
                  minShareCount: 2,
                  minSize: 0,
                }],
              },
            },
          },
        },
      },
    } : undefined,
    server: {
      // Runtime port is authoritative; fail if it is already occupied instead
      // of silently moving the preview to another port.
      strictPort: true,
      // Worktrees may share dependencies through a symlink. PDF workers are
      // served directly from that dependency directory during development.
      fs: { allow: [process.cwd(), realpathSync("node_modules")] },
      ...(isCodexSeatbeltSandbox
        ? { watch: { useFsEvents: false, usePolling: true } }
        : {}),
    },
    plugins,
  };
});
