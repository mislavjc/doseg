import GtfsRealtimeBindings from "gtfs-realtime-bindings"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime

const NOW = new Date("2026-12-28T12:00:00Z")

/** Answers with a feed stamped `ageSec` before the moment it is asked. */
const feed =
  (tripId: string, ageSec = 5, delay = 240) =>
  () => {
    const body = FeedMessage.encode({
      header: {
        gtfsRealtimeVersion: "2.0",
        timestamp: Math.floor(Date.now() / 1000) - ageSec,
      },
      entity: [
        {
          id: "1",
          vehicle: {
            trip: { tripId, routeId: "6" },
            position: { latitude: 45.8, longitude: 15.97 },
          },
          tripUpdate: {
            trip: { tripId },
            stopTimeUpdate: [{ stopSequence: 3, arrival: { delay } }],
          },
        },
      ],
    }).finish()
    return Promise.resolve(new Response(body.slice()))
  }

const blocked = () => Promise.reject(new Error("timed out"))
const status = (code: number) => () =>
  Promise.resolve(new Response(null, { status: code }))

const zet = vi.fn<() => Promise<Response>>()
const relay = vi.fn<() => Promise<Response>>()

/** One visitor request, with any fetch it starts left to settle. */
async function visit() {
  const { getVehiclePositions } = await import("./gtfs-rt")
  getVehiclePositions()
  await vi.advanceTimersByTimeAsync(0)
  return getVehiclePositions().map((vehicle) => vehicle.tripId)
}

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const calls = () => [zet.mock.calls.length, relay.mock.calls.length]

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ now: NOW })
  zet.mockReset().mockImplementation(blocked)
  relay.mockReset().mockImplementation(blocked)
  vi.stubGlobal("fetch", (url: string) =>
    url === "https://www.zet.hr/gtfs-rt-protobuf" ? zet() : relay()
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("never asks the relay while ZET answers, and polls every 30s", async () => {
  zet.mockImplementation(feed("direct"))
  expect(await visit()).toEqual(["direct"])
  await visit()
  expect(calls()).toEqual([1, 0])
  await later(30_000)
  await visit()
  expect(calls()).toEqual([2, 0])
})

it("uses the relay when ZET is blocked and retries ZET after 10 min", async () => {
  relay.mockImplementation(feed("relay"))
  expect(await visit()).toEqual(["relay"])
  await later(30_000)
  await visit()
  expect(calls()).toEqual([1, 2])

  zet.mockImplementation(feed("direct"))
  await later(570_000)
  expect(await visit()).toEqual(["direct"])
  expect(calls()).toEqual([2, 2])
})

it("goes back to ZET at once when the relay stops", async () => {
  relay.mockImplementation(feed("relay"))
  await visit()
  relay.mockImplementation(status(429))
  zet.mockImplementation(feed("direct"))
  await later(30_000)
  expect(await visit()).toEqual(["direct"])
  expect(calls()).toEqual([2, 2])
})

it("asks the relay first again after one relay failure", async () => {
  relay.mockImplementation(feed("relay"))
  await visit()
  relay.mockImplementationOnce(status(429))
  await later(30_000)
  expect(await visit()).toEqual(["relay"])
  await later(30_000)
  expect(await visit()).toEqual(["relay"])
  expect(calls()).toEqual([2, 3])
})

it("waits 30s after both fail, keeps the last vehicles, then recovers", async () => {
  zet.mockImplementationOnce(feed("before"))
  await visit()
  zet.mockImplementation(status(429))
  await later(30_000)
  expect(await visit()).toEqual(["before"])
  await later(29_000)
  await visit()
  expect(calls()).toEqual([2, 1])

  zet.mockImplementation(feed("after"))
  await later(1000)
  expect(await visit()).toEqual(["after"])
})

it.each([
  ["HTML", () => Promise.resolve(new Response("<html>blocked</html>"))],
  ["an empty body", () => Promise.resolve(new Response(new Uint8Array()))],
  ["a stale feed", feed("stale", 3600 * 24 * 365)],
])("refuses %s from the relay", async (_, garbage) => {
  relay.mockImplementation(garbage)
  expect(await visit()).toEqual([])
  await later(30_000)
  await visit()
  expect(calls()).toEqual([2, 2])
})

/** Trips with a delay after one visitor request. */
async function delayed() {
  const { getRealtimeData } = await import("./gtfs-rt")
  getRealtimeData()
  await vi.advanceTimersByTimeAsync(0)
  return [...getRealtimeData().keys()]
}

it("drops delays and vehicles 5 min after the last good feed", async () => {
  zet.mockImplementationOnce(feed("before"))
  expect(await delayed()).toEqual(["before"])
  await later(240_000)
  expect(await delayed()).toEqual(["before"])
  await later(60_000)
  expect(await delayed()).toEqual([])
  expect(await visit()).toEqual([])
})

it("refuses a frozen feed from ZET itself and asks the relay", async () => {
  zet.mockImplementation(feed("frozen", 86_400))
  relay.mockImplementation(feed("relay"))
  expect(await delayed()).toEqual(["relay"])
})

it("does not take a delay of 0 for a trip that runs on time", async () => {
  zet.mockImplementation(feed("unmeasured", 5, 0))
  expect(await delayed()).toEqual([])
  expect(await visit()).toEqual(["unmeasured"])
})

/** What one visitor gets who asks once, and after how long. */
async function firstAnswer() {
  const { getVehiclePositions, waitForLive } = await import("./gtfs-rt")
  const asked = Date.now()
  const answer = waitForLive().then(() => ({
    vehicles: getVehiclePositions().map((vehicle) => vehicle.tripId),
    ms: Date.now() - asked,
  }))
  await later(10_000)
  return answer
}

const silent = (init: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("timeout")))
  })

it("gives the first visitor live vehicles although ZET stays silent", async () => {
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const abort = new AbortController()
    setTimeout(() => abort.abort(), ms)
    return abort.signal
  })
  relay.mockImplementation(feed("relay"))
  vi.stubGlobal(
    "fetch",
    vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementationOnce((_, init) => silent(init))
      .mockImplementation(() => relay())
  )
  expect(await firstAnswer()).toEqual({ vehicles: ["relay"], ms: 1000 })
})

it("does not hold a visitor up when no feed answers", async () => {
  vi.stubGlobal("fetch", () => Promise.withResolvers<Response>().promise)
  expect(await firstAnswer()).toEqual({ vehicles: [], ms: 2500 })
})
