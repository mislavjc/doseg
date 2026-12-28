import type { BajsStation } from "./bajs"
import { getStopDelay } from "./gtfs-rt"
import type { TripRT } from "./gtfs-rt"
import { decodePolyline } from "./polyline"
import { KM_PER_DEG_LAT, fastDistKm } from "./geo"
import { responseJson } from "./json"
import { noticeOn, passesBy, suspensionOn, suspensionsOf } from "./suspensions"
import { modeSpeed } from "./transit"
import type { TransitMode } from "./transit"

const OTP_URL = process.env.OTP_URL || "http://localhost:8080"
const MAX_WAIT = 60 * 60
/** Bounds on the applied RT adjustment (delay at alight minus delay at
 * boarding). The adjustment is relative, so legitimate values are small even
 * for badly delayed trips; clamping keeps a single garbage RT entry from
 * teleporting or stranding an entire pattern. Mirrors RT_ADJUSTMENT_MIN/MAX
 * in transit/src/isochrone_server.rs. */
const RT_ADJUSTMENT_MIN = -300
const RT_ADJUSTMENT_MAX = 900

function clampRtAdjustment(adjustment: number): number {
  return Math.min(RT_ADJUSTMENT_MAX, Math.max(RT_ADJUSTMENT_MIN, adjustment))
}

/** km/h */
export const WALK_SPEED = 5
const WALK_MAX_KM = 1.2
const TRANSFER_MAX_KM = 0.3
const BAJS_TRANSFER_MAX_KM = 0.35
const BAJS_BIKE_MAX_KM = 6
/** km/h */
export const BAJS_SPEED = 14
export const BAJS_PICKUP_SECONDS = 60
export const BAJS_DROPOFF_SECONDS = 30
/** 2-minute penalty for line changes. */
const TRANSFER_PENALTY = 120

export interface PatternData {
  geometry: Array<[number, number]>
  stopKeys: Array<string>
  /** Numeric indices parallel to stopKeys (for integer-indexed Dijkstra). */
  stopIndices: Array<number>
  mode: TransitMode
  route: string
  /** Sorted departure seconds from first stop. */
  departures: Array<number>
  /** GTFS trip IDs, parallel to departures. */
  tripIds: Array<string>
  /** Cumulative travel seconds from first stop to each stop. */
  stopOffsets: Array<number>
  /** Whether ZET's notice in force has the line skip each stop. */
  skipped?: Array<boolean>
}

interface NearbyStop {
  key: string
  distKm: number
}

interface StopNode {
  lat: number
  lon: number
  key: string
  name: string
  /** Numeric index for integer-indexed Dijkstra. */
  idx: number
  patterns: Array<{ patternIdx: number; stopIdx: number }>
  nearbyStops: Array<NearbyStop>
  nearbyStopIndices: Array<{ idx: number; distKm: number }>
}

export interface TransitGraph {
  patterns: Array<PatternData>
  stops: Map<string, StopNode>
  stopCount: number
  stopArray: Array<StopNode>
  /** key → numeric index */
  stopIndex: Map<string, number>
}

export interface Predecessor {
  fromKey: string
  kind: "WALK" | "TRANSIT" | "BIKE"
  patternIdx?: number
  boardIdx?: number
  alightIdx?: number
}

/** The slice of OTP's GraphQL `patterns` payload that fetchOtpPatterns asks for. */
interface OtpTrip {
  gtfsId: string | null
  stoptimes: Array<{ scheduledDeparture: number | null }> | null
}

interface OtpPattern {
  route: {
    mode: TransitMode | null
    shortName: string | null
    longName: string | null
  } | null
  patternGeometry: { points: string | null } | null
  stops: Array<{ name: string | null; lat: number; lon: number }>
  trips?: Array<OtpTrip> | null
  tripsForDate?: Array<OtpTrip> | null
}

interface ComputeTravelTimesOptions {
  timeCap?: number
  bajsStations?: ReadonlyArray<BajsStation>
}

let cachedGraph: TransitGraph | null = null
let cachedGraphDate: string | undefined
let graphPromise: Promise<TransitGraph> | null = null

/**
 * Build or return a cached transit graph from OTP.
 * @param serviceDate Optional GTFS service date (YYYY-MM-DD) to filter trips.
 *   When provided, only trips active on that date are included, giving correct
 *   weekday vs weekend schedules. When omitted, all trips are returned (legacy behavior).
 */
