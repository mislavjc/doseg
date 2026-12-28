/** Relays ZET's two open-data files, byte for byte, for servers ZET's host does
 * not answer. The path only picks one of these; nothing a caller sends reaches
 * ZET. Successful answers are cached per Cloudflare location. */
const FEEDS = new Map([
  [
    "/gtfs-rt-protobuf",
    { url: "https://www.zet.hr/gtfs-rt-protobuf", ttl: 25, timeout: 10_000 },
  ],
  [
    "/gtfs-scheduled/latest",
    { url: "https://zet.hr/gtfs-scheduled/latest", ttl: 300, timeout: 120_000 },
  ],
])

const HEADERS_TIMEOUT = 10_000
/** Failures are cached too, so callers cannot hammer ZET while it is down. */
const ERROR_TTL = 15

interface Context {
  waitUntil: (work: Promise<unknown>) => void
}

function failure(status: number, reason: string): Response {
  return new Response(`${reason}\n`, {
    status,
    headers: { "Cache-Control": `public, max-age=${ERROR_TTL}` },
  })
}

async function fromZet(feed: {
  url: string
  ttl: number
  timeout: number
}): Promise<Response> {
  const headers = new AbortController()
  const timer = setTimeout(() => headers.abort(), HEADERS_TIMEOUT)
  try {
    const zet = await fetch(feed.url, {
      signal: AbortSignal.any([
        headers.signal,
        AbortSignal.timeout(feed.timeout),
      ]),
    })
    if (zet.status !== 200) {
      await zet.body?.cancel()
      return failure(
        zet.status >= 400 ? zet.status : 502,
        `ZET answered ${zet.status}`
      )
    }
    const relayed = new Headers({
      "Cache-Control": `public, max-age=${feed.ttl}, no-transform`,
      "Content-Type": "application/octet-stream",
      "X-Fetched-At": String(Math.floor(Date.now() / 1000)),
    })
    for (const name of ["Content-Length", "Last-Modified"]) {
      const value = zet.headers.get(name)
      if (value) {
        relayed.set(name, value)
      }
    }
    return new Response(zet.body, { headers: relayed })
  } catch {
    return failure(504, "ZET did not answer")
  } finally {
    clearTimeout(timer)
  }
}

const relay = {
  async fetch(
    request: Request,
    _env: unknown,
    ctx: Context
  ): Promise<Response> {
    const { origin, pathname } = new URL(request.url)
    const feed = FEEDS.get(pathname)
    if (!feed) {
      return new Response("Not found\n", { status: 404 })
    }
    const head = request.method === "HEAD"
    if (request.method !== "GET" && !head) {
      return new Response("Method not allowed\n", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      })
    }

    const cache = await caches.open("zet")
    const key = `${origin}${pathname}`
    const cached = await cache.match(key)
    if (cached) {
      return head ? new Response(null, cached) : cached
    }
    const fresh = await fromZet(feed)
    const stored = head ? fresh : fresh.clone()
    ctx.waitUntil(cache.put(key, stored).catch(() => {}))
    return head ? new Response(null, fresh) : fresh
  },
}

export default relay
