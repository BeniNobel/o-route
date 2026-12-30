interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

type Language = "en" | "fr";
type FeedResult = { checkedAt: string; feed: string } | null;

const FEED_BASE = "https://traffic.ottawa.ca/map/service/events";
const FEED_TIMEOUT_MS = 12_000;
const CACHE_SECONDS = 45;

function feedUrl(language: Language): string {
  const url = new URL(FEED_BASE);
  url.searchParams.set("accept-language", language);
  url.searchParams.set("version", "v2");
  url.searchParams.set("format", "geojson");
  return url.toString();
}

function cacheKey(request: Request, language: Language): Request {
  return new Request(new URL(`/api/feed-cache/${language}`, request.url));
}

function edgeCache(): Cache | null {
  return (caches as CacheStorage & { default?: Cache }).default ?? null;
}

async function getFeed(request: Request, language: Language): Promise<FeedResult> {
  const cache = edgeCache();
  const key = cacheKey(request, language);

  if (cache) {
    try {
      const cached = await cache.match(key);
      const checkedAt = cached?.headers.get("X-Checked-At");

      if (cached && checkedAt) {
        return { checkedAt, feed: await cached.text() };
      }
    } catch {
      // A cache failure must not prevent a fresh Ottawa check.
    }
  }

  try {
    const upstream = await fetch(feedUrl(language), {
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });

    if (!upstream.ok) return null;

    const feed = await upstream.text();
    const checkedAt = new Date().toISOString();

    if (cache) {
      try {
        await cache.put(
          key,
          new Response(feed, {
            headers: {
              "Content-Type": "application/geo+json; charset=utf-8",
              "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
              "X-Checked-At": checkedAt,
            },
          }),
        );
      } catch {
        // The successful feed is still usable if the cache write fails.
      }
    }

    return { checkedAt, feed };
  } catch {
    return null;
  }
}

async function getEvents(request: Request): Promise<Response> {
  // Feed bodies stay as strings so the browser can validate EN and FR separately.
  const [en, fr] = await Promise.all([
    getFeed(request, "en"),
    getFeed(request, "fr"),
  ]);

  if (!en && !fr) {
    return new Response(null, {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return new Response(JSON.stringify({ en, fr }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    if (pathname === "/api/events") {
      if (request.method !== "GET") {
        return Promise.resolve(
          new Response(null, {
            status: 405,
            headers: { Allow: "GET" },
          }),
        );
      }

      return getEvents(request);
    }

    if (pathname.startsWith("/api/")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }

    return env.ASSETS.fetch(request);
  },
};