export function getGraph(serviceDate?: string): Promise<TransitGraph> {
  if (cachedGraph && cachedGraphDate === serviceDate) {
    return Promise.resolve(cachedGraph)
  }
  if (!graphPromise || cachedGraphDate !== serviceDate) {
    cachedGraphDate = serviceDate
    graphPromise = buildGraph(serviceDate).catch((error: unknown) => {
      graphPromise = null
      throw error
    })
  }
  return graphPromise
}

function extractPatternStopKeys(
  p: OtpPattern,
  patternIdx: number,
  stops: Map<string, StopNode>
): Array<string> {
  const stopKeys: Array<string> = []
  for (let stopIdx = 0; stopIdx < p.stops.length; stopIdx++) {
    const s = p.stops[stopIdx]
    const key = `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`
    stopKeys.push(key)

    let stop = stops.get(key)
    if (!stop) {
      stop = {
        lat: s.lat,
        lon: s.lon,
        key,
        name: s.name ?? "",
        idx: -1,
        patterns: [],
        nearbyStops: [],
        nearbyStopIndices: [],
      }
      stops.set(key, stop)
    }
    stop.patterns.push({ patternIdx, stopIdx })
  }
  return stopKeys
}

function extractTripDepartures(p: OtpPattern) {
  const trips = p.tripsForDate ?? p.trips ?? []
  const tripDeps: Array<{ dep: number; tripId: string }> = []
  for (const trip of trips) {
    const st = trip.stoptimes?.[0]
    if (
      st?.scheduledDeparture !== null &&
      st?.scheduledDeparture !== undefined
    ) {
      const rawId = (trip.gtfsId ?? "").replace(/^[^:]*:/u, "")
      tripDeps.push({ dep: st.scheduledDeparture, tripId: rawId })
    }
  }
  tripDeps.sort((a, b) => a.dep - b.dep)
  return {
    departures: tripDeps.map((td) => td.dep),
    tripIds: tripDeps.map((td) => td.tripId),
  }
}

function computeStopOffsets(p: OtpPattern, mode: TransitMode): Array<number> {
  const nStops = p.stops.length
  const speed = modeSpeed(mode)
  const stopOffsets = [0]
  const trips = p.tripsForDate ?? p.trips ?? []

  const offsetSamples: Array<Array<number>> = Array.from(
    { length: nStops },
    () => []
  )
  const sampleCount = Math.min(5, trips.length)
  const tripSample =
    sampleCount === trips.length
      ? trips
      : Array.from(
          { length: sampleCount },
          (_, i) => trips[Math.floor((i * trips.length) / sampleCount)]
        )
  for (const trip of tripSample) {
    const st = trip.stoptimes
    if (!st || st.length !== nStops) {
      continue
    }
    const base = st[0]?.scheduledDeparture
    if (base === null || base === undefined) {
      continue
    }
    for (let si = 1; si < nStops; si++) {
      const dep = st[si]?.scheduledDeparture
      if (dep !== null && dep !== undefined) {
        const offset = dep - base
        if (offset >= 0) {
          offsetSamples[si].push(offset)
        }
      }
    }
  }

  for (let i = 1; i < nStops; i++) {
    const samples = offsetSamples[i]
    if (samples.length > 0) {
      samples.sort((a, b) => a - b)
      const mid = Math.floor(samples.length / 2)
      stopOffsets.push(
        samples.length % 2 === 1
          ? samples[mid]
          : (samples[mid - 1] + samples[mid]) / 2
      )
    } else {
      const prev = p.stops[i - 1]
      const curr = p.stops[i]
      const d = fastDistKm(prev.lat, prev.lon, curr.lat, curr.lon)
      stopOffsets.push(stopOffsets[i - 1] + (d / speed) * 3600)
    }
  }

  return stopOffsets
}

/** The 3x3 block of grid cells around a stop, dx-major. */
const NEIGHBOR_CELLS = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dy) => [dx, dy])
)

