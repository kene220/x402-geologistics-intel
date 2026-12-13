export async function withEdgeCache<T>(
  cacheKeyUrl: string,
  ttlSeconds: number,
  producer: () => Promise<T>
): Promise<{ data: T; cacheHit: boolean }> {
  const cacheStorage = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }) : null;
  const edgeCache = cacheStorage?.default;

  if (!edgeCache || ttlSeconds <= 0) {
    const data = await producer();
    return { data, cacheHit: false };
  }

  const cacheRequest = new Request(cacheKeyUrl, { method: "GET" });
  try {
    const cached = await edgeCache.match(cacheRequest);
    if (cached) {
      const data = (await cached.json()) as T;
      return { data, cacheHit: true };
    }
  } catch {
    // Fallback cleanly to fresh upstream fetch
  }

  const data = await producer();
  try {
    const responseToCache = new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttlSeconds}`,
      },
    });
    await edgeCache.put(cacheRequest, responseToCache);
  } catch {
    // Non-fatal in local/test runtimes without Cache API
  }

  return { data, cacheHit: false };
}
