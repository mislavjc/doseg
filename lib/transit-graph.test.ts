import { expect, it, vi } from "vitest"

import { getGraph } from "./transit-graph"

it("classifies both directions of 35 to Hrelić as tram without changing buses", async () => {
  const stops = [
    { name: "Kvaternikov trg", lat: 45.81495, lon: 15.99728 },
    { name: "Kamenarka", lat: 45.76436, lon: 16.00708 },
  ]
  const pattern = (shortName: string, longName: string, direction = stops) => ({
    route: { mode: "BUS", shortName, longName },
    stops: direction,
    patternGeometry: { points: "????" },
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