function computeNearbyStops(stops: Map<string, StopNode>) {
  const cellSize = TRANSFER_MAX_KM / KM_PER_DEG_LAT
  const grid = new Map<string, Array<StopNode>>()

  for (const stop of stops.values()) {
    const cx = Math.floor(stop.lon / cellSize)
    const cy = Math.floor(stop.lat / cellSize)
    const cellKey = `${cx},${cy}`
    let cell = grid.get(cellKey)
    if (!cell) {
      cell = []
      grid.set(cellKey, cell)
    }
    cell.push(stop)
  }

  for (const stop of stops.values()) {
    const cx = Math.floor(stop.lon / cellSize)
    const cy = Math.floor(stop.lat / cellSize)

    for (const [dx, dy] of NEIGHBOR_CELLS) {
      const neighbors = grid.get(`${cx + dx},${cy + dy}`)
      if (!neighbors) {
        continue
      }
      for (const other of neighbors) {
        if (other.key === stop.key) {
          continue
        }
        const d = fastDistKm(stop.lat, stop.lon, other.lat, other.lon)
        if (d <= TRANSFER_MAX_KM) {
          stop.nearbyStops.push({ key: other.key, distKm: d })
        }
      }
    }
  }
}

function buildStopIndex(
  stops: Map<string, StopNode>,
  patterns: Array<PatternData>
) {
  const stopArray = [...stops.values()]
  const stopIndex = new Map<string, number>()
  for (let i = 0; i < stopArray.length; i++) {
    stopArray[i].idx = i
    stopIndex.set(stopArray[i].key, i)
  }

  const indexOfKey = (key: string) => {
    const idx = stopIndex.get(key)
    if (idx === undefined) {
      throw new Error(`Unknown stop key ${key}`)
    }
    return idx
  }

  for (const pattern of patterns) {
    pattern.stopIndices = pattern.stopKeys.map(indexOfKey)
  }

  for (const stop of stops.values()) {
    stop.nearbyStopIndices = stop.nearbyStops.map((n) => ({
      idx: indexOfKey(n.key),
      distKm: n.distKm,
    }))
  }

  return { stopArray, stopIndex }
}

async function fetchOtpPatterns(
  serviceDate?: string
): Promise<Array<OtpPattern>> {
  const tripsField = serviceDate
    ? `tripsForDate(serviceDate: "${serviceDate}") { gtfsId stoptimes { scheduledDeparture } }`
    : `trips { gtfsId stoptimes { scheduledDeparture } }`
  const res = await fetch(`${OTP_URL}/otp/gtfs/v1`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `{ patterns { route { mode shortName longName } patternGeometry { points } stops { name lat lon } ${tripsField} } }`,
    }),
    signal: AbortSignal.timeout(15_000),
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

async function buildGraph(serviceDate?: string): Promise<TransitGraph> {
  const rawPatterns = await fetchOtpPatterns(serviceDate)

  const patterns: Array<PatternData> = []
  const stops = new Map<string, StopNode>()

  for (const p of rawPatterns) {
    const points = p.patternGeometry?.points
    const suspensions = suspensionsOf(p.route?.shortName ?? "")
    const suspended =
      suspensionOn(suspensions, serviceDate ?? null) !== undefined
    if (!points || p.stops.length < 2 || suspended) {
      continue
    }

    const patternIdx = patterns.length
    const stopKeys = extractPatternStopKeys(p, patternIdx, stops)
    const notice = noticeOn(suspensions, serviceDate ?? null)
    const end = p.stops[p.stops.length - 1].name ?? ""
    const { departures, tripIds } = extractTripDepartures(p)
    const mode =
      p.route?.shortName === "35" &&
      p.route.longName?.includes("Hrelić") === true
        ? "TRAM"
        : (p.route?.mode ?? "BUS")
    const stopOffsets = computeStopOffsets(p, mode)

    patterns.push({
      geometry: decodePolyline(points),
      stopKeys,
      stopIndices: [],
      mode,
      route:
        [p.route?.shortName, p.route?.longName].find(
          (n) => n !== null && n !== undefined && n !== ""
        ) ?? "",
      departures,
      tripIds,
      stopOffsets,
      ...(notice && {
        skipped: p.stops.map((s) => passesBy(notice, s.name ?? "", end)),
      }),
    })
  }

  computeNearbyStops(stops)
  const { stopArray, stopIndex } = buildStopIndex(stops, patterns)

  cachedGraph = {
    patterns,
    stops,
    stopCount: stopArray.length,
    stopArray,
    stopIndex,
  }
  return cachedGraph
}

