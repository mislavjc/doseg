import { afterEach, beforeEach, expect, it, vi } from "vitest"

import relay from "./index"

const HOST = "https://doseg-zet-relay.mislavjc.workers.dev"
const LIVE = "/gtfs-rt-protobuf"
const TIMETABLE = "/gtfs-scheduled/latest"
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 256)

const zet = vi.fn<typeof fetch>()
let stored: Map<string, { copy: Response; until: number }>

async function call(path: string, init?: RequestInit) {
  const work: Array<Promise<unknown>> = []
  const response = await relay.fetch(new Request(HOST + path, init), null, {
    waitUntil: (job) => {
      work.push(job)
    },
  })
  const body = new Uint8Array(await response.arrayBuffer())
  await Promise.all(work)
  return { status: response.status, headers: response.headers, body }
}

const later = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000)
const refuse = (status: number) => () =>
  Promise.resolve(new Response("slow down", { status }))
const fetchedAgo = (headers: Headers) =>
  Date.now() / 1000 - Number(headers.get("X-Fetched-At"))

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z") })
  vi.spyOn(console, "log").mockReturnValue()
  stored = new Map()
  zet.mockReset()
  zet.mockImplementation(() => Promise.resolve(new Response(bytes.slice())))
  vi.stubGlobal("fetch", zet)
  vi.stubGlobal("caches", {
    open: () =>
      Promise.resolve({
        match: (key: string) => {
          const entry = stored.get(key)
          return Promise.resolve(
            entry && Date.now() < entry.until ? entry.copy.clone() : undefined
          )
        },
        put: async (key: string, response: Response) => {
          const copy = new Response(await response.arrayBuffer(), response)
          const maxAge = /max-age=(\d+)/u.exec(
            copy.headers.get("Cache-Control") ?? ""
          )
          const until = Date.now() + Number(maxAge?.[1]) * 1000
          stored.set(key, { copy, until })
        },
      }),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  [LIVE, "https://www.zet.hr/gtfs-rt-protobuf", 25],
  [TIMETABLE, "https://zet.hr/gtfs-scheduled/latest", 300],
])("relays %s byte for byte and keeps it fresh", async (path, url, fresh) => {
  const first = await call(path)
  expect(first.status).toBe(200)
  expect(first.body).toEqual(bytes)
  expect(zet.mock.calls[0][0]).toBe(url)
  expect(fetchedAgo(first.headers)).toBe(0)

  await later(fresh - 1)
  expect(fetchedAgo((await call(path)).headers)).toBe(fresh - 1)
  expect(zet).toHaveBeenCalledTimes(1)
  await later(1)
  expect(fetchedAgo((await call(path)).headers)).toBe(0)
  expect(zet).toHaveBeenCalledTimes(2)
})

it("ignores the query, and HEAD shares the same copy", async () => {
  const head = await call(LIVE, { method: "HEAD" })
  expect(head.status).toBe(200)
  expect(head.body).toHaveLength(0)
  const query = await call(`${LIVE}?url=https://example.com`)
  expect(query.body).toEqual(bytes)
  expect(zet).toHaveBeenCalledTimes(1)
})

it("refuses other paths and methods without asking ZET", async () => {
  const answers = await Promise.all([
    call("/"),
    call("/https://example.com"),
    call(`${LIVE}/asked`),
    call(LIVE, { method: "POST", body: "x" }),
  ])
  expect(answers.map((a) => a.status)).toEqual([404, 404, 404, 405])
  expect(zet).not.toHaveBeenCalled()
})

it.each([
  ["429", refuse(429)],
  ["503", refuse(503)],
  ["no answer", () => Promise.reject(new Error("timed out"))],
])("serves the last good copy with its real age on %s", async (_, answer) => {
  await call(LIVE)
  zet.mockImplementation(answer)
  await later(60)
  const held = await call(LIVE)
  expect(held.status).toBe(200)
  expect(held.body).toEqual(bytes)
  expect(fetchedAgo(held.headers)).toBe(60)
})

it("leaves ZET alone for 10s after a refusal, then recovers", async () => {
  await call(LIVE)
  await later(30)
  zet.mockImplementation(refuse(429))
  await call(LIVE)
  await later(9)
  await call(LIVE)
  expect(zet).toHaveBeenCalledTimes(2)
  zet.mockImplementation(() => Promise.resolve(new Response(bytes.slice())))
  await later(1)
  expect(fetchedAgo((await call(LIVE)).headers)).toBe(0)
  expect(zet).toHaveBeenCalledTimes(3)
})

it("serves the held copy after 3s when ZET is slow, and keeps the late answer", async () => {
  await call(LIVE)
  await later(30)
  zet.mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response(bytes.slice())), 6000)
      })
  )
  let status = 0
  const work: Array<Promise<unknown>> = []
  const slow = relay
    .fetch(new Request(HOST + LIVE), null, {
      waitUntil: (job) => {
        work.push(job)
      },
    })
    .then((response) => {
      ;({ status } = response)
      return fetchedAgo(response.headers)
    })
  await later(2.9)
  expect(status).toBe(0)
  await later(0.1)
  expect(await slow).toBe(33)
  expect(status).toBe(200)
  await later(3)
  await Promise.all(work)
  expect(fetchedAgo((await call(LIVE)).headers)).toBe(0)
  expect(zet).toHaveBeenCalledTimes(2)
})

it("stops serving a held copy after 5 minutes and passes the error on", async () => {
  await call(LIVE)
  zet.mockImplementation(refuse(429))
  await later(300)
  const refused = await call(LIVE)
  expect(refused.status).toBe(429)
  expect(refused.headers.get("X-Fetched-At")).toBeNull()
})

it("asks ZET once when a second caller comes while the first waits", async () => {
  zet.mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response(bytes.slice())), 1000)
      })
  )
  const first = call(LIVE)
  await later(0.05)
  const second = call(LIVE)
  await later(3)
  const answers = await Promise.all([first, second])
  expect(answers.map((a) => a.status)).toEqual([200, 200])
  expect(answers.map((a) => a.body)).toEqual([bytes, bytes])
  expect(zet).toHaveBeenCalledTimes(1)
})
