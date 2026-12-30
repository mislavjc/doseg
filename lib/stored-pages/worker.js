/**
 * Service worker: opens a page the rider has seen before without waiting for
 * the network, and never shows a timetable fact the server has not vouched for
 * during that same visit. Rules and reasons: docs/stored-pages.md.
 *
 * Served by app/sw.js/route.ts. Plain JavaScript, because the browser runs this
 * file as it is.
 */

const STORE = "doseg-stranice-1"
const MAX_PAGES = 20
/** Pages that render a <TimetableCut />. Everything else skips this worker. */
const PAGES = ["/", "/karta", "/linije", "/linije/:broj", "/stanice/:slug"]
const PATTERNS = PAGES.map(
  (path) => new RegExp(`^${path.replace(/:\w+/u, "[^/]+")}$`, "u")
)

/**
 * The page's own path, or null when this address must come from the network.
 * @param {string} url
 */
function pageOf(url) {
  const { origin, pathname, searchParams } = new URL(url)
  // Other parameters can change what the server answers (/?lat= redirects).
  const known = [...searchParams.keys()].every(
    (key) => key === "stanica" && pathname.startsWith("/linije/")
  )
  return origin === self.location.origin &&
    known &&
    PATTERNS.some((pattern) => pattern.test(pathname))
    ? pathname
    : null
}

const topKey = (page) => `${page}?dio=vrh`
const restKey = (page) => `${page}?dio=ostatak`
/** @param {Response | undefined} response */
const buildOf = (response) => response?.headers.get("x-build") ?? null

/**
 * Splits a page after its cut. Null when it has no cut or no build id, and
 * then it is never stored.
 * @param {string} html
 */
function split(html) {
  const cut = /<template data-timetable-cut[^>]*><\/template>/u.exec(html)
  const build = /\\"b\\":\\"([\w-]+)\\"/u.exec(html)?.[1]
  if (!cut || !build) {
    return null
  }
  const end = cut.index + cut[0].length
  return { build, top: html.slice(0, end), rest: html.slice(end) }
}

/**
 * @param {string} page
 * @param {Response} response
 */
async function store(page, response) {
  const type = response.headers.get("content-type") ?? ""
  if (
    response.status !== 200 ||
    response.redirected ||
    !type.startsWith("text/html")
  ) {
    return
  }
  const parts = split(await response.text())
  const cache = await caches.open(STORE)
  await forget(cache, page)
  if (!parts) {
    return
  }
  const headers = new Headers(response.headers)
  headers.delete("content-encoding")
  headers.delete("content-length")
  headers.set("x-build", parts.build)
  await cache.put(topKey(page), new Response(parts.top, { headers }))
  await cache.put(restKey(page), new Response(parts.rest, { headers }))
  // Oldest first; two entries per page.
  const keys = await cache.keys()
  const extra = keys.slice(0, Math.max(0, keys.length - 2 * MAX_PAGES))
  await Promise.all(extra.map((key) => cache.delete(key)))
}

function forget(cache, page) {
  return Promise.all([cache.delete(topKey(page)), cache.delete(restKey(page))])
}

/** How long a silent server gets before the rider is told. */
const PATIENCE_MS = 5000
/** The same for a whole page, which takes longer on a poor signal. */
const PAGE_PATIENCE_MS = 10_000

/** Which build is live: its id, "off" when stored pages are switched off or the
 *  server no longer knows about them, null when nobody could tell. */
async function liveBuild() {
  try {
    const response = await fetch("/api/build", {
      cache: "no-store",
      signal: AbortSignal.timeout(PATIENCE_MS),
    })
    if (response.status === 404) {
      return "off"
    }
    if (!response.ok) {
      return null
    }
    const { build, storedPages } = await response.json()
    if (storedPages === false) {
      return "off"
    }
    return typeof build === "string" ? build : null
  } catch {
    return null
  }
}

async function switchOff() {
  await caches.delete(STORE)
  await self.registration.unregister()
}

/**
 * WebKit paints nothing of a page that is still arriving until it holds more
 * than 200 characters besides spaces, hidden ones included
 * (visualCharacterThreshold in its LocalFrameView.h). The top of a line page
 * has fewer, so an iPhone would wait for the rest.
 */