/** Binary search for the first departure index reaching this stop at or after
 * clockTime, or -1 if the service day is over. */
function nextDepartureIndex(
  departures: Array<number>,
  stopOffset: number,
  clockTime: number
): number {
  if (departures.length === 0) {
    return -1
  }

  // A trip departing first stop at time D passes this stop at D + stopOffset.
  // We need D + stopOffset >= clockTime, i.e., D >= clockTime - stopOffset.
  const target = clockTime - stopOffset

  let lo = 0
  let hi = departures.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (departures[mid] < target) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }

  return lo >= departures.length ? -1 : lo
}

/** A rider times their departure from home to the first vehicle, arriving at
 * the stop a couple of minutes early — so the first boarding costs at most
 * this access buffer, regardless of the line's headway. Mirrors
 * FIRST_BOARDING_WAIT in transit/src/isochrone_server.rs. */
const FIRST_BOARDING_WAIT = 120

/**
 * Wait for the FIRST boarding of a journey: the exact next-departure wait,
 * capped by the access buffer (the rider re-times their departure rather
 * than stand at the stop). Null when the line has no departure within
 * MAX_WAIT — a line that isn't running can't be timed.
 * Mirrors get_first_wait in transit/src/isochrone_server.rs.
 */
function getFirstWait(
  departures: Array<number>,
  stopOffset: number,
  clockTime: number
): { waitSeconds: number; tripIndex: number } | null {
  const lo = nextDepartureIndex(departures, stopOffset, clockTime)
  if (lo < 0) {
    return null
  }
  const wait = departures[lo] + stopOffset - clockTime
  return wait <= MAX_WAIT
    ? { waitSeconds: Math.min(wait, FIRST_BOARDING_WAIT), tripIndex: lo }
    : null
}

/**
 * Expected boarding wait (headway/2 around the clock time) plus the index of
 * the next departing trip (kept for the GTFS-RT delay lookup). Used for
 * TRANSFER boardings, where the graph's minute precision is fake (median
 * stop offsets, no connection buffer) and exact waits turn that noise into
 * phase-lucky fake connections.
 *
 * Mirrors get_expected_wait in transit/src/isochrone_server.rs — the route
 * panel and the isochrone paint must share this model, or clicking at the
 * painted 30-minute edge shows a panel time far from 30.
 */
function getExpectedWait(
  departures: Array<number>,
  stopOffset: number,
  clockTime: number
): { waitSeconds: number; tripIndex: number } | null {
  const lo = nextDepartureIndex(departures, stopOffset, clockTime)
  if (lo < 0) {
    return null
  }

  const headway =
    lo > 0
      ? departures[lo] - departures[lo - 1]
      : lo + 1 < departures.length
        ? departures[lo + 1] - departures[lo]
        : 3600
  const wait = Math.min(Math.min(headway, 1800) / 2, MAX_WAIT)
  return { waitSeconds: wait, tripIndex: lo }
}

export function computeTransitLegDuration(
  pattern: PatternData,
  boardIdx: number,
  alightIdx: number,
  departureTime: number,
  arrivalSeconds: number,
  rtData: Map<string, TripRT>,
  firstBoarding: boolean
): { durationSeconds: number; delaySeconds?: number } | null {
  const clockTime = departureTime + arrivalSeconds
  const result = firstBoarding
    ? getFirstWait(pattern.departures, pattern.stopOffsets[boardIdx], clockTime)
    : getExpectedWait(
        pattern.departures,
        pattern.stopOffsets[boardIdx],
        clockTime
      )

  // The search already validated this boarding; if the reconstructed clock
  // drifted past the pattern's last departure (street-path walk legs are
  // longer than the search's straight-line estimates), fall back to the
  // schedule-only ride time instead of discarding the whole itinerary.
  const rideSeconds =
    pattern.stopOffsets[alightIdx] - pattern.stopOffsets[boardIdx]
  if (result === null) {
    return { durationSeconds: Math.round(rideSeconds) }
  }

  const tripRT = findTripRT(rtData, pattern.tripIds, result.tripIndex)
  const durationSeconds = result.waitSeconds + rideSeconds
  if (!tripRT) {
    return { durationSeconds: Math.round(durationSeconds) }
  }

  const boardDelay = getStopDelay(tripRT, boardIdx)
  const delaySeconds = getStopDelay(tripRT, alightIdx)
  return {
    durationSeconds: Math.round(
      Math.max(
        result.waitSeconds,
        durationSeconds + clampRtAdjustment(delaySeconds - boardDelay)
      )
    ),
    delaySeconds,
  }
}

