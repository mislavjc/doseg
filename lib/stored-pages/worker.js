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

/** Which build is live: its id, "off" when stored pages are switched off or the
 *  server no longer knows about them, null when nobody could tell. */
async function liveBuild() {
  try {
    const response = await fetch("/api/build", { cache: "no-store" })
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

/** Follows the top of a stored page and removes itself, so React finds the
 *  markup it expects. */
const TELL_PAINTED =
  "<script>document.currentScript.remove();requestAnimationFrame(()=>setTimeout(()=>navigator.serviceWorker.controller?.postMessage('painted')))</script>"
/** For a tab in the background, which paints nothing. */
const PAINT_WAIT_MS = 200
/** How long a silent server gets before the rider is told. */
const PATIENCE_MS = 5000
/** A later answer still replaces the note, up to here. */
const GIVE_UP_MS = 30_000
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

self.addEventListener("message", (event) => {
  if (event.data === "painted") {
    waitingForPaint.get(event.source?.id)?.()
  }
})

const RELOAD = "<script>location.reload()</script>"

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Leaves the markup as the server wrote it, for React. */
const REMOVE_NOTE =
  "<script>document.currentScript.remove();document.querySelectorAll('[data-stored-note]').forEach((node)=>node.remove())</script>"

/** Takes the look of the note from the cut, which each page places itself. */
function unconfirmedNote(top) {
  const className = /class="([^"]*)"><\/template>$/u.exec(top)?.[1] ?? ""
  return `<p data-stored-note role="status" class="${className}">Nema veze, pa ne možemo provjeriti vozni red. <a class="text-zg-blue" href="">Pokušaj ponovno</a></p><script data-stored-note>addEventListener("online",()=>document.querySelector("[data-stored-note]")&&location.reload())</script>`
}

/** The rest of a page the server renders per request (/karta holds the current
 *  time): only its top is ever reused. An error has no build, so the page
 *  reloads and the rider gets the server's own words. */
async function freshRest(request) {
  try {
    const response = await fetch(request)
    return response.ok ? split(await response.text()) : { build: null }
  } catch {
    return null
  }
}

/**
 * What follows the top of a stored page.
 * @param {Request} request
 * @param {{ build: string, top: Response, bytes: Uint8Array, rest: Response }} stored
 * @param {Promise<string | null>} asked
 */
async function afterCut(request, stored, asked) {
  const perRequest = stored.top.headers.has("x-nextjs-postponed")
  const [live, rest] = await Promise.all([
    asked,
    perRequest
      ? freshRest(request)
      : { build: stored.build, rest: await stored.rest.arrayBuffer() },
  ])
  const text = new TextEncoder()
  if (live === null || rest === null) {
    return text.encode(unconfirmedNote(new TextDecoder().decode(stored.bytes)))
  }
  if (live === stored.build && rest.build === stored.build) {
    return perRequest ? text.encode(rest.rest) : new Uint8Array(rest.rest)
  }
  // Another build may carry another timetable: nothing stored survives it.
  await (live === "off" ? switchOff() : caches.delete(STORE))
  return text.encode(RELOAD)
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
  const asked = liveBuild()
  const following = afterCut(event.request, stored, asked)
  const silent = Promise.race([
    asked.then(() => false),
    sleep(PATIENCE_MS).then(() => true),
  ])
  const shown = painted(event.resultingClientId)
  event.waitUntil(
    Promise.all([Promise.race([following, sleep(GIVE_UP_MS)]), shown])
  )
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(bytes)
      controller.enqueue(new TextEncoder().encode(TELL_PAINTED))
      await shown
      if (await silent) {
        const text = new TextEncoder()
        const note = unconfirmedNote(new TextDecoder().decode(bytes))
        controller.enqueue(text.encode(note))
        const late = await Promise.race([
          following,
          sleep(GIVE_UP_MS).then(() => null),
        ])
        if (late !== null) {
          controller.enqueue(text.encode(REMOVE_NOTE))
          controller.enqueue(late)
        }
      } else {
        controller.enqueue(await following)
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
