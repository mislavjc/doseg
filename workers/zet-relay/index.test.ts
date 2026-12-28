import { afterEach, beforeEach, expect, it, vi } from "vitest"

import relay from "./index"

const HOST = "https://doseg-zet-relay.mislavjc.workers.dev"
const LIVE = "/gtfs-rt-protobuf"
const TIMETABLE = "/gtfs-scheduled/latest"
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 256)

const zet = vi.fn<typeof fetch>()
let stored: Map<string, Response>
let work: Array<Promise<unknown>>

async function call(path: string, init?: RequestInit) {
  const response = await relay.fetch(new Request(HOST + path, init), null, {
    waitUntil: (job) => {
      work.push(job)
    },
  })
  const body = new Uint8Array(await response.arrayBuffer())
  await Promise.all(work)
  return { response, body }
}

beforeEach(() => {
  stored = new Map()
  work = []
  zet.mockReset()
  zet.mockImplementation(() => Promise.resolve(new Response(bytes.slice())))
  vi.stubGlobal("fetch", zet)
  vi.stubGlobal("caches", {
    open: () =>
      Promise.resolve({
        match: (key: string) => Promise.resolve(stored.get(key)?.clone()),
        put: async (key: string, response: Response) => {
          const body = await response.arrayBuffer()
          stored.set(key, new Response(body, response))
        },
      }),
  })
})

afterEach(() => vi.unstubAllGlobals())

it.each([
  [LIVE, "https://www.zet.hr/gtfs-rt-protobuf", "max-age=25"],
  [TIMETABLE, "https://zet.hr/gtfs-scheduled/latest", "max-age=300"],
])("relays %s byte for byte with its fetch time", async (path, url, age) => {
  const { response, body } = await call(path)
  expect(response.status).toBe(200)
  expect(body).toEqual(bytes)
  expect(zet.mock.calls[0][0]).toBe(url)
  expect(response.headers.get("Cache-Control")).toContain(age)
  const fetched = Number(response.headers.get("X-Fetched-At"))
  expect(Math.abs(Date.now() / 1000 - fetched)).toBeLessThan(5)
})

it("answers repeats from the cache, whatever the query or method", async () => {
  await call(LIVE)
  const query = await call(`${LIVE}?url=https://example.com`)
  const head = await call(LIVE, { method: "HEAD" })
  expect(query.body).toEqual(bytes)
  expect(head.response.status).toBe(200)
  expect(head.body).toHaveLength(0)
  expect(zet).toHaveBeenCalledTimes(1)
})

it("caches the file when HEAD comes first", async () => {
  expect((await call(TIMETABLE, { method: "HEAD" })).body).toHaveLength(0)
  expect((await call(TIMETABLE)).body).toEqual(bytes)
  expect(zet).toHaveBeenCalledTimes(1)
})

it("refuses other paths and methods without asking ZET", async () => {
  for (const path of ["/", "/https://example.com", `${LIVE}/x`]) {
    // oxlint-disable-next-line no-await-in-loop -- one shared cache and log
    expect((await call(path)).response.status).toBe(404)
  }
  const post = await call(LIVE, { method: "POST", body: "x" })
  expect(post.response.status).toBe(405)
  expect(zet).not.toHaveBeenCalled()
})

it.each([
  ["429", () => Promise.resolve(new Response("slow", { status: 429 })), 429],
  ["503", () => Promise.resolve(new Response("down", { status: 503 })), 503],
  ["204", () => Promise.resolve(new Response(null, { status: 204 })), 502],
  ["no answer", () => Promise.reject(new Error("timed out")), 504],
])("passes on %s as an error, once per 15s", async (_, answer, status) => {
  zet.mockImplementation(answer)
  const { response } = await call(LIVE)
  expect(response.status).toBe(status)
  expect(response.headers.get("X-Fetched-At")).toBeNull()
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=15")
  expect((await call(LIVE)).response.status).toBe(status)
  expect(zet).toHaveBeenCalledTimes(1)
})