function findTripRT(
  rtData: Map<string, TripRT>,
  tripIds: Array<string>,
  tripIndex: number
): TripRT | undefined {
  for (let ti = tripIndex; ti >= Math.max(0, tripIndex - 3); ti--) {
    const rt = rtData.get(tripIds[ti])
    if (rt) {
      return rt
    }
  }
  return undefined
}

// Predecessor kind encoding for typed-array storage
const PRED_NONE = 0
const PRED_WALK = 1
const PRED_TRANSIT = 2
const PRED_BIKE = 3
const PRED_KIND_NAMES = ["WALK", "WALK", "TRANSIT", "BIKE"] as const

function nodeKey(
  idx: number,
  stopCount: number,
  stopArray: Array<StopNode>,
  bajsAdj: IndexedBajsAdjacency | null
): string | null {
  if (idx < 0) {
    return null
  }
  if (idx < stopCount) {
    return stopArray[idx].key
  }
  if (bajsAdj && idx - stopCount < bajsAdj.bajsCount) {
    return bajsAdj.stations[idx - stopCount].key
  }
  return null
}

function collectRoutingResults(
  best: Float64Array,
  delayArr: Float64Array,
  predFrom: Int32Array,
  predKind: Uint8Array,
  predPattern: Int32Array,
  predBoard: Int32Array,
  predAlight: Int32Array,
  totalNodes: number,
  stopCount: number,
  stopArray: Array<StopNode>,
  bajsAdj: IndexedBajsAdjacency | null
) {
  const times = new Map<string, number>()
  const preds = new Map<string, Predecessor>()
  const delays = new Map<string, number>()

  for (let i = 0; i < totalNodes; i++) {
    if (best[i] >= Infinity) {
      continue
    }
    const key = nodeKey(i, stopCount, stopArray, bajsAdj)
    if (!key) {
      continue
    }

    times.set(key, best[i])

    if (predKind[i] !== PRED_NONE) {
      const fromKey = nodeKey(predFrom[i], stopCount, stopArray, bajsAdj)
      if (fromKey) {
        const pred: Predecessor = {
          fromKey,
          kind: PRED_KIND_NAMES[predKind[i]],
        }
        if (predKind[i] === PRED_TRANSIT) {
          pred.patternIdx = predPattern[i]
          pred.boardIdx = predBoard[i]
          pred.alightIdx = predAlight[i]
        }
        preds.set(key, pred)
      }
    }

    if (delayArr[i] !== 0) {
      delays.set(key, delayArr[i])
    }
  }

  return { times, preds, delays }
}

interface DijkstraState {
  best: Float64Array
  delayArr: Float64Array
  predFrom: Int32Array
  predKind: Uint8Array
  predPattern: Int32Array
  predBoard: Int32Array
  predAlight: Int32Array
  h: FlatHeap
}

function relaxWalk(
  s: DijkstraState,
  destIdx: number,
  time: number,
  fromIdx: number
) {
  if (time < s.best[destIdx]) {
    s.best[destIdx] = time
    s.predFrom[destIdx] = fromIdx
    s.predKind[destIdx] = PRED_WALK
    flatHeapPush(s.h, time, destIdx)
  }
}