const PADDING = `<p data-stored-padding aria-hidden="true" class="sr-only">${"0".repeat(201)}</p>`
/** React finds the markup it expects. */
const REMOVE_PADDING =
  "<script>document.currentScript.remove();document.querySelector('[data-stored-padding]').remove()</script>"
/** Follows the top of a stored page and removes itself. */
const TELL_PAINTED =
  "<script>document.currentScript.remove();requestAnimationFrame(()=>setTimeout(()=>navigator.serviceWorker.controller?.postMessage('painted')))</script>"
/** For a tab in the background, which paints nothing. */
const PAINT_WAIT_MS = 200
const waitingForPaint = new Map()

/**
 * Resolves once the top is on the screen. A server that answers fast would
 * otherwise put the whole page into the first frame and delay it.
 * @param {string} clientId
 */
async function painted(clientId) {
  await new Promise((resolve) => {
    waitingForPaint.set(clientId, resolve)
    setTimeout(resolve, PAINT_WAIT_MS)
  })
  waitingForPaint.delete(clientId)
}

/** What a note was told just before it reloads its page. Asking a slow server
 *  again would only end in the next note. */
let heard = { build: null, at: 0 }
const HEARD_MS = 5000

self.addEventListener("message", (event) => {
  if (event.data === "painted") {
    waitingForPaint.get(event.source?.id)?.()
  } else if (typeof event.data?.build === "string") {
    heard = { build: event.data.build, at: Date.now() }
  }
})

const RELOAD = "<script>location.reload()</script>"

/** Counts the reloads of a page by its note that ended in the note again. */
const RELOADS = '"doseg-note " + location.pathname'

/**
 * In the note: asks every few seconds while the rider looks at it, and loads
 * the page again once the server answers. When that ended here again, the
 * server answers but the page does not come: then it asks after 10, 30 and 60
 * seconds, and up to half as long again, so that phones do not come all at
 * once. First it gives up on what is still loading: WebKit paints nothing while
 * the page's fonts are on their way.
 */
const ASK_AGAIN = `<script>{
  const { count, at } = JSON.parse(sessionStorage.getItem(${RELOADS}) ?? "{}")
  const failed = Date.now() - at < 300000 ? count : 0
  const pause = failed ? [10000, 30000, 60000][Math.min(failed, 3) - 1] * (1 + Math.random() / 2) : 3000
  const ask = () => {
    if (document.hidden) return setTimeout(ask, 3000)
    fetch("/api/build", { cache: "no-store", signal: AbortSignal.timeout(30000) })
      .then((response) => response.status === 404 ? {} : response.ok ? response.json() : Promise.reject())
      .then(({ build, storedPages }) => {
        sessionStorage.setItem(${RELOADS}, JSON.stringify({ count: failed + 1, at: Date.now() }))
        if (storedPages) navigator.serviceWorker.controller?.postMessage({ build })
        location.reload()
      })
      .catch(() => setTimeout(ask, pause))
  }
  setTimeout(ask, pause)
  setTimeout(() => stop(), 500)
  addEventListener("online", () => location.reload())
}</script>`
/** Before the rest of a page that came through. The server has just vouched for
 *  it, so its times need not wait even in a tab the browser brought back
 *  (restored.ts). The time is for a browser that kept a copy of this answer. */
const cameThrough = () =>
  `<script>document.currentScript.remove();sessionStorage.removeItem(${RELOADS});if(Date.now()-${Date.now()}<60000)document.documentElement.removeAttribute("data-timetable-held")</script>`

/** Takes the look of the note from the cut, which each page places itself. */
function unconfirmedNote(top) {
  const className = /class="([^"]*)"><\/template>$/u.exec(top)?.[1] ?? ""
  return `<p role="status" data-timetable-note class="${className}">Nema veze, pa ne možemo provjeriti vozni red. <a class="text-zg-blue" href="">Pokušaj ponovno</a></p>${ASK_AGAIN}`
}

/** The rest of a page the server renders per request (/karta holds the current
 *  time): only its top is ever reused. An error has no build, so the page
 *  reloads and the rider gets the server's own words. */
