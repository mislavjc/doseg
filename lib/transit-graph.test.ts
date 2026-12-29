import { expect, it, vi } from "vitest"

import { getGraph } from "./transit-graph"

vi.mock("./walk-graph", () => ({
  getWalkGraph: () => ({ grid: new Map(), gridCellSize: 0.002 }),
}))

const trip = {
  gtfsId: "1:a",
  stoptimes: [28_800, 29_400].map((t) => ({
    scheduledArrival: t,
    scheduledDeparture: t,
  })),
}

it("classifies both directions of 35 to Hrelić as tram without changing buses", async () => {
  const stops = [
    { name: "Kvaternikov trg", lat: 45.81495, lon: 15.99728 },
    { name: "Kamenarka", lat: 45.76436, lon: 16.00708 },
  ]
  const pattern = (shortName: string, longName: string, direction = stops) => ({
    route: { mode: "BUS", shortName, longName },
    stops: direction,
    day: [trip],
  })
  const patterns = [
    pattern("35", "Kvatern.trg - Hrelić"),
    pattern("35", "Kvatern.trg - Hrelić", stops.toReversed()),
    pattern("35", "Other route"),
    pattern("221", "Hrelić"),
  ]
  using fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ data: { patterns } }))
  const graph = await getGraph("2026-12-17")
  expect(fetchSpy).toHaveBeenCalledOnce()
  expect(graph.patterns.map((p) => p.mode)).toEqual([
    "TRAM",
    "TRAM",
    "BUS",
    "BUS",
  ])
})

const routesOn = async (date: string) =>
  (await getGraph(date)).patterns.map((p) => p.route)

it("routes on a suspended line only outside the suspension", async () => {
  const stops = [
    { name: "Kampus", lat: 45.81122, lon: 16.04206 },
    { name: "Čavićeva", lat: 45.80153, lon: 16.03157 },
  ]
  const patterns = ["236", "215"].map((shortName) => ({
    route: { mode: "BUS", shortName, longName: "" },
    stops,
    day: [trip],
  }))
  using fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() =>
      Promise.resolve(Response.json({ data: { patterns } }))
    )
  expect(await routesOn("2027-01-05")).toEqual(["215"])
  expect(await routesOn("2027-01-07")).toEqual(["236", "215"])
  expect(fetchSpy).toHaveBeenCalledTimes(2)
})

it("tries again after a failed load instead of keeping another day", async () => {
  using fetchSpy = vi.spyOn(globalThis, "fetch")
  fetchSpy.mockResolvedValueOnce(Response.json({ data: { patterns: [] } }))
  const monday = await getGraph("2027-01-11")
  fetchSpy.mockRejectedValueOnce(new Error("OTP is starting"))
  await expect(getGraph("2027-01-12")).rejects.toThrow("OTP is starting")
  fetchSpy.mockResolvedValueOnce(Response.json({ data: { patterns: [] } }))
  expect(await getGraph("2027-01-12")).not.toBe(monday)
})

it("marks the stops a line skips under a ZET notice, by direction", async () => {
  const stops = ["Glavni kolodvor", "Buzin", "Odra", "Dragonožec-škola"].map(
    (name, i) => ({ name, lat: 45.8 - i / 50, lon: 15.98 })
  )
  const pattern = (direction: typeof stops) => ({
    route: { mode: "BUS", shortName: "166", longName: "" },
    stops: direction,
    day: [
      {
        stoptimes: direction.map((_, i) => ({
          scheduledArrival: 28_800 + i * 60,
          scheduledDeparture: 28_800 + i * 60,
        })),
      },
    ],
  })
  using fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      data: { patterns: [pattern(stops), pattern(stops.toReversed())] },
    })
  )
  const { patterns } = await getGraph("2026-12-29")
  expect(fetchSpy).toHaveBeenCalledOnce()
  expect(patterns.map((p) => p.trips[0].skipped)).toEqual([
    [false, true, true, false],
    [false, true, false, false],
  ])
})