function expandTransitStop(
  s: DijkstraState,
  stop: StopNode,
  nodeIdx: number,
  time: number,
  departureTime: number,
  graph: TransitGraph,
  rtData: Map<string, TripRT>,
  bajsAdj: IndexedBajsAdjacency | null,
  seedTimes: Float64Array
) {
  const isSameStopTransfer = s.predKind[nodeIdx] === PRED_TRANSIT
  const firstBoarding = time >= seedTimes[nodeIdx] - 1e-6
  for (const { patternIdx, stopIdx } of stop.patterns) {
    const pattern = graph.patterns[patternIdx]
    if (
      (isSameStopTransfer && s.predPattern[nodeIdx] === patternIdx) ||
      pattern.skipped?.[stopIdx]
    ) {
      continue
    }

    const result = firstBoarding
      ? getFirstWait(
          pattern.departures,
          pattern.stopOffsets[stopIdx],
          departureTime + time
        )
      : getExpectedWait(
          pattern.departures,
          pattern.stopOffsets[stopIdx],
          departureTime + time
        )
    if (result === null) {
      continue
    }

    const boardTime =
      time + result.waitSeconds + (isSameStopTransfer ? TRANSFER_PENALTY : 0)
    const boardOffset = pattern.stopOffsets[stopIdx]
    const tripRT = findTripRT(rtData, pattern.tripIds, result.tripIndex)
    const boardDelay = tripRT ? getStopDelay(tripRT, stopIdx) : 0

    for (let i = stopIdx + 1; i < pattern.stopIndices.length; i++) {
      if (pattern.skipped?.[i]) {
        continue
      }
      const alightDelay = tripRT ? getStopDelay(tripRT, i) : 0
      let travelTime = boardTime + (pattern.stopOffsets[i] - boardOffset)
      if (tripRT) {
        // Clamped, and never earlier than the boarding itself.
        travelTime = Math.max(
          boardTime,
          travelTime + clampRtAdjustment(alightDelay - boardDelay)
        )
      }

      const destIdx = pattern.stopIndices[i]
      if (travelTime < s.best[destIdx]) {
        s.best[destIdx] = travelTime
        s.predFrom[destIdx] = nodeIdx
        s.predKind[destIdx] = PRED_TRANSIT
        s.predPattern[destIdx] = patternIdx
        s.predBoard[destIdx] = stopIdx
        s.predAlight[destIdx] = i
        if (tripRT) {
          s.delayArr[destIdx] = alightDelay
        }
        flatHeapPush(s.h, travelTime, destIdx)
      }
    }
  }

  for (const { idx: nearbyIdx, distKm } of stop.nearbyStopIndices) {
    relaxWalk(
      s,
      nearbyIdx,
      time + (distKm / WALK_SPEED) * 3600 + TRANSFER_PENALTY,
      nodeIdx
    )
  }

  if (bajsAdj) {
    const links = bajsAdj.stopToStationLinks[nodeIdx]
    if (links) {
      for (const { idx: stationIdx, distKm } of links) {
        relaxWalk(
          s,
          stationIdx,
          time + (distKm / WALK_SPEED) * 3600 + TRANSFER_PENALTY,
          nodeIdx
        )
      }
    }
  }
}

function expandBajsStation(
  s: DijkstraState,
  bi: number,
  nodeIdx: number,
  time: number,
  bajsAdj: IndexedBajsAdjacency
) {
  for (const { idx: stopIdx, distKm } of bajsAdj.stationToStopLinks[bi]) {
    relaxWalk(s, stopIdx, time + (distKm / WALK_SPEED) * 3600, nodeIdx)
  }

  const station = bajsAdj.stations[bi]
  if (station.isRenting && station.bikesAvailable > 0) {
    for (const { idx: targetIdx, distKm } of bajsAdj.stationBikeLinks[bi]) {
      const bikeTime =
        time +
        BAJS_PICKUP_SECONDS +
        BAJS_DROPOFF_SECONDS +
        (distKm / BAJS_SPEED) * 3600
      if (bikeTime < s.best[targetIdx]) {
        s.best[targetIdx] = bikeTime
        s.predFrom[targetIdx] = nodeIdx
        s.predKind[targetIdx] = PRED_BIKE
        flatHeapPush(s.h, bikeTime, targetIdx)
      }
    }
  }
}

/**
 * Run the interactive reachability search from an origin point.
 * Uses integer-indexed Float64Array + flat heap for performance.
 */