async function freshRest(request) {
  try {
    const response = await fetch(request, {
      signal: AbortSignal.timeout(PAGE_PATIENCE_MS),
    })
    return response.ok ? split(await response.text()) : { build: null }
  } catch {
    return null
  }
}

/**
 * What follows the top of a stored page. Always the end of the document: WebKit
 * may not paint one that stays open.
 * @param {Request} request
 * @param {{ build: string, top: Response, bytes: Uint8Array, rest: Response }} stored
 */
async function afterCut(request, stored) {
  const perRequest = stored.top.headers.has("x-nextjs-postponed")
  const fresh = perRequest ? freshRest(request) : null
  const justHeard = Date.now() - heard.at < HEARD_MS ? heard.build : null
  heard = { build: null, at: 0 }
  const live = justHeard ?? (await liveBuild())
  const rest =
    live === null || perRequest
      ? live && (await fresh)
      : { build: stored.build, rest: await stored.rest.arrayBuffer() }
  if (live === null || rest === null) {
    return [unconfirmedNote(new TextDecoder().decode(stored.bytes))]
  }
  if (live === stored.build && rest.build === stored.build) {
    return [
      REMOVE_PADDING,
      cameThrough(),
      perRequest ? rest.rest : new Uint8Array(rest.rest),
    ]
  }
  // Another build may carry another timetable: nothing stored survives it.
  await (live === "off" ? switchOff() : caches.delete(STORE))
  return [RELOAD]
}

/**
 * Both parts of a stored page, or null unless they are of one build.
 * @param {string} page
 */
async function read(page) {
  try {
    const cache = await caches.open(STORE)
    const [top, rest] = await Promise.all([
      cache.match(topKey(page)),
      cache.match(restKey(page)),
    ])
    const build = buildOf(top)
    return build !== null && build === buildOf(rest)
      ? { build, top, bytes: new Uint8Array(await top.arrayBuffer()), rest }
      : null
  } catch {
    // Storage can fail on a full or restricted phone. The network still works.
    return null
  }
}

async function open(event, page) {
  const stored = await read(page)
  if (stored === null) {
    const response = await fetch(event.request)
    event.waitUntil(store(page, response.clone()).catch(() => {}))
    return response
  }
  const { top, bytes } = stored
  const following = afterCut(event.request, stored)
  const shown = painted(event.resultingClientId)
  event.waitUntil(Promise.all([following, shown]))
  const text = new TextEncoder()
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(bytes)
      controller.enqueue(text.encode(PADDING + TELL_PAINTED))
      await shown
      for (const part of await following) {
        controller.enqueue(typeof part === "string" ? text.encode(part) : part)
      }
      controller.close()
    },
  })
  return new Response(body, { headers: top.headers })
}

self.addEventListener("install", (event) => {
  self.skipWaiting()
  // Everything but these pages goes to the network without waking the worker.
  // Browsers without static routes, or with other limits on them, run the fetch
  // handler below instead.
  if ("addRoutes" in event) {
    event.waitUntil(
      event
        .addRoutes({
          condition: {
            not: {
              or: PAGES.map((pathname) => ({
                requestMode: "navigate",
                urlPattern: { pathname },
              })),
            },
          },
          source: "network",
        })
        .catch(() => {})
    )
  }
})

/** The page that brought the worker in was loaded without it: fetch it once
 *  more, so that the second visit is already fast. */
async function storeOpenPages() {
  if (navigator.connection?.saveData === true) {
    return
  }
  const cache = await caches.open(STORE)
  const windows = await self.clients.matchAll({ type: "window" })
  const pages = new Set(windows.map(({ url }) => pageOf(url)))
  pages.delete(null)
  await Promise.all(
    [...pages].map(async (page) => {
      if (!(await cache.match(topKey(page)))) {
        await store(page, await fetch(page))
      }
    })
  )
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      const old = names.filter((name) => name !== STORE)
      await Promise.all(old.map((name) => caches.delete(name)))
      await self.clients.claim()
      await storeOpenPages().catch(() => {})
    })()
  )
})

self.addEventListener("fetch", (event) => {
  const { method, mode, url } = event.request
  const page = method === "GET" && mode === "navigate" ? pageOf(url) : null
  if (page !== null) {
    event.respondWith(open(event, page))
  }
})
