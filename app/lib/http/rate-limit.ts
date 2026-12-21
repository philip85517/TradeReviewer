/** One window per endpoint. Forwarding headers never identify a caller. */
export function createSlidingWindowRateLimiter({
  maxRequests = 30,
  windowMs = 60_000,
  allowLocalBatch = false,
} = {}) {
  let requests: number[] = [];
  return {
    isLimited(request: Request) {
      if (allowLocalBatch && !request.headers.has("x-forwarded-for") && !request.headers.has("cf-connecting-ip")) {
        const { hostname } = new URL(request.url);
        if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") return false;
      }
      const now = Date.now();
      requests = requests.filter(timestamp => timestamp <= now && now - timestamp < windowMs);
      if (requests.length >= maxRequests) return true;
      requests.push(now);
      return false;
    },
  };
}