export function computeTravelTimes(
  graph: TransitGraph,
  originLat: number,
  originLon: number,
  departureTime: number,
  rtData: Map<string, TripRT>,
  options: ComputeTravelTimesOptions = {}
): {
  times: Map<string, number>
  preds: Map<string, Predecessor>
  delays: Map<string, number>
} {
  const timeCap = options.timeCap ?? Infinity
  const { stopArray, stopCount } = graph
  const { bajsStations } = options
  const bajsAdj =
    bajsStations !== undefined && bajsStations.length > 0
      ? buildBajsAdjacencyIndexed(graph, bajsStations)
      : null
  const totalNodes = stopCount + (bajsAdj?.bajsCount ?? 0)

  const s: DijkstraState = {
    best: new Float64Array(totalNodes).fill(Infinity),
    delayArr: new Float64Array(totalNodes),
    predFrom: new Int32Array(totalNodes),
    predKind: new Uint8Array(totalNodes),
    predPattern: new Int32Array(totalNodes),
    predBoard: new Int32Array(totalNodes),
    predAlight: new Int32Array(totalNodes),
    h: { hT: [], hN: [], hSize: 0 },
  }

  seedTravelTimes(
    originLat,
    originLon,
    stopArray,
    stopCount,
    bajsAdj,
    s.best,
    s.h
  )

  // Walk-only seed snapshot: a stop popped at exactly its seed time is still
  // in the "walked here from the origin" state, so boarding there is the
  // journey's first (exact timetable wait); anything below the seed came via
  // transit and boards as a transfer (expected wait). Mirrors the Rust engine.
  const seedTimes = s.best.slice()

  while (s.h.hSize > 0) {
    const { time, nodeIdx } = flatHeapPop(s.h)
    if (time > timeCap) {
      break
    }
    if (time > s.best[nodeIdx]) {
      continue
    }

    if (nodeIdx < stopCount) {
      expandTransitStop(
        s,
        stopArray[nodeIdx],
        nodeIdx,
        time,
        departureTime,
        graph,
        rtData,
        bajsAdj,
        seedTimes
      )
    } else if (bajsAdj) {
      expandBajsStation(s, nodeIdx - stopCount, nodeIdx, time, bajsAdj)
    }
  }

  return collectRoutingResults(
    s.best,
    s.delayArr,
    s.predFrom,
    s.predKind,
    s.predPattern,
    s.predBoard,
    s.predAlight,
    totalNodes,
    stopCount,
    stopArray,
    bajsAdj
  )
}

function seedTravelTimes(
  originLat: number,
  originLon: number,
  stopArray: Array<StopNode>,
  stopCount: number,
  bajsAdj: IndexedBajsAdjacency | null,
  best: Float64Array,
  h: FlatHeap
) {
  for (let si = 0; si < stopCount; si++) {
    const stop = stopArray[si]
    const d = fastDistKm(originLat, originLon, stop.lat, stop.lon)
    if (d <= WALK_MAX_KM) {
      const walkTime = (d / WALK_SPEED) * 3600
      best[si] = walkTime
      flatHeapPush(h, walkTime, si)
    }
  }

  if (bajsAdj) {
    for (let bi = 0; bi < bajsAdj.bajsCount; bi++) {
      const station = bajsAdj.stations[bi]
      if (!station.isRenting || station.bikesAvailable <= 0) {
        continue
      }
      const distKm = fastDistKm(originLat, originLon, station.lat, station.lon)
      if (distKm > WALK_MAX_KM) {
        continue
      }
      const walkTime = (distKm / WALK_SPEED) * 3600
      const idx = stopCount + bi
      if (walkTime < best[idx]) {
        best[idx] = walkTime
        flatHeapPush(h, walkTime, idx)
      }
    }
  }
}

// --- Indexed BAJS adjacency ---

interface IndexedLink {
  idx: number
  distKm: number
}

interface IndexedBajsAdjacency {
  bajsCount: number
  stations: Array<BajsStation>
  /** stopIdx → BAJS dijkstra indices */
  stopToStationLinks: Array<Array<IndexedLink> | undefined>
  /** bajs local idx → stop indices */
  stationToStopLinks: Array<Array<IndexedLink>>
  /** bajs local idx → BAJS dijkstra indices */
  stationBikeLinks: Array<Array<IndexedLink>>
}

let cachedIndexedBajsAdj: {
  graph: TransitGraph
  stations: ReadonlyArray<BajsStation>
  adjacency: IndexedBajsAdjacency
} | null = null

