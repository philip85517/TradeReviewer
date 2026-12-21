export const config = { matcher: "/" };

// Vinext's page probe can run the root redirect with empty searchParams.
// Forward the original query before that probe, including repeated keys.
export function proxy(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const url = new URL(request.url);
  if (url.pathname !== "/" || !url.search) return;
  if (process.env.NODE_ENV !== "production" && url.searchParams.has("prototype")) return;
  return new Response(null, { status: 307, headers: { Location: `/home${url.search}` } });
}
