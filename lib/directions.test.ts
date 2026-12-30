import { beforeEach, expect, it, vi } from "vitest"

import { KM_PER_DEG_LON } from "./geo"
import type { TripRT } from "./gtfs-rt"
import type { WalkingGraph } from "./walk-graph"

/** One street of 101 points 100 m apart, running east along 45.8. */
const LAT = 45.8
const east = (meters: number) => 15.9 + meters / 1000 / KM_PER_DEG_LON
const at = (meters: number) => ({ lat: LAT, lon: east(meters) })

function street(): WalkingGraph {
  const count = 101
  const coords = new Float64Array(count * 2)
  const offsets = [0]
  const targets: Array<number> = []
  const grid = new Map<string, Array<number>>()
  for (let i = 0; i < count; i++) {
    const { lat, lon } = at(i * 100)
    coords.set([lat, lon], i * 2)
    targets.push(...[i - 1, i + 1].filter((n) => n >= 0 && n < count))
    offsets.push(targets.length)
    const cell = `${Math.floor(lon / 0.002)},${Math.floor(lat / 0.002)}`
    grid.set(cell, [...(grid.get(cell) ?? []), i])
  }
  return {
    nodeCount: count,
    edgeCount: targets.length,
    coords,
    offsets: Uint32Array.from(offsets),
    edgeTargets: Uint32Array.from(targets),
    edgeDistCm: new Uint32Array(targets.length).fill(10_000),
    grid,
    gridCellSize: 0.002,
  }
}

let streets = street()
let delays = new Map<string, TripRT>()
vi.mock("./walk-graph", () => ({ getWalkGraph: () => streets }))
vi.mock(import("./gtfs-rt"), async (original) => ({
  ...(await original()),
  getRealtimeData: () => delays,
}))

const clock = (time: string) => {
  const [h, m] = time.split(":").map(Number)
  return h * 3600 + m * 60
}

const shown = (ms: number) =>
  new Date(ms)
    .toLocaleString("sv-SE", { timeZone: "Europe/Zagreb" })
    .slice(11, 16)

type Day = "dayBefore" | "day" | "dayAfter"
/** A line stopping at the given metres; runs are [day, trip id, times]. */
function line(
  shortName: string,
  stops: Array<number>,
  runs: Array<[Day, string, Array<string>]>
) {
  const on = (day: Day) =>
    runs.flatMap(([d, id, times]) =>
      d === day
        ? {
            gtfsId: `1:${id}`,
            stoptimes: times.map((t) => ({
              scheduledArrival: clock(t),
              scheduledDeparture: clock(t),
            })),
          }
        : []
    )
  return {
    route: { mode: "BUS", shortName, longName: "" },
    stops: stops.map((m) => ({ name: `${m} m`, ...at(m) })),
    dayBefore: on("dayBefore"),
    day: on("day"),
    dayAfter: on("dayAfter"),
  }
}

let notesShown: Array<string> = []
async function notes(
  patterns: Array<ReturnType<typeof line>>,
  from: number,
  to: number
) {
  vi.resetModules()
  await directions(patterns, "08:00", from, to)
  return notesShown
}

/** What the panel would show for a trip asked for at `time`. */
async function directions(
  patterns: Array<ReturnType<typeof line>>,
  time: string,
  from = 0,
  to = 8000,
  date = "2027-01-12"
) {
  vi.setSystemTime(new Date(`${date}T${time}:00+01:00`))
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ data: { patterns } }))
  )
  const { planDirections } = await import("./directions")
  const trip = await planDirections({
    origin: at(from),
    dest: at(to),
    departure: clock(time),
    useBajs: false,
  })
  notesShown = trip?.legs.flatMap((leg) => leg.note ?? []) ?? []
  return (
    trip && {
      polazak: shown(trip.startTime),
      dolazak: shown(trip.startTime + trip.duration * 1000),
      rides: trip.legs.flatMap((leg) => leg.route ?? []),
    }
  )
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ["Date"] })
  streets = street()
  delays = new Map()
  return () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it("waits for the bus in the timetable and says when to set off", async () => {
  const bus = line("1", [0, 8000], [["day", "a", ["08:40", "09:00"]]])
  expect(await directions([bus], "08:00")).toEqual({
    polazak: "08:38",
    dolazak: "09:00",
    rides: ["1"],
  })
})

