const OCR_WASM_PATH = "/ocr/ort/ort-wasm-simd-threaded.jsep.wasm";

export const config = { matcher: ["/", OCR_WASM_PATH] };

async function wasmResponse(method: string): Promise<Response | undefined> {
  try {
    if (process.env.NODE_ENV !== "production") return;
    const [{ openAsBlob }, { join }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    const blob = await openAsBlob(
      join(process.cwd(), "dist", "client", "ocr", "ort", "ort-wasm-simd-threaded.jsep.wasm"),
      { type: "application/wasm" },
    );
    const headers = {
      "Content-Type": "application/wasm",
      "Content-Length": String(blob.size),
      "Cache-Control": "public, max-age=3600, must-revalidate",
    };
    return new Response(method === "HEAD" ? null : blob.stream(), { headers });
  } catch {
    // Let Vinext's normal static-file path handle missing files and runtimes
    // where the Node file API is unavailable.
    return;
  }
}

// Vinext's page probe can run the root redirect with empty searchParams.
// Forward the original query before that probe, including repeated keys.
export function proxy(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const url = new URL(request.url);
  if (url.pathname === OCR_WASM_PATH) return wasmResponse(request.method);
  if (url.pathname !== "/" || !url.search) return;
  if (process.env.NODE_ENV !== "production" && url.searchParams.has("prototype")) return;
  return new Response(null, { status: 307, headers: { Location: `/home${url.search}` } });
}
