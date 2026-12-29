import type { BajsStation } from "./bajs"
import { fastDistKm } from "./geo"
import { getStopDelay } from "./gtfs-rt"
import type { TripRT } from "./gtfs-rt"
import {
  DETOUR,
  PathHeap,
  snapToStreet,
  WALK_SPEED,
  walksFrom,
} from "./street-path"
import type { StreetSnap } from "./street-path"
import type { PatternData, TransitGraph, Trip } from "./transit-graph"
import { getWalkGraph } from "./walk-graph"

/** Time kept free for changing vehicles, on top of any walk between stops. */
export const CHANGE_SECONDS = 120
/** The longest a rider is asked to stand between two vehicles. */
const MAX_WAIT = 60 * 60

/** km/h */
export const BAJS_SPEED = 14
/** Unlocking a bike and locking it again. */
export const BAJS_HANDLING_SECONDS = 90
const BAJS_TRANSFER_MAX_KM = 0.35
const BAJS_BIKE_MAX_KM = 6

interface Point {
  lat: number
  lon: number
}

/** A stop or a bike station. Stations follow the graph's stops. */
interface SearchNode extends Point {
  name: string
  street: StreetSnap | null
}

/** One move of the found trip; `from` and `to` index the nodes. */
export type Step = { from: number; to: number } & (
  | { kind: "WALK" | "BIKE" }
  | {
      kind: "TRANSIT"
      pattern: PatternData
      trip: Trip
      boardIdx: number
      alightIdx: number
    }
)

export interface FoundTrip {
  nodes: ReadonlyArray<SearchNode>
  steps: Array<Step>
}

export interface TripQuery {
  graph: TransitGraph
  origin: Point
  dest: Point
  /** Seconds from midnight of the graph's date, like every time below. */
  departure: number
  now: number
  rtData: Map<string, TripRT>
  /** Installed stations, or none when the rider does not cycle. */
  stations: ReadonlyArray<BajsStation>
  /** How long the rider walks to the first stop and from the last one. */
  maxWalkSeconds: number
}

/** The first run of a pattern that leaves a stop at or after `time`. */
export function nextTrip(
  pattern: PatternData,
  stopIdx: number,
  time: number
): Trip | null {
  const { trips } = pattern
  let lo = 0
  let hi = trips.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (trips[mid].departures[0] < time - pattern.longestRun) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  // Trips are sorted at the first stop and can pass each other later on.
  let best: Trip | null = null
  for (; lo < trips.length; lo++) {
    const trip = trips[lo]
    if (best && trip.departures[0] > best.departures[stopIdx]) {
      break
    }
    if (
      trip.departures[stopIdx] >= time &&
      !trip.skipped?.[stopIdx] &&
      (!best || trip.departures[stopIdx] < best.departures[stopIdx])
    ) {
      best = trip
    }
  }
  return best
}

/** Seconds a trip is running late at a stop, 0 when nothing is known. Only a
 * trip on the road now can match: ZET reuses trip ids from day to day. Early
 * running is left out, so a rider is never told to expect a time before the
 * timetable's. */
export function liveDelay(
  trip: Trip,
  stopIdx: number,
  rtData: Map<string, TripRT>,
  now: number
): number {
  const rt = rtData.get(trip.id)
  const slack = 30 * 60
  if (
    !rt ||
    now < trip.departures[0] - slack ||
    now > trip.arrivals[trip.arrivals.length - 1] + slack
  ) {
    return 0
  }
  return Math.max(0, getStopDelay(rt, stopIdx))
}

interface Link {
  kind: "WALK" | "BIKE"
  to: number
  seconds: number
}

function streetSeconds(km: number, speed: number): number {
  return (km * DETOUR * 3600) / speed
}