function buildIndexedStopStationLinks(
  stopArray: Array<StopNode>,
  stopCount: number,
  activeStations: Array<BajsStation>,
  bajsCount: number
) {
  const stopToStationLinks = Array.from<Array<IndexedLink> | undefined>({
    length: stopCount,
  })
  const stationToStopLinks: Array<Array<IndexedLink>> = Array.from(
    { length: bajsCount },
    () => []
  )

  for (let si = 0; si < stopCount; si++) {
    const stop = stopArray[si]
    let links: Array<IndexedLink> | undefined

    for (let bi = 0; bi < bajsCount; bi++) {
      const station = activeStations[bi]
      const distKm = fastDistKm(stop.lat, stop.lon, station.lat, station.lon)
      if (distKm > BAJS_TRANSFER_MAX_KM) {
        continue
      }

      links ??= []
      links.push({ idx: stopCount + bi, distKm })
      stationToStopLinks[bi].push({ idx: si, distKm })
    }

    if (links) {
      stopToStationLinks[si] = links
    }
  }

  return { stopToStationLinks, stationToStopLinks }
}

function buildIndexedBikeLinks(
  activeStations: Array<BajsStation>,
  bajsCount: number,
  stopCount: number
): Array<Array<IndexedLink>> {
  const stationBikeLinks: Array<Array<IndexedLink>> = Array.from(
    { length: bajsCount },
    () => []
  )

  for (let i = 0; i < bajsCount; i++) {
    const from = activeStations[i]
    for (let j = i + 1; j < bajsCount; j++) {
      const to = activeStations[j]
      const distKm = fastDistKm(from.lat, from.lon, to.lat, to.lon)
      if (distKm > BAJS_BIKE_MAX_KM) {
        continue
      }

      if (
        from.isRenting &&
        from.bikesAvailable > 0 &&
        to.isReturning &&
        to.docksAvailable > 0
      ) {
        stationBikeLinks[i].push({ idx: stopCount + j, distKm })
      }
      if (
        to.isRenting &&
        to.bikesAvailable > 0 &&
        from.isReturning &&
        from.docksAvailable > 0
      ) {
        stationBikeLinks[j].push({ idx: stopCount + i, distKm })
      }
    }
  }

  return stationBikeLinks
}

function buildBajsAdjacencyIndexed(
  graph: TransitGraph,
  stations: ReadonlyArray<BajsStation>
): IndexedBajsAdjacency {
  if (
    cachedIndexedBajsAdj?.graph === graph &&
    cachedIndexedBajsAdj.stations === stations
  ) {
    return cachedIndexedBajsAdj.adjacency
  }

  const activeStations = stations.filter((s) => s.isInstalled)
  const bajsCount = activeStations.length
  const { stopCount, stopArray } = graph

  const { stopToStationLinks, stationToStopLinks } =
    buildIndexedStopStationLinks(
      stopArray,
      stopCount,
      activeStations,
      bajsCount
    )
  const stationBikeLinks = buildIndexedBikeLinks(
    activeStations,
    bajsCount,
    stopCount
  )

  const adjacency = {
    bajsCount,
    stations: activeStations,
    stopToStationLinks,
    stationToStopLinks,
    stationBikeLinks,
  }
  cachedIndexedBajsAdj = { graph, stations, adjacency }
  return adjacency
}

interface FlatHeap {
  hT: Array<number>
  hN: Array<number>
  hSize: number
}

function flatHeapPush(h: FlatHeap, time: number, node: number) {
  let i = h.hSize++
  h.hT[i] = time
  h.hN[i] = node
  while (i > 0) {
    const p = (i - 1) >> 1
    if (h.hT[p] <= h.hT[i]) {
      break
    }
    const tt = h.hT[p]
    h.hT[p] = h.hT[i]
    h.hT[i] = tt
    const tn = h.hN[p]
    h.hN[p] = h.hN[i]
    h.hN[i] = tn
    i = p
  }
}

function flatHeapPop(h: FlatHeap) {
  const time = h.hT[0]
  const nodeIdx = h.hN[0]
  h.hSize--
  if (h.hSize > 0) {
    h.hT[0] = h.hT[h.hSize]
    h.hN[0] = h.hN[h.hSize]
    let i = 0
    while (true) {
      let s = i
      const l = 2 * i + 1
      const r = 2 * i + 2
      if (l < h.hSize && h.hT[l] < h.hT[s]) {
        s = l
      }
      if (r < h.hSize && h.hT[r] < h.hT[s]) {
        s = r
      }
      if (s === i) {
        break
      }
      const tt = h.hT[s]
      h.hT[s] = h.hT[i]
      h.hT[i] = tt
      const tn = h.hN[s]
      h.hN[s] = h.hN[i]
      h.hN[i] = tn
      i = s
    }
  }
  return { time, nodeIdx }
}
