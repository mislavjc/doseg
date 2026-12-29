import { keyed } from "@/app/linije/stop-times"
import type { LineCalls } from "@/app/linije/stop-times"
import { suspensionOn } from "@/lib/suspensions"

import type { TramMap } from "./geometry"
import type { TramLight } from "./view"

/**
 * Where ZET's timetable puts every tram at a given minute. The timetable
 * knows whole minutes at stops; between two stops a tram is drawn as pulling
 * out, running and braking, and it stands a moment at each stop.
 */

export interface Trip {
  id: string
  /** Its place among the day's trips of its line, one way. */
  nth: number
  broj: string
  forward: boolean
  /** Service-day minute at each stop, and its distance along the ribbon. */
  times: Array<number>
  at: Array<number>
}

/** Distance along each line's ribbon of every stop drawn on it. */
export type StopPlaces = Record<string, Map<string, number>>

export type Timetable = Record<string, LineCalls>

const DAY_MS = 24 * 60 * 60 * 1000
export const DAY = 24 * 60
/** Minutes a tram stands at a stop, at most. */
const STAND = 0.35
/** Minutes in which a tram appears at its first stop or leaves at its last. */
const FADE = 0.4

export function stopPlaces({ marks, ribbons }: TramMap): StopPlaces {
  return Object.fromEntries(
    Object.keys(ribbons).map((broj) => [
      broj,
      new Map(
        marks.flatMap(({ stop, dots }) =>
          dots
            .filter((dot) => dot.broj === broj)
            .map(({ s }): [string, number] => [stop, s])
        )
      ),
    ])
  )
}

/** Several stops in one minute: spread them up to the next known minute. */
function spread(times: Array<number>): Array<number> {
  return times.map((t, i) => {
    const first = times.indexOf(t)
    const next = times.find((later) => later > t) ?? t + 1
    const same = times.lastIndexOf(t) - first + 1
    return t + ((i - first) / same) * (next - t)
  })
}

interface Leg {
  forward: boolean
  offsets: Array<number>
  at: Array<number>
}

/** The parts of a run that lie on the drawn line. A tram on its way to the
 *  depot leaves the map where it leaves its line. */
function legsOf(
  line: LineCalls,
  places: Map<string, number>,
  packedRun: string,
  patterns: Array<[number, Array<number>]>
): Array<Leg> {
  const [pattern, gaps] = keyed(packedRun)
  const [dir, calls] = patterns[pattern]
  const forward = dir === 0
  const offsets = spread(
    calls.map((_, i) => gaps.slice(0, i).reduce((sum, gap) => sum + gap, 0))
  )
  const legs: Array<Leg> = []
  let leg: Leg | null = null
  calls.forEach((call, i) => {
    const s = places.get(line.stopTimes.stops[call])
    if (s === undefined) {
      leg = null
      return
    }
    const last = leg?.at.at(-1)
    if (!leg || (last !== undefined && (forward ? s < last : s > last))) {
      leg = { forward, offsets: [], at: [] }
      legs.push(leg)
    }
    leg.offsets.push(offsets[i])
    leg.at.push(s)
  })
  return legs.filter(({ at }) => at.length > 1 && at[0] !== at[at.length - 1])
}

function lineTrips(
  broj: string,
  line: LineCalls,
  places: Map<string, number>,
  date: string
): Array<Trip> {
  const { stopTimes, feedDates, suspensions = [] } = line
  const day = (Date.parse(date) - Date.parse(feedDates.first)) / DAY_MS
  const table =
    stopTimes.tables[Number.parseInt(stopTimes.days.charAt(day), 36)]
  if (!table || suspensionOn(suspensions, date)) {
    return []
  }
  const patterns = stopTimes.patterns.map((packed) => keyed(packed))
  return table.split(";").flatMap((entry, e) => {
    const [run, gaps] = keyed(entry)
    const legs = legsOf(line, places, stopTimes.runs[run], patterns)
    let start = 0
    return gaps.flatMap((gap, g) => {
      start += gap
      return legs.map(({ forward, offsets, at }, l): Trip => ({
        id: `${date} ${broj}-${e}-${g}-${l}`,
        nth: 0,
        broj,
        forward,
        times: offsets.map((offset) => start + offset),
        at,
      }))
    })
  })
}

/** Every trip of service day `date`, by the minute it starts. */
export function tripsOn(
  timetable: Timetable,
  places: StopPlaces,
  date: string
): Array<Trip> {
  const count = new Map<string, number>()
  const trips = Object.entries(timetable)
    .flatMap(([broj, line]) => lineTrips(broj, line, places[broj], date))
    .toSorted((a, b) => a.times[0] - b.times[0])
  for (const trip of trips) {
    const way = `${trip.broj} ${trip.forward}`
    trip.nth = count.get(way) ?? 0
    count.set(way, trip.nth + 1)
  }
  return trips
}

function ease(t: number): number {
  return t * t * (3 - 2 * t)
}

/** The trams under way at `minute` of the trips' service day. */
export function tramsAt(trips: Array<Trip>, minute: number): Array<TramLight> {
  const trams: Array<TramLight> = []
  for (const { id, nth, broj, forward, times, at } of trips) {
    if (times[0] > minute) {
      break
    }
    const end = times[times.length - 1]
    if (minute > end) {
      continue
    }
    let i = 1
    while (times[i] < minute) {
      i++
    }
    const [from, to] = [times[i - 1], times[i]]
    const stand = Math.min(STAND, (to - from) * 0.25)
    const t = Math.max(0, (minute - from - stand) / (to - from - stand))
    trams.push({
      id,
      nth,
      broj,
      forward,
      s: at[i - 1] + (at[i] - at[i - 1]) * ease(t),
      alpha: Math.min(1, (minute - times[0]) / FADE, (end - minute) / FADE),
    })
  }
  return trams
}

/** How many trams are under way, sampled every `step` minutes. */
export function activity(
  trips: Array<Trip>,
  from: number,
  to: number,
  step: number
): Array<number> {
  return Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => {
    const minute = from + i * step
    return trips.filter(
      ({ times }) => times[0] <= minute && minute <= times[times.length - 1]
    ).length
  })
}
