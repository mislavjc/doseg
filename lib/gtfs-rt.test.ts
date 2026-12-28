import GtfsRealtimeBindings from "gtfs-realtime-bindings"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime

const feed = FeedMessage.encode({
  header: { gtfsRealtimeVersion: "2.0" },
  entity: [
    {
      id: "1",
      vehicle: {
        trip: { tripId: "t1", routeId: "6" },
        position: { latitude: 45.8, longitude: 15.97 },
      },
    },
  ],
}).finish()

const zet = vi.fn<typeof fetch>()

/** One visitor request, with any fetch it starts left to settle. */
async function visit() {
  const { getVehiclePositions } = await import("./gtfs-rt")
  getVehiclePositions()
  await vi.advanceTimersByTimeAsync(0)
  return getVehiclePositions().map((vehicle) => vehicle.tripId)
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  zet.mockReset()
  vi.stubGlobal("fetch", zet)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([
  ["a 429", () => Promise.resolve(new Response(null, { status: 429 }))],
  ["a timeout", () => Promise.reject(new Error("timed out"))],
])("waits 30s after %s, then recovers", async (_, fail) => {
  zet.mockImplementationOnce(fail)
  expect(await visit()).toEqual([])
  await vi.advanceTimersByTimeAsync(29_000)
  expect(await visit()).toEqual([])
  expect(zet).toHaveBeenCalledTimes(1)

  zet.mockImplementation(() => Promise.resolve(new Response(feed.slice())))
  await vi.advanceTimersByTimeAsync(1000)
  expect(await visit()).toEqual(["t1"])
  expect(zet).toHaveBeenCalledTimes(2)
})

it("keeps the last vehicles through a failure and polls every 30s", async () => {
  zet.mockImplementationOnce(() => Promise.resolve(new Response(feed.slice())))
  expect(await visit()).toEqual(["t1"])
  await visit()
  expect(zet).toHaveBeenCalledTimes(1)

  zet.mockImplementationOnce(() => Promise.reject(new Error("timed out")))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await visit()).toEqual(["t1"])
  await visit()
  expect(zet).toHaveBeenCalledTimes(2)
})
