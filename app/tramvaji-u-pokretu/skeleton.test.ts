import { describe, expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "@/lib/line-data"

import { buildTramMap, sampleAt } from "./geometry"
import { loadSkeleton } from "./skeleton"
import { loadTimetable } from "./timetable"
import { stopPlaces, tramsAt, tripsOn } from "./trips"
import type { Trip } from "./trips"

/** The map is drawn by hand; ZET's data says whether it is still true. */
const skeleton = loadSkeleton()
const map = buildTramMap(skeleton)
const places = stopPlaces(map)
const index = loadLineIndex()
const dayTrams = index.lines
  .filter(({ mode, isNight }) => mode === "tram" && !isNight)
  .map(({ broj }) => broj)

/** Stops of a line in each direction; two platforms in a row are one stop. */
function stopsOf(broj: string): Array<Array<string>> {
  return (loadLineData(broj)?.directions ?? []).map(({ stops }) =>
    stops.map(({ name }) => name).filter((name, i, all) => name !== all[i - 1])
  )
}

/** Where a stop lies on a line; NaN when the map does not have it there. */
const at = (broj: string, stop: string) => places[broj].get(stop) ?? Number.NaN

/** Lines by the pair of neighbouring stops they run between. */
function sharedTrack(): Array<[string, Set<string>]> {
  const hops = new Map<string, Set<string>>()
  for (const broj of dayTrams) {
    for (const stops of stopsOf(broj)) {
      for (const [i, name] of stops.slice(1).entries()) {
        const hop = [stops[i], name].toSorted().join("|")
        hops.set(hop, (hops.get(hop) ?? new Set()).add(broj))
      }
    }
  }
  return [...hops]
}

/** How far apart the map draws the lines that run between two stops. */
function widthOf(hop: string, lines: Set<string>): number {
  const [a, b] = hop.split("|")
  const middles = [...lines].map((broj) =>
    sampleAt(map.ribbons[broj], (at(broj, a) + at(broj, b)) / 2)
  )
  return Math.max(
    ...middles.map((p) => Math.hypot(p.x - middles[0].x, p.y - middles[0].y))
  )
}

const climbs = (values: Array<number>, forward: boolean) =>
  values.slice(1).every((v, i) => (forward ? v >= values[i] : v <= values[i]))

const orderly = ({ times, at: along, forward }: Trip) =>
  times.slice(1).every((t, i) => t > times[i]) && climbs(along, forward)

describe("the hand-made tram map against ZET's data", () => {
  it("draws every day tram and no other line", () => {
    expect(Object.keys(skeleton.lines).toSorted()).toEqual(dayTrams.toSorted())
    expect(Object.keys(skeleton.colours).toSorted()).toEqual(
      dayTrams.toSorted()
    )
  })

  it.each(dayTrams)("line %s has its stops, in order both ways", (broj) => {
    const [out, back] = stopsOf(broj)
    expect(out.toSorted((a, b) => at(broj, a) - at(broj, b))).toEqual(out)
    expect(back.toSorted((a, b) => at(broj, b) - at(broj, a))).toEqual(back)
    expect([...places[broj].keys()].toSorted()).toEqual(
      [...new Set([...out, ...back])].toSorted()
    )
  })

  it.each(dayTrams)("line %s ends at its terminals", (broj) => {
    const [out] = stopsOf(broj)
    expect(at(broj, out[0])).toBeCloseTo(0, 5)
    expect(at(broj, out[out.length - 1])).toBeCloseTo(
      map.ribbons[broj].length,
      5
    )
  })

  it("draws each stop once per line", () => {
    const seen = map.marks.flatMap(({ stop, dots }) =>
      dots.map(({ broj }) => `${broj} ${stop}`)
    )
    expect(new Set(seen).size).toBe(seen.length)
  })

  it("runs lines side by side where they share track", () => {
    const apart = sharedTrack().filter(
      ([hop, lines]) => !(widthOf(hop, lines) <= 7.5)
    )
    expect(apart).toEqual([])
  })
})

describe("trams on the map", () => {
  const trips = tripsOn(loadTimetable(), places, index.serviceDates.radniDan)

  it("keeps every trip moving one way along its line", () => {
    expect(trips.length).toBeGreaterThan(3000)
    expect(trips.filter((trip) => !orderly(trip))).toEqual([])
  })

  it("is full in the morning and empty at night", () => {
    expect(tramsAt(trips, 8 * 60).length).toBeGreaterThan(100)
    expect(tramsAt(trips, 3 * 60)).toEqual([])
  })

  it("has a tram stand at a stop in the minute ZET gives", () => {
    const noon = trips.filter(({ times }) => times[0] > 720).slice(0, 50)
    const shown = noon.map((trip) => tramsAt([trip], trip.times[3])[0].s)
    expect(shown).toEqual(noon.map((trip) => trip.at[3]))
  })

  it("knows nothing outside the feed", () => {
    expect(tripsOn(loadTimetable(), places, "2031-01-01")).toEqual([])
  })
})
