import { responseJson } from "./json"
import { snapToStreet, walksFrom } from "./street-path"
import type { StreetSnap } from "./street-path"
import { suspensionsOf } from "./suspensions"
import { noticeOn, passesBy, suspensionOn } from "./suspension-rules"
import type { TransitMode } from "./transit"
import { getWalkGraph } from "./walk-graph"

const OTP_URL = process.env.OTP_URL || "http://localhost:8080"
/** Longest walk between two vehicles, along the streets. */
const TRANSFER_WALK_SECONDS = 360

export interface PatternData {
  /** Indices into the graph's stops, in travel order. */
  stopIndices: Array<number>
  mode: TransitMode
  route: string
  /** Sorted by departure from the first stop. */
  trips: Array<Trip>
  /** Seconds the slowest trip takes from the first stop to the last. */
  longestRun: number
}

/** One run of a vehicle. Times are per stop, in seconds from midnight of the
 * graph's date: below 0 the evening before, from 86400 on the day after. */
export interface Trip {
  id: string
  arrivals: Array<number>
  departures: Array<number>
  /** Whether ZET's notice in force has the line skip each stop. */
  skipped?: Array<boolean>
}

interface StopNode {
  lat: number
  lon: number
  name: string
  idx: number
  /** Where its street walks start; null when no street is near. */
  street: StreetSnap | null
  patterns: Array<{ patternIdx: number; stopIdx: number }>
  /** Stops within a transfer walk, with the seconds it takes. */
  nearbyStops: Array<{ idx: number; seconds: number }>
}

export interface TransitGraph {
  patterns: Array<PatternData>
  stops: Array<StopNode>
}

/** The slice of OTP's GraphQL `patterns` payload that fetchOtpPatterns asks for. */
interface OtpTrip {
  gtfsId: string | null
  stoptimes: Array<{
    scheduledArrival: number | null
    scheduledDeparture: number | null
  }> | null
}

interface OtpPattern {
  route: {
    mode: TransitMode | null
    shortName: string | null
    longName: string | null
  } | null
  stops: Array<{ name: string | null; lat: number; lon: number }>
  dayBefore: Array<OtpTrip> | null
  day: Array<OtpTrip> | null
  dayAfter: Array<OtpTrip> | null
}

const DAY_SECONDS = 86_400
/** The service days whose trips can run on a calendar day. ZET keeps the trips
 * after midnight (24:00 to 29:59) under the day before, and a late search needs
 * the first departures of the next morning. */
const SERVICE_DAYS = [
  { field: "dayBefore", offset: -1 },
  { field: "day", offset: 0 },
  { field: "dayAfter", offset: 1 },
] as const

let cached: { date: string; graph: Promise<TransitGraph> } | null = null

/** The transit graph for a calendar day in Zagreb, "YYYY-MM-DD". */
export function getGraph(date: string): Promise<TransitGraph> {
  if (cached?.date !== date) {
    const graph = buildGraph(date)
    cached = { date, graph }
    graph.catch(() => {
      if (cached?.graph === graph) {
        cached = null
      }
    })
  }
  return cached.graph
}

function addDays(date: string, days: number): string {
  const day = Date.parse(`${date}T00:00:00Z`) + days * DAY_SECONDS * 1000
  return new Date(day).toISOString().slice(0, 10)
}

function extractPatternStops(
  p: OtpPattern,
  patternIdx: number,
  stops: Map<string, StopNode>
): Array<number> {
  return p.stops.map((s, stopIdx) => {
    const key = `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`
    let stop = stops.get(key)
    if (!stop) {
      stop = {
        lat: s.lat,
        lon: s.lon,
        name: s.name ?? "",
        idx: stops.size,
        street: snapToStreet(getWalkGraph(), s),
        patterns: [],
        nearbyStops: [],
      }
      stops.set(key, stop)
    }
    stop.patterns.push({ patternIdx, stopIdx })
    return stop.idx
  })
}