/** Bike rides between stations and short walks between stations and stops. */
function linkStations(
  graph: TransitGraph,
  stations: ReadonlyArray<BajsStation>
): Array<Array<Link>> {
  const first = graph.stops.length
  const links = Array.from(
    { length: first + stations.length },
    (): Array<Link> => []
  )
  for (const [i, from] of stations.entries()) {
    for (const stop of graph.stops) {
      const km = fastDistKm(from.lat, from.lon, stop.lat, stop.lon)
      if (km <= BAJS_TRANSFER_MAX_KM) {
        const walk = streetSeconds(km, WALK_SPEED)
        links[first + i].push({ kind: "WALK", to: stop.idx, seconds: walk })
        links[stop.idx].push({ kind: "WALK", to: first + i, seconds: walk })
      }
    }
    if (!from.isRenting || from.bikesAvailable <= 0) {
      continue
    }
    for (const [j, to] of stations.entries()) {
      const km = fastDistKm(from.lat, from.lon, to.lat, to.lon)
      const open = to.isReturning && to.docksAvailable > 0
      if (i !== j && open && km <= BAJS_BIKE_MAX_KM) {
        const ride = BAJS_HANDLING_SECONDS + streetSeconds(km, BAJS_SPEED)
        links[first + i].push({ kind: "BIKE", to: first + j, seconds: ride })
      }
    }
  }
  return links
}

function stationNode({ lat, lon, name }: BajsStation): SearchNode {
  return { lat, lon, name, street: snapToStreet(getWalkGraph(), { lat, lon }) }
}

/** Earliest arrival over every run in the timetable, or null when no vehicle
 * or bike gets the rider there. Walking the whole way is not considered. */
export function searchTrip(query: TripQuery): FoundTrip | null {
  const { graph, departure, rtData, now, stations } = query
  const streets = getWalkGraph()
  const nodes = [...graph.stops, ...stations.map((s) => stationNode(s))]
  const links = stations.length > 0 ? linkStations(graph, stations) : null
  const access = walksFrom(streets, query.origin, query.maxWalkSeconds, nodes)
  const egress = walksFrom(streets, query.dest, query.maxWalkSeconds, nodes)

  const best = new Float64Array(nodes.length).fill(Infinity)
  const came: Array<Step | undefined> = []
  const heap = new PathHeap()
  let arrival = Infinity
  let last = -1

  const reach = (time: number, step: Step) => {
    if (time < best[step.to] && time < arrival) {
      best[step.to] = time
      came[step.to] = step
      heap.push(time, step.to)
    }
  }
  const board = (node: number, time: number, cameBy: Step | undefined) => {
    const ready = time + (cameBy ? CHANGE_SECONDS : 0)
    for (const { patternIdx, stopIdx } of graph.stops[node].patterns) {
      const pattern = graph.patterns[patternIdx]
      const trip = nextTrip(pattern, stopIdx, ready)
      if (!trip || (cameBy && trip.departures[stopIdx] - time > MAX_WAIT)) {
        continue
      }
      for (let i = stopIdx + 1; i < pattern.stopIndices.length; i++) {
        if (trip.skipped?.[i]) {
          continue
        }
        reach(trip.arrivals[i] + liveDelay(trip, i, rtData, now), {
          kind: "TRANSIT",
          from: node,
          to: pattern.stopIndices[i],
          pattern,
          trip,
          boardIdx: stopIdx,
          alightIdx: i,
        })
      }
    }
  }

  for (const [node, seconds] of access) {
    best[node] = departure + seconds
    heap.push(best[node], node)
  }
  while (heap.size > 0) {
    const time = heap.popTime()
    const node = heap.popNode()
    heap.pop()
    if (time >= arrival) {
      break
    }
    if (time > best[node]) {
      continue
    }
    const cameBy = came[node]
    const walkOut = egress.get(node)
    if (cameBy && walkOut !== undefined && time + walkOut < arrival) {
      arrival = time + walkOut
      last = node
    }
    if (node < graph.stops.length) {
      board(node, time, cameBy)
      if (cameBy?.kind === "TRANSIT") {
        for (const { idx, seconds } of graph.stops[node].nearbyStops) {
          reach(time + seconds, { kind: "WALK", from: node, to: idx })
        }
      }
    }
    for (const { kind, to, seconds } of links?.[node] ?? []) {
      // One walk or one ride at a time: two in a row are never needed.
      if (cameBy?.kind !== kind && (cameBy || kind === "BIKE")) {
        reach(time + seconds, { kind, from: node, to })
      }
    }
  }

  const steps: Array<Step> = []
  for (let step = came[last]; step; step = came[step.from]) {
    steps.push(step)
  }
  return steps.length > 0 ? { nodes, steps: steps.toReversed() } : null
}
