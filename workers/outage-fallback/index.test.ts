import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { createFallback } from "./index"
import type { Saved } from "./index"

const HOST = "https://doseg.hr"
const PAGE = "<html>linija 8</html>"
const saved: Saved = {
  commit: "abc",
  headers: { "x-content-type-options": "nosniff" },
  types: ["text/html; charset=utf-8", "image/png"],
  files: {
    "/": ["home", 0, 0],
    "/linije/8": ["line", 0, 0],
    "/doseg-mark.png": ["mark", 1, 0],
    "/api/build": ["build", 0, 0],
  },
}
const server = vi.fn<typeof fetch>()
let stored: Map<string, Response>
let work: Array<Promise<unknown>>
const env = {
  ASSETS: { fetch: (url: string) => Promise.resolve(new Response(url + PAGE)) },
}

function call(path: string, init?: RequestInit) {
  const context = {
    passThroughOnException: vi.fn<() => void>(),
    waitUntil: (job: Promise<unknown>) => {
      work.push(job)
    },
  }
  const answer = createFallback(saved).fetch(
    new Request(HOST + path, init),
    env,
    context
  )
  return Promise.resolve({ answer, context })
}

const page = { headers: { accept: "text/html" } }
const down = () => Promise.resolve(new Response("down", { status: 522 }))