/** Every trip of a pattern that runs on the calendar day or the next morning. */
function collectTrips(p: OtpPattern, date: string): Array<Trip> {
  const suspensions = suspensionsOf(p.route?.shortName ?? "")
  const end = p.stops[p.stops.length - 1].name ?? ""
  const trips: Array<Trip> = []
  for (const { field, offset } of SERVICE_DAYS) {
    if (suspensionOn(suspensions, addDays(date, offset))) {
      continue
    }
    const notice = noticeOn(suspensions, addDays(date, offset))
    const skipped =
      notice && p.stops.map((s) => passesBy(notice, s.name ?? "", end))
    const shift = offset * DAY_SECONDS
    for (const { gtfsId, stoptimes } of p[field] ?? []) {
      const arrivals: Array<number> = []
      const departures: Array<number> = []
      for (const st of stoptimes ?? []) {
        const departure = st.scheduledDeparture ?? st.scheduledArrival
        if (departure !== null) {
          departures.push(departure + shift)
          arrivals.push((st.scheduledArrival ?? departure) + shift)
        }
      }
      // A trip missing a time cannot be matched to the pattern's stops.
      if (
        departures.length === p.stops.length &&
        departures[departures.length - 1] >= 0
      ) {
        const id = (gtfsId ?? "").replace(/^[^:]*:/u, "")
        trips.push({ id, arrivals, departures, skipped })
      }
    }
  }
  return trips.toSorted((a, b) => a.departures[0] - b.departures[0])
}

/** Links every stop to the stops a rider can walk to when changing, along the
 * streets, so the far side of a river or a motorway is as far as it really is. */
function linkNearbyStops(stops: Array<StopNode>) {
  for (const stop of stops) {
    const near = walksFrom(getWalkGraph(), stop, TRANSFER_WALK_SECONDS, stops)
    near.delete(stop.idx)
    stop.nearbyStops = [...near].map(([idx, seconds]) => ({ idx, seconds }))
  }
}

async function fetchOtpPatterns(date: string): Promise<Array<OtpPattern>> {
  const trips = SERVICE_DAYS.map(
    ({ field, offset }) =>
      `${field}: tripsForDate(serviceDate: "${addDays(date, offset)}") { gtfsId stoptimes { scheduledArrival scheduledDeparture } }`
  ).join(" ")
  const res = await fetch(`${OTP_URL}/otp/gtfs/v1`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `{ patterns { route { mode shortName longName } stops { name lat lon } ${trips} } }`,
    }),
    signal: AbortSignal.timeout(30_000),
  })

  if (!res.ok) {
    throw new Error(`OTP pattern fetch failed: ${res.status}`)
  }

  const json = await responseJson<{
    data?: { patterns?: Array<OtpPattern> | null } | null
  }>(res)
  if (!json.data?.patterns) {
    throw new Error("OTP returned no pattern data")
  }

  return json.data.patterns
}

async function buildGraph(date: string): Promise<TransitGraph> {
  const patterns: Array<PatternData> = []
  const stops = new Map<string, StopNode>()

  for (const p of await fetchOtpPatterns(date)) {
    const trips = p.stops.length < 2 ? [] : collectTrips(p, date)
    if (trips.length === 0) {
      continue
    }
    const mode =
      p.route?.shortName === "35" &&
      p.route.longName?.includes("Hrelić") === true
        ? "TRAM"
        : (p.route?.mode ?? "BUS")
    patterns.push({
      stopIndices: extractPatternStops(p, patterns.length, stops),
      mode,
      route:
        [p.route?.shortName, p.route?.longName].find(
          (n) => n !== null && n !== undefined && n !== ""
        ) ?? "",
      trips,
      longestRun: Math.max(
        ...trips.map(
          (t) => t.departures[t.departures.length - 1] - t.departures[0]
        )
      ),
    })
  }

  const stopList = [...stops.values()]
  linkNearbyStops(stopList)
  return { patterns, stops: stopList }
}
