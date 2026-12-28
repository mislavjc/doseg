import { afterEach, beforeEach, expect, it, vi } from "vitest"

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
  },
}
const server = vi.fn<typeof fetch>()
const env = {
  ASSETS: { fetch: (url: string) => Promise.resolve(new Response(url + PAGE)) },
}

async function call(path: string, init?: RequestInit) {
  // Fresh module, so one test's outage is not remembered in the next.
  vi.resetModules()
  const { createFallback } = await import("./index")
  const context = { passThroughOnException: vi.fn<() => void>() }
  const answer = createFallback(saved).fetch(
    new Request(HOST + path, init),
    env,
    context
  )
  return { answer, context }
}

const page = { headers: { accept: "text/html" } }
const down = () => Promise.resolve(new Response("down", { status: 522 }))

beforeEach(() => {
  server.mockReset()
  vi.stubGlobal("fetch", server)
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
  expect(await answer.json()).toEqual({ commit: "abc", files: 3 })
  expect(server).not.toHaveBeenCalled()
})

it("sends everything but reads straight to the server", async () => {
  server.mockImplementation(down)
  const answer = await (await call("/linije/8", { method: "POST" })).answer
  expect(answer.status).toBe(522)
})
