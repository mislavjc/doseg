import { getBajsData } from "./bajs"
import type { BajsStation } from "./bajs"
import { getRealtimeData, waitForLive } from "./gtfs-rt"
import type { TripRT } from "./gtfs-rt"
import { missedStopOf } from "./missed-stop"
import type { Itinerary, Leg, Place } from "./otp"
import {
  appendCoord,
  DETOUR,
  distMeters,
  findStreetPath,
  sumCoordDistance,
  WALK_SPEED,
} from "./street-path"
import { getGraph } from "./transit-graph"
import type { TransitGraph } from "./transit-graph"
import {
  BAJS_HANDLING_SECONDS,
  BAJS_SPEED,
  CHANGE_SECONDS,
  liveDelay,
  nextTrip,
  searchTrip,
} from "./trip-search"
import type { FoundTrip, Step } from "./trip-search"
import { getBikeGraph, getWalkGraph } from "./walk-graph"
import {
  engineServiceDate,
  secondsOfDay,
  serviceDate,
  zagrebTimeToday,
} from "./zagreb-time"

/** How early the rider is at the first stop. The trip starts as late as that
 * allows, so nobody waits half an hour outside for a bus in the timetable. */
const FIRST_STOP_BUFFER = 120
/** Walks to the first stop and from the last: the usual limit, and the one for
 * places with no stop inside it. */
const STOP_WALK_SECONDS = [20 * 60, 45 * 60]
/** Walking the whole way: past the first limit every extra minute counts
 * double against a vehicle, past the second it is not offered. */
const EASY_WALK_SECONDS = 30 * 60
const LONGEST_WALK_KM = 6

interface Endpoint {
  lat: number
  lon: number
}

export interface DirectionsQuery {
  origin: Endpoint
  dest: Endpoint
  /** Seconds since midnight in Zagreb, today. */
  departure: number
  useBajs: boolean
}

interface Network {
  graph: TransitGraph
  now: number
  rtData: Map<string, TripRT>
  stations: ReadonlyArray<BajsStation>
}

/** A trip on the clock, in seconds from midnight. */
interface TimedTrip {
  start: number
  arrival: number
  /** The latest start that misses the first vehicle by a second. */
  nextStart: number | null
  legs: Array<Leg>
}

function streetLeg(mode: "WALK" | "BIKE", from: Place, to: Place): Leg {
  const bike = mode === "BIKE"
  const speed = bike ? BAJS_SPEED : WALK_SPEED
  const path = findStreetPath(
    bike ? getBikeGraph() : getWalkGraph(),
    from,
    to,
    speed
  )
  const straight = distMeters(from.lat, from.lon, to.lat, to.lon)
  const ride = path?.durationSeconds ?? (straight * DETOUR * 3.6) / speed
  return {
    mode,
    from,
    to,
    distance: path?.distanceMeters ?? Math.round(straight),
    duration: Math.round(ride) + (bike ? BAJS_HANDLING_SECONDS : 0),
    legGeometry: {
      points: "",
      coords: path?.coords ?? [
        [from.lon, from.lat],
        [to.lon, to.lat],
      ],
    },
  }
}

function transitLeg(
  step: Extract<Step, { kind: "TRANSIT" }>,
  graph: TransitGraph,
  from: Place,
  to: Place,
  duration: number
): Leg {
  const { pattern, boardIdx, alightIdx } = step
  const coords: Array<[number, number]> = []
  for (const idx of pattern.stopIndices.slice(boardIdx, alightIdx + 1)) {
    appendCoord(coords, graph.stops[idx].lon, graph.stops[idx].lat)
  }
  const missed = missedStopOf(pattern.route)
  const end = graph.stops[pattern.stopIndices[pattern.stopIndices.length - 1]]
  return {
    mode: pattern.mode,
    from,
    to,
    duration,
    distance: Math.round(sumCoordDistance(coords)),
    route: pattern.route || undefined,
    note:
      missed?.toward === end.name && [from.name, to.name].includes(missed.stop)
        ? missed.note
        : undefined,
    legGeometry: { points: "", coords },
  }
}

/** Follows the found trip with the real length of every walk and ride. A bike
 * ride can take longer than the search assumed; the rider then takes the next
 * run of the same line. */