beforeEach(() => {
  server.mockReset()
  stored = new Map()
  work = []
  vi.stubGlobal("fetch", server)
  vi.stubGlobal("caches", {
    open: () =>
      Promise.resolve({
        match: (key: string) => Promise.resolve(stored.get(key)),
        put: (key: string, response: Response) =>
          Promise.resolve(stored.set(key, response)),
        delete: (key: string) => Promise.resolve(stored.delete(key)),
      }),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([200, 304, 308, 404, 500])(
  "hands over the server's own %i untouched",
  async (status) => {
    const own = new Response(null, { status })
    server.mockResolvedValue(own)
    const { answer, context } = await call("/linije/8", page)
    expect(await answer).toBe(own)
    expect(context.passThroughOnException).toHaveBeenCalledOnce()
  }
)

it.each([502, 503, 504, 520, 521, 522, 523, 530])(
  "serves the copy, never cached, on %i",
  async (status) => {
    server.mockResolvedValue(new Response("x", { status }))
    const answer = await (await call("/linije/8?utm_source=x", page)).answer
    expect(answer.status).toBe(200)
    expect(await answer.text()).toContain(PAGE)
    expect(answer.headers.get("Cache-Control")).toBe("no-store")
    expect(answer.headers.get("X-Content-Type-Options")).toBe("nosniff")
  }
)

it("tells phones which build its copies are from", async () => {
  server.mockImplementation(down)
  const answer = await (await call("/api/build")).answer
  expect(answer.status).toBe(200)
  expect(answer.headers.get("Cache-Control")).toBe("no-store")
  expect(await answer.text()).toContain("build")
})

it("gives a silent server three seconds", async () => {
  vi.useFakeTimers()
  server.mockImplementation(
    (_, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted"))
        )
      })
  )
  const { answer } = await call("/linije/8", page)
  let settled = false
  void answer.then(() => (settled = true))
  await vi.advanceTimersByTimeAsync(2900)
  expect(settled).toBe(false)
  await vi.advanceTimersByTimeAsync(200)
  expect((await answer).status).toBe(200)
})

it.each(["/karta", "/linije/9999", "/?lat=45.8&lon=15.9"])(
  "answers %s with a 503 notice",
  async (path) => {
    server.mockImplementation(down)
    const answer = await (await call(path, page)).answer
    expect(answer.status).toBe(503)
    expect(answer.headers.get("Retry-After")).toBe("600")
    expect(await answer.text()).toContain("uskoro vraća")
  }
)

it("fails client navigations so Next.js loads the page", async () => {
  server.mockImplementation(down)
  const answer = await (
    await call("/linije/8?_rsc=1", { headers: { rsc: "1" } })
  ).answer
  expect(answer.status).toBe(503)
  expect(answer.headers.get("Content-Type")).toBe("text/plain")
})

it("serves the original of a resized image", async () => {
  server.mockImplementation(down)
  const answer = await (
    await call("/_next/image?url=%2Fdoseg-mark.png&w=64&q=75")
  ).answer
  expect(answer.headers.get("Content-Type")).toBe("image/png")
})

it("keeps the server's trailing slash redirect", async () => {
  server.mockImplementation(down)
  const answer = await (await call("/linije/8/", page)).answer
  expect(answer.status).toBe(307)
  expect(answer.headers.get("Location")).toBe(`${HOST}/linije/8`)
})

it("says which copies it holds without asking the server", async () => {
  const answer = await (await call("/__doseg-fallback")).answer
  expect(await answer.json()).toEqual({
    commit: "abc",
    files: 4,
    serverKnownDown: false,
  })
  expect(server).not.toHaveBeenCalled()
})

it("sends everything but reads straight to the server", async () => {
  server.mockImplementation(down)
  const answer = await (await call("/linije/8", { method: "POST" })).answer
  expect(answer.status).toBe(522)
})

/** A server that never answers, as when the machine is off. */
const silent: typeof fetch = (_, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
  })
const good = (cacheStatus = "DYNAMIC") =>
  new Response("own", { headers: { "cf-cache-status": cacheStatus } })

it.each([
  ["refuses", down],
  ["stays silent", silent],
])("learns that a server which %s is down", async (_, behaviour) => {
  vi.useFakeTimers()
  server.mockImplementation(behaviour)
  await call("/linije/8", page)
  await vi.advanceTimersByTimeAsync(4100)
  expect(stored.size).toBe(1)

  // The next visitor gets the copy without any time passing.
  server.mockImplementation(silent)
  const { answer } = await call("/linije/8", page)
  expect(await (await answer).text()).toContain(PAGE)
  const navigation = await call("/linije/8?_rsc=1", { headers: { rsc: "1" } })
  expect((await navigation.answer).status).toBe(503)
})

it.each([
  ["one failed answer", down],
  ["one silent request", silent],
])("does not take %s for an outage", async (_, once) => {
  vi.useFakeTimers()
  server.mockImplementation(() => Promise.resolve(good()))
  server.mockImplementationOnce(once)
  await call("/linije/8", page)
  await vi.advanceTimersByTimeAsync(12_000)
  await Promise.all(work)
  expect(server).toHaveBeenCalledTimes(3)
  expect(stored.size).toBe(0)
})

it("does not take one good check out of two for an outage", async () => {
  vi.useFakeTimers()
  server.mockImplementation(down)
  server
    .mockImplementationOnce(down)
    .mockImplementationOnce(down)
    .mockImplementationOnce(() => Promise.resolve(good()))
  await call("/linije/8", page)
  await vi.advanceTimersByTimeAsync(12_000)
  expect(stored.size).toBe(0)
})

it("goes back to the server after its first good answer", async () => {
  const state = `${HOST}/__doseg-fallback/down`
  stored.set(state, new Response("down"))

  // Cloudflare's own cache still answering is no sign of the server.
  server.mockImplementation(() => Promise.resolve(good("HIT")))
  await call("/doseg-mark.png")
  await Promise.all(work)
  expect(stored.has(state)).toBe(true)

  server.mockImplementation(() => Promise.resolve(good()))
  await call("/linije/8", page)
  await Promise.all(work)
  expect(stored.has(state)).toBe(false)
  const own = good()
  server.mockResolvedValue(own)
  expect(await (await call("/linije/8", page)).answer).toBe(own)
})

it("reads a saved file again when Cloudflare misses it once", async () => {
  server.mockImplementation(down)
  const assets = vi
    .spyOn(env.ASSETS, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const answer = await (await call("/linije/8", page)).answer
  expect(answer.status).toBe(200)
  expect(assets).toHaveBeenCalledTimes(2)
})
