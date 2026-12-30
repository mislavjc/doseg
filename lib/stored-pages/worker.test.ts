import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"

import { describe, expect, it } from "vitest"

import { parseJson } from "@/lib/json"

// The staleness rules of docs/stored-pages.md, on the worker file riders get.
const SOURCE = readFileSync(join(import.meta.dirname, "worker.js"), "utf8")
const ORIGIN = "https://doseg.hr"

const CUT = '<template data-timetable-cut="" class="mt-7"></template>'
const page = (build: string, times: string) =>
  `<html><body><h1>Linija 109</h1>${CUT}<p>${times}</p><script>self.__next_f.push([1,"{\\"b\\":\\"${build}\\"}"])</script></body></html>`
const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  })

interface FakeFetchEvent {
  request: { method: string; mode: string; url: string }
  resultingClientId: string
  respondWith: (response: Promise<Response>) => void
  waitUntil: (work: Promise<void>) => void
}
type Listener = (event: FakeFetchEvent | { data: { build: string } }) => void
type Server = (path: string) => Response | Promise<Response>

class FakeCache {
  entries = new Map<string, Response>()
  match = (key: string) => Promise.resolve(this.entries.get(key)?.clone())
  put = (key: string, value: Response) => {
    this.entries.set(key, value)
    return Promise.resolve()
  }
  delete = (key: string) => Promise.resolve(this.entries.delete(key))
  keys = () => Promise.resolve([...this.entries.keys()])
}

const aborted = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new Error("aborted")))
  })

const addressesIn = (stores: Map<string, FakeCache>) =>
  [...stores.values()].flatMap((store) =>
    Array.from(store.entries.keys(), String)
  )

/** The worker's seconds are tenths here. */
const TENTHS = {
  AbortSignal: { timeout: (ms: number) => AbortSignal.timeout(ms / 10) },
  setTimeout: (run: () => void, ms: number) => setTimeout(run, ms / 10),
}

/** Runs the worker file against a server the test controls. */
function install(server: Server) {
  const listeners = new Map<string, Listener>()
  const stores = new Map<string, FakeCache>()
  const asked: Array<string> = []
  const state = { server, registered: true, storage: true }
  const caches = {
    open: (name: string) => {
      if (!state.storage) {
        return Promise.reject(new Error("QuotaExceededError"))
      }
      const store = stores.get(name) ?? new FakeCache()
      stores.set(name, store)
      return Promise.resolve(store)
    },
    delete: (name: string) => Promise.resolve(stores.delete(name)),
    keys: () => Promise.resolve([...stores.keys()]),
  }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, listener),
    registration: {
      unregister: () => {
        state.registered = false
        return Promise.resolve(true)
      },
    },
  }
  const fetchFake = (
    request: string | { url: string },
    { signal }: { signal?: AbortSignal } = {}
  ) => {
    const { pathname, search } = new URL(
      typeof request === "string" ? request : request.url,
      ORIGIN
    )
    asked.push(pathname + search)
    return Promise.race([
      Promise.resolve(pathname).then(state.server),
      aborted(signal),
    ])
  }
  runInNewContext(SOURCE, {
    self,
    caches,
    fetch: fetchFake,
    navigator: {},
    Headers,
    ReadableStream,
    Response,
    TextDecoder,
    TextEncoder,
    URL,
    ...TENTHS,
  })

  /** Opens an address. Null when the worker leaves it to the browser. */
  async function visit(path: string) {
    let answer: Promise<Response> | undefined
    const work: Array<Promise<void>> = []
    listeners.get("fetch")?.({
      request: { method: "GET", mode: "navigate", url: ORIGIN + path },
      resultingClientId: "tab",
      respondWith: (response) => {
        answer = response
      },
      waitUntil: (promise) => {
        work.push(promise)
      },
    })
    if (!answer) {
      return null
    }
    const response = await answer
    return { response, settle: () => Promise.all(work) }
  }

  /** Opens an address and reads it to the end. */
  async function read(path: string) {
    const opened = await visit(path)
    if (!opened) {
      return null
    }
    const body = await opened.response.text()
    await opened.settle()
    return body
  }

  /** A note passes on what it was told. */
  const tell = (build: string) =>
    listeners.get("message")?.({ data: { build } })

  const stored = () => addressesIn(stores)
  return { state, asked, stored, visit, read, tell }
}

/** A server on one build of the site. */
const on =
  (build: string, times: string): Server =>
  (path) =>
    path === "/api/build"
      ? Response.json({ build, storedPages: true })
      : html(page(build, times))
const offline: Server = () => Promise.reject(new TypeError("Failed to fetch"))

/** What the worker adds and the page removes again. */
const HELPERS =
  /<p data-stored-padding.*?<\/p>|<script>document\.currentScript\.remove\(\).*?<\/script>/gu