function timeTrip(
  { nodes, steps }: FoundTrip,
  { origin, dest, departure }: DirectionsQuery,
  { graph, rtData, now }: Network,
  searchedFrom: number
): TimedTrip | null {
  const place = (idx: number): Place => {
    const { name, lat, lon } = nodes[idx]
    return { name, lat, lon }
  }
  const legs: Array<Leg> = []
  let start = searchedFrom
  let clock = searchedFrom
  let nextStart: number | null = null
  const move = (mode: "WALK" | "BIKE", from: Place, to: Place) => {
    if (distMeters(from.lat, from.lon, to.lat, to.lon) > 10) {
      const leg = streetLeg(mode, from, to)
      legs.push(leg)
      clock += leg.duration
    }
  }

  move("WALK", { name: "", ...origin }, place(steps[0].from))
  for (const [i, step] of steps.entries()) {
    const from = place(step.from)
    const to = place(step.to)
    if (step.kind !== "TRANSIT") {
      move(step.kind, from, to)
      continue
    }
    const { pattern, boardIdx, alightIdx } = step
    const ready = clock + (i > 0 ? CHANGE_SECONDS : 0)
    // The search rounds each walk on its own, so allow it a few seconds.
    const trip =
      step.trip.departures[boardIdx] >= ready - 5
        ? step.trip
        : nextTrip(pattern, boardIdx, ready)
    if (!trip) {
      return null
    }
    const boarding = trip.departures[boardIdx]
    if (nextStart === null) {
      const spare = Math.max(0, boarding - ready)
      nextStart = start + spare + 1
      const later = Math.max(departure - start, spare - FIRST_STOP_BUFFER)
      start += later
      clock += later
    }
    const arrival =
      trip.arrivals[alightIdx] + liveDelay(trip, alightIdx, rtData, now)
    legs.push(transitLeg(step, graph, from, to, arrival - clock))
    clock = arrival
  }
  move("WALK", place(steps[steps.length - 1].to), { name: "", ...dest })
  return { start, arrival: clock, nextStart, legs }
}

/** The earliest arrival, then the latest start that still makes it. */
function byVehicle(query: DirectionsQuery, network: Network): TimedTrip | null {
  for (const maxWalkSeconds of STOP_WALK_SECONDS) {
    const attempt = (departure: number) => {
      const found = searchTrip({
        ...query,
        ...network,
        departure,
        maxWalkSeconds,
      })
      return found && timeTrip(found, query, network, departure)
    }
    let best = attempt(query.departure)
    while (best && best.nextStart !== null) {
      const later = attempt(best.nextStart)
      if (!later || later.arrival > best.arrival) {
        break
      }
      best = later
    }
    if (best) {
      return best
    }
  }
  return null
}

function onFoot({ origin, dest, departure }: DirectionsQuery) {
  const straight = distMeters(origin.lat, origin.lon, dest.lat, dest.lon)
  if (straight > LONGEST_WALK_KM * 1000) {
    return null
  }
  const leg = streetLeg("WALK", { name: "", ...origin }, { name: "", ...dest })
  return {
    start: departure,
    arrival: departure + leg.duration,
    nextStart: null,
    legs: [leg],
  }
}

async function loadNetwork(useBajs: boolean): Promise<Network> {
  const live = waitForLive()
  let graph = await getGraph(serviceDate())
  if (graph.patterns.length === 0) {
    // The feed has run out: use the day the reach map falls back to.
    graph = await getGraph(await engineServiceDate())
  }
  let stations: Array<BajsStation> = []
  if (useBajs) {
    try {
      stations = (await getBajsData()).stations.filter((s) => s.isInstalled)
    } catch (error) {
      console.error("BAJS routing data unavailable:", error)
    }
  }
  await live
  return { graph, stations, rtData: getRealtimeData(), now: secondsOfDay() }
}

/** Counts from whole minute to whole minute, so that the two clock times and
 * the length the page shows agree. */
function summarize({ start, arrival, legs }: TimedTrip): Itinerary {
  const leave = Math.floor(start / 60) * 60
  const arrive = Math.ceil(arrival / 60) * 60
  const distance = (mode: string) =>
    legs
      .filter((leg) => leg.mode === mode)
      .reduce((sum, leg) => sum + leg.distance, 0)
  const rides = legs.filter((leg) => leg.mode !== "WALK" && leg.mode !== "BIKE")
  return {
    startTime: zagrebTimeToday("0:00").getTime() + leave * 1000,
    duration: arrive - leave,
    walkDistance: distance("WALK"),
    bikeDistance: distance("BIKE"),
    transfers: Math.max(0, rides.length - 1),
    legs,
  }
}

/** The best way between two points today, or null when there is none. */
export async function planDirections(
  query: DirectionsQuery
): Promise<Itinerary | null> {
  const vehicle = byVehicle(query, await loadNetwork(query.useBajs))
  const walk = onFoot(query)
  if (!walk || !vehicle) {
    const only = walk ?? vehicle
    return only && summarize(only)
  }
  const length = walk.arrival - walk.start
  const tooLong = Math.max(0, length - EASY_WALK_SECONDS)
  return summarize(walk.arrival + tooLong <= vehicle.arrival ? walk : vehicle)
}