it("does not count on a connection that leaves hours later", async () => {
  const patterns = [
    line("1", [0, 4000], [["day", "a", ["23:00", "23:20"]]]),
    line(
      "2",
      [4000, 8000],
      [
        ["day", "b", ["22:50", "23:10"]],
        ["dayAfter", "c", ["04:30", "04:50"]],
      ]
    ),
    line("3", [0, 8000], [["dayAfter", "d", ["04:40", "05:10"]]]),
  ]
  expect(await directions(patterns, "22:55")).toEqual({
    polazak: "04:38",
    dolazak: "05:10",
    rides: ["3"],
  })
})

it("rides the night buses ZET lists under the day before", async () => {
  const night = line(
    "31",
    [0, 8000],
    [
      ["dayBefore", "night", ["25:06", "25:30"]],
      ["day", "morning", ["04:40", "05:00"]],
      ["day", "next-night", ["25:06", "25:30"]],
    ]
  )
  expect(await directions([night], "00:40")).toMatchObject({
    polazak: "01:04",
    dolazak: "01:30",
  })
})

it("stays on a line for longer than an hour", async () => {
  const slow = line("1", [0, 8000], [["day", "a", ["08:02", "09:30"]]])
  expect(await directions([slow], "08:00")).toMatchObject({
    dolazak: "09:30",
    rides: ["1"],
  })
})

it("leaves two minutes to change vehicles", async () => {
  const patterns = [
    line("1", [0, 4000], [["day", "a", ["08:02", "08:10"]]]),
    line(
      "2",
      [4000, 8000],
      [
        ["day", "tight", ["08:11", "08:19"]],
        ["day", "ok", ["08:12", "08:20"]],
      ]
    ),
  ]
  expect(await directions(patterns, "08:00")).toMatchObject({
    dolazak: "08:20",
    rides: ["1", "2"],
  })
})

it("walks when that is faster than waiting", async () => {
  const bus = line("1", [0, 1000], [["day", "a", ["08:30", "08:33"]]])
  expect(await directions([bus], "08:00", 0, 1000)).toEqual({
    polazak: "08:00",
    dolazak: "08:12",
    rides: [],
  })
})

it("does not walk across a gap in the streets", async () => {
  const broken = street()
  broken.edgeDistCm.fill(2_000_000, 2, 4)
  streets = broken
  const patterns = [
    line("1", [300, 8000], [["day", "a", ["08:10", "08:30"]]]),
    line("2", [0, 8000], [["day", "b", ["08:20", "08:45"]]]),
  ]
  expect(await directions(patterns, "08:00")).toMatchObject({ rides: ["2"] })
})

it("does not use a stop ZET's notice has the line skip", async () => {
  const names = ["Glavni kolodvor", "Buzin", "Dragonožec-škola"]
  const detour = line(
    "166",
    [0, 4000, 8000],
    [["day", "a", ["08:10", "08:20", "08:30"]]]
  )
  detour.stops = detour.stops.map((s, i) => ({ ...s, name: names[i] }))
  expect(
    await directions([detour], "08:00", 0, 4000, "2026-12-29")
  ).not.toMatchObject({ rides: ["166"] })
  expect(
    await directions([detour], "08:00", 0, 8000, "2026-12-29")
  ).toMatchObject({ rides: ["166"], dolazak: "08:30" })
})

it("adds a live delay to today's run only", async () => {
  const late = { stopTimes: [{ stopSequence: 1, arrivalDelay: 300 }] }
  delays = new Map([["a", late]])
  const bus = line(
    "1",
    [0, 8000],
    [
      ["day", "a", ["08:10", "08:30"]],
      ["dayAfter", "a", ["08:10", "08:30"]],
    ]
  )
  expect(await directions([bus], "08:05")).toMatchObject({ dolazak: "08:35" })
  vi.resetModules()
  expect(await directions([bus], "09:15")).toMatchObject({ dolazak: "08:30" })
})

it("has no answer where nothing runs", async () => {
  expect(await directions([], "08:00")).toBeNull()
})

it("says that the bus was seen turning off before the rider's stop", async () => {
  const bus = line(
    "120",
    [0, 4000, 8000],
    [["day", "a", ["08:40", "08:50", "09:00"]]]
  )
  const names = ["Savska Opatovina", "Svilkovići", "Prečko-terminal"]
  const stopping = (order: Array<string>) => ({
    ...bus,
    stops: order.map((name, i) => ({ name, ...at(i * 4000) })),
  })
  const towards = stopping(names)
  const back = stopping(names.toReversed())
  expect(await notes([towards], 0, 4000)).toEqual([expect.any(String)])
  expect(await notes([towards], 0, 8000)).toEqual([])
  expect(await notes([back], 0, 4000)).toEqual([])
})