describe("a page seen before", () => {
  it("is the server's page, byte for byte, while its build is live", async () => {
    const worker = install(on("build-one", "08:10"))
    expect(await worker.read("/linije/109")).toBe(page("build-one", "08:10"))
    worker.asked.length = 0
    const again = await worker.read("/linije/109?stanica=selska")
    expect(again?.replaceAll(HELPERS, "")).toBe(page("build-one", "08:10"))
    expect(worker.asked).toEqual(["/api/build"])
  })

  it("shows its top at once and no time before the server has answered", async () => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    const answer = Promise.withResolvers<Response>()
    worker.state.server = () => answer.promise

    const opened = await worker.visit("/linije/109")
    let seen = ""
    const reading = opened?.response.body
      ?.pipeThrough(new TextDecoderStream())
      .pipeTo(
        new WritableStream({
          write: (text) => {
            seen += text
          },
        })
      )
    // Longer than the worker waits for the first paint.
    await new Promise((resolve) => {
      setTimeout(resolve, 400)
    })
    expect(seen).toContain("Linija 109")
    expect(seen).not.toContain("08:10")
    // Enough for WebKit to paint it: more than 200 characters.
    const text = seen.replaceAll(/<script>.*?<\/script>|<[^>]*>|\s/gu, "")
    expect(text.length).toBeGreaterThan(200)

    answer.resolve(Response.json({ build: "build-one", storedPages: true }))
    await reading
    expect(seen).toContain("08:10")
  })
})

describe("a new timetable or any other deploy", () => {
  it("reloads without showing a stored time, and forgets every page", async () => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    await worker.read("/linije/6")
    worker.state.server = on("build-two", "08:25")

    const old = await worker.read("/linije/109")
    expect(old).toContain("location.reload()")
    expect(old).not.toContain("08:10")
    expect(worker.stored()).toEqual([])
    // What the reload gets, and the visit after it.
    expect(await worker.read("/linije/109")).toBe(page("build-two", "08:25"))
    expect(await worker.read("/linije/109")).toContain("08:25")
  })
})

describe("no word from the server", () => {
  it.each<[string, Server]>([
    ["offline", offline],
    ["during a deploy", () => new Response("", { status: 521 })],
    ["behind a hotel login", () => html("<h1>Prijava na wifi</h1>")],
  ])("%s: says so instead of showing a stored time", async (_, server) => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    worker.state.server = server
    const body = await worker.read("/linije/109")
    expect(body).toContain("Linija 109")
    expect(body).toContain('class="mt-7">Nema veze')
    expect(body).not.toContain("08:10")
    // The build may still be the live one: the page is kept for later.
    worker.state.server = on("build-one", "08:10")
    expect(await worker.read("/linije/109")).toContain("08:10")
  })
})

const silent: Server = () => new Promise(() => {})

describe("a server that takes the question and never answers", () => {
  it("ends the page with a note that asks again", async () => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    worker.state.server = silent
    // read() returns once the document is closed: WebKit may not paint before.
    const body = await worker.read("/linije/109")
    expect(body).toContain("Nema veze")
    expect(body).toContain('fetch("/api/build"')
    expect(body).not.toContain("08:10")
  })

  it("/karta does not wait for its page either", async () => {
    const worker = install(karta("build-one", "08:10"))
    await worker.read("/karta")
    worker.state.server = silent
    expect(await worker.read("/karta")).toContain("Nema veze")
  })

  it.each([
    ["build-one", "08:10"],
    ["build-two", "location.reload()"],
  ])(
    "a late answer, %s, counts when the note reloads",
    async (build, shown) => {
      const worker = install(on("build-one", "08:10"))
      await worker.read("/linije/109")
      worker.state.server = silent
      worker.tell(build)
      expect(await worker.read("/linije/109")).toContain(shown)
    }
  )
})

/** Runs the script of a note that has reloaded its page `count` times, with a
 *  server that answers, and returns when it asked and what it then counted. */
async function runNote(body: string | null, count: number, minutesAgo = 0) {
  const script = /<script>(\{[^]*?\})<\/script>/u.exec(body ?? "")?.[1] ?? ""
  const session = new Map<string, string>()
  const key = "doseg-note /karta"
  if (count > 0) {
    const at = Date.now() - minutesAgo * 60_000
    session.set(key, JSON.stringify({ count, at }))
  }
  const timers: Array<{ run: () => void; ms: number }> = []
  const reloaded = Promise.withResolvers<void>()
  runInNewContext(script, {
    addEventListener: () => {},
    AbortSignal,
    document: { hidden: false },
    fetch: () =>
      Promise.resolve(Response.json({ build: "build-one", storedPages: true })),
    location: { pathname: "/karta", reload: reloaded.resolve },
    navigator: { serviceWorker: {} },
    sessionStorage: {
      getItem: (name: string) => session.get(name) ?? null,
      setItem: (name: string, value: string) => session.set(name, value),
    },
    setTimeout: (run: () => void, ms: number) => timers.push({ run, ms }),
  })
  const [first] = timers
  first.run()
  await reloaded.promise
  const { count: next } = parseJson<{ count: number }>(session.get(key) ?? "{}")
  return { seconds: first.ms / 1000, next }
}

