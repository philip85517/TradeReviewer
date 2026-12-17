import { isAbsolute, resolve, dirname } from "node:path";
import { realpathSync, statSync, mkdirSync, mkdtempSync, rmSync, } from "node:fs";
import { pathToFileURL } from "node:url";
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
    console.log("Usage: TRADEREVIEW_DB_PATH=/absolute/existing.sqlite node scripts/library-worker.mjs [--once]");
}
else {
    if (args.length > 1 || (args.length === 1 && args[0] !== "--once"))
        throw new Error("Unknown worker argument");
    const path = process.env.TRADEREVIEW_DB_PATH;
    if (!path || !isAbsolute(path))
        throw new Error("An explicit absolute database path is required");
    const actual = realpathSync(path);
    if (!statSync(actual).isFile())
        throw new Error("Database path must be a regular file");
    const runtimeRoot = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT ? realpathSync(process.env.TRADEREVIEW_TEST_RESOURCE_ROOT) : resolve(".data");
    mkdirSync(runtimeRoot, { recursive: true });
    const runtime = mkdtempSync(resolve(runtimeRoot, "library-worker-runtime-"));
    let stopped = false, wake;
    const stop = () => {
        stopped = true;
        wake?.();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    try {
        const { build } = await import("vite");
        const bundle = resolve(runtime, "library-build-entry.mjs");
        await build({
            configFile: false,
            logLevel: "error",
            resolve: { alias: { "server-only": resolve("tests/server-only.ts") } },
            build: {
                copyPublicDir: false,
                ssr: "scripts/library-build-entry.ts",
                outDir: dirname(bundle),
                emptyOutDir: true,
                minify: false,
                rollupOptions: {
                    output: { entryFileNames: "library-build-entry.mjs" },
                },
            },
        });
        if (stopped)
            process.exitCode = 0;
        else {
            const { openLibraryProjectionWorker } = await import(pathToFileURL(bundle).href);
            const role = process.env.TRADEREVIEW_DB_ROLE;
            const maintainLiveIndex = args.length === 0 && process.env.TRADEREVIEW_LIBRARY_WORKER === "1" &&
                !!role && process.env.TRADEREVIEW_MANAGED_DATABASE === JSON.stringify({ path, role });
            const worker = openLibraryProjectionWorker(actual, { maintainLiveIndex });
            try {
                let delay = 250, previousResult;
                do {
                    const result = worker.runOnce();
                    if (args[0] === "--once" ||
                        result.result !== "idle" ||
                        previousResult !== "idle")
                        console.log(JSON.stringify(result));
                    previousResult = result.result;
                    if (args[0] === "--once") {
                        if ((result.result === "failed" || result.result === "infrastructure-error"))
                            process.exitCode = 1;
                        break;
                    }
                    const retry = (result.result === "failed" || result.result === "infrastructure-error") || result.result === "stale";
                    const evidencePending = result.evidencePendingCount > 0;
                    const businessPending = result.queue === "business" ? result.pendingCount > 0 : result.businessPendingCount > 0;
                    const businessRetryAfterMs = result.businessRetryAfterMs ?? 0;
                    const pending = evidencePending || (businessPending && businessRetryAfterMs === 0);
                    const wait = retry ? delay : businessPending && businessRetryAfterMs > 0 ? Math.min(250, businessRetryAfterMs) : 250;
                    delay = retry ? Math.min(delay * 2, 5000) : 250;
                    if (!stopped)
                        await new Promise((resolveWait) => {
                            const immediate = !retry && pending;
                            const handle = immediate ? setImmediate(done) : setTimeout(done, wait);
                            function done() {
                                if (immediate) clearImmediate(handle);
                                else clearTimeout(handle);
                                wake = undefined;
                                resolveWait();
                            }
                            wake = done;
                        });
                } while (!stopped);
            }
            finally {
                worker.close();
            }
        }
    }
    finally {
        process.off("SIGTERM", stop);
        process.off("SIGINT", stop);
        rmSync(runtime, { recursive: true, force: true });
    }
}
