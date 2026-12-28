/** Relays ZET's two open-data files, byte for byte, for servers ZET's host does
 * not answer. The path only picks one of these; nothing a caller sends reaches
 * ZET. ZET sometimes answers 429 however slowly we ask, probably because
 * Workers share outgoing addresses, so the last good copy covers a refusal. */
interface Feed {
  url: string
  /** Seconds a copy is served without asking ZET again. */
  fresh: number
  /** Seconds a copy may stand in while ZET refuses. */
  hold: number
  timeout: number
}

const FEEDS = new Map<string, Feed>([
  [
    "/gtfs-rt-protobuf",
    {
      url: "https://www.zet.hr/gtfs-rt-protobuf",
      fresh: 25,
      hold: 300,
      timeout: 10_000,
    },
  ],
  [
    "/gtfs-scheduled/latest",
    {
      url: "https://zet.hr/gtfs-scheduled/latest",
      fresh: 300,
      hold: 840,
      timeout: 120_000,
    },
  ],
])

const HEADERS_TIMEOUT = 10_000
/** How long ZET may take before a caller gets the held copy: the site itself
 * gives up on the relay after 5 s. */
const HELD_AFTER_MS = 3000
/** Seconds between requests to ZET from one Cloudflare location. */
const SPACING = 10
/** How long a caller without any copy waits for one already on its way. */
const WAIT_STEPS = 8
const WAIT_MS = 500

interface Context {
  waitUntil: (work: Promise<unknown>) => void
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

const age = (copy: Response) =>
  Math.floor(Date.now() / 1000) - Number(copy.headers.get("X-Fetched-At"))

function failure(status: number, reason: string): Response {
  return new Response(`${reason}\n`, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

async function fromZet(feed: Feed): Promise<Response> {
  const started = Date.now()
  const headers = new AbortController()
  const timer = setTimeout(() => headers.abort(), HEADERS_TIMEOUT)
  const log = (status: number, retryAfter: string | null = null) => {
    // oxlint-disable-next-line no-console -- Workers Logs is how the relay is measured
    console.log({ zet: feed.url, status, retryAfter, ms: Date.now() - started })
  }
  try {
    const zet = await fetch(feed.url, {
      signal: AbortSignal.any([
        headers.signal,
        AbortSignal.timeout(feed.timeout),
      ]),
    })
    log(zet.status, zet.headers.get("Retry-After"))
    if (zet.status !== 200) {
      await zet.body?.cancel()
      return failure(
        zet.status >= 400 ? zet.status : 502,
        `ZET answered ${zet.status}`
      )
    }
    const relayed = new Headers({
      "Cache-Control": `public, max-age=${feed.hold}, no-transform`,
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
    log(0)
    return failure(504, "ZET did not answer")
  } finally {
    clearTimeout(timer)
  }
}

async function copyOnItsWay(
  cache: Cache,
  key: string
): Promise<Response | undefined> {
  for (let step = 0; step < WAIT_STEPS; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- waiting is the point
    await sleep(WAIT_MS)
    // oxlint-disable-next-line no-await-in-loop -- one look per step
    const copy = await cache.match(key)
    if (copy) {
      return copy
    }
  }
  return undefined
}

async function answer(
  feed: Feed,
  key: string,
  ctx: Context
): Promise<Response> {
  const cache = await caches.open("zet")
  const held = await cache.match(key)
  if (held && age(held) < feed.fresh) {
    return held
  }
  const asked = `${key}/asked`
  if (await cache.match(asked)) {
    return (
      held ??
      (await copyOnItsWay(cache, key)) ??
      failure(503, "ZET was asked moments ago")
    )
  }
  await cache.put(
    asked,
    new Response(null, {
      headers: { "Cache-Control": `public, max-age=${SPACING}` },
    })
  )
  const asking = fromZet(feed)
  if (held) {
    const slow = await Promise.race([
      asking.then(() => false),
      sleep(HELD_AFTER_MS).then(() => true),
    ])
    if (slow) {
      const keep = async () => {
        const late = await asking
        if (late.ok) {
          await cache.put(key, late)
        }
      }
      ctx.waitUntil(keep().catch(() => {}))
      return held
    }
  }
  const latest = await asking
  if (!latest.ok) {
    return held ?? latest
  }
  ctx.waitUntil(cache.put(key, latest.clone()).catch(() => {}))
  return latest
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
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed\n", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      })
    }
    const found = await answer(feed, `${origin}${pathname}`, ctx)
    const headers = new Headers(found.headers)
    headers.set("Cache-Control", "no-store, no-transform")
    const head = request.method === "HEAD"
    if (head) {
      await found.body?.cancel()
    }
    return new Response(head ? null : found.body, {
      status: found.status,
      headers,
    })
  },
}

export default relay