describe("a page that fails while the server answers", () => {
  it.each([
    [0, 0, 3, 3, 1],
    [1, 0, 10, 15, 2],
    [2, 0, 30, 45, 3],
    [3, 0, 60, 90, 4],
    [9, 0, 60, 90, 10],
    // An old count is of another outage.
    [3, 6, 3, 3, 1],
  ])(
    "after %i reloads, %i minutes ago, its note asks in %i to %i seconds",
    async (count, minutesAgo, least, most, counted) => {
      const worker = install(karta("build-one", "08:10"))
      await worker.read("/karta")
      worker.state.server = offline
      const body = await worker.read("/karta")
      const { seconds, next } = await runNote(body, count, minutesAgo)
      expect(seconds).toBeGreaterThanOrEqual(least)
      expect(seconds).toBeLessThanOrEqual(most)
      expect(next).toBe(counted)
    }
  )

  it("/karta that hangs ends in the note too", async () => {
    const worker = install(karta("build-one", "08:10"))
    await worker.read("/karta")
    worker.state.server = kartaHangs
    expect(await worker.read("/karta")).toContain("Nema veze")
  })

  it("starts to count anew once the page came through", async () => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    expect(await worker.read("/linije/109")).toContain(
      "sessionStorage.removeItem"
    )
  })
})

it("what a note was told counts for one visit", async () => {
  const worker = install(on("build-one", "08:10"))
  await worker.read("/linije/109")
  worker.tell("build-one")
  await worker.read("/linije/109")
  worker.asked.length = 0
  await worker.read("/linije/109")
  expect(worker.asked).toEqual(["/api/build"])
})

describe("switching stored pages off", () => {
  it.each<[string, Server]>([
    [
      "by the switch",
      () => Response.json({ build: "build-one", storedPages: false }),
    ],
    [
      "by reverting to a build without them",
      () => new Response("", { status: 404 }),
    ],
  ])("%s removes the worker and its pages", async (_, server) => {
    const worker = install(on("build-one", "08:10"))
    await worker.read("/linije/109")
    worker.state.server = server
    const body = await worker.read("/linije/109")
    expect(body).toContain("location.reload()")
    expect(body).not.toContain("08:10")
    expect(worker.state.registered).toBe(false)
    expect(worker.stored()).toEqual([])
  })
})

const karta =
  (build: string, clock: string): Server =>
  (path) =>
    path === "/api/build"
      ? Response.json({ build, storedPages: true })
      : html(page(build, clock), { "x-nextjs-postponed": "1" })

const kartaHangs: Server = (path) =>
  path === "/api/build"
    ? Response.json({ build: "build-one", storedPages: true })
    : new Promise(() => {})

/** What the outage fallback answers (workers/outage-fallback). */
const mapDown: Server = (path) =>
  path === "/api/build"
    ? Response.json({ build: "build-one", storedPages: true })
    : new Response("Karta se uskoro vraća.", { status: 503 })

describe("a page rendered per request", () => {
  it("reuses the top only", async () => {
    const worker = install(karta("build-one", "08:10"))
    await worker.read("/karta")
    worker.state.server = karta("build-one", "09:45")
    const body = await worker.read("/karta")
    expect(body).toContain("09:45")
    expect(body).not.toContain("08:10")
  })

  it("gives way to the server's own error, which is not a lost signal", async () => {
    const worker = install(karta("build-one", "08:10"))
    await worker.read("/karta")
    worker.state.server = mapDown
    expect(await worker.read("/karta")).toContain("location.reload()")
    expect(await worker.read("/karta")).toBe("Karta se uskoro vraća.")
  })
})

describe("what is stored", () => {
  it.each(["/linije", "/", "/stanice/selska", "/karta"])(
    "%s is",
    async (path) => {
      const worker = install(on("build-one", "08:10"))
      await worker.read(path)
      expect(worker.stored()).toHaveLength(2)
    }
  )

  it.each([
    "/bajs",
    "/statistika",
    "/promjene",
    "/stanice",
    "/adresa/ilica-5",
    "/api/build",
    "/?lat=45.8&lon=15.9",
    "/karta?lat=45.8&lon=15.9",
    "/linije/109?debug=1",
  ])("%s is left to the browser", async (path) => {
    expect(await install(on("build-one", "08:10")).read(path)).toBeNull()
  })

  it.each<[string, Response]>([
    ["an error page", new Response("", { status: 503 })],
    ["a page without a cut", html(page("build-one", "08:10").replace(CUT, ""))],
    ["a page without a build", html(`<h1>Linija 109</h1>${CUT}`)],
  ])("%s is not", async (_, response) => {
    const worker = install(() => response)
    await worker.read("/linije/109")
    expect(worker.stored()).toEqual([])
  })

  it("is the 20 pages stored last", async () => {
    const worker = install(on("build-one", "08:10"))
    for (let broj = 1; broj <= 22; broj++) {
      // oxlint-disable-next-line no-await-in-loop -- visits happen one by one
      await worker.read(`/linije/${broj}`)
    }
    expect(worker.stored()).toHaveLength(40)
    expect(worker.stored().join(" ")).not.toMatch(/\/linije\/[12]\?/u)
  })

  it("opens from the network when the phone refuses storage", async () => {
    const worker = install(on("build-one", "08:10"))
    worker.state.storage = false
    expect(await worker.read("/linije/109")).toBe(page("build-one", "08:10"))
  })
})
