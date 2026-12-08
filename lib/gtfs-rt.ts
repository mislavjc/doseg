import GtfsRealtimeBindings from "gtfs-realtime-bindings"

const ZET_RT_URL = "https://www.zet.hr/gtfs-rt-protobuf"
const CACHE_TTL_MS = 30_000
/** The live tram map polls every 15 s, so its positions refresh sooner. */
const LIVE_TTL_MS = 10_000

// ---------------------------------------------------------------------------
// Trip update types
// ---------------------------------------------------------------------------

interface StopTimeRT {
  stopSequence: number
  /** Seconds, positive = late. */
  arrivalDelay: number
}

export interface TripRT {
  /** Sorted by stopSequence. */
  stopTimes: Array<StopTimeRT>
  /** The stop the trip's last update names: its terminus, so its direction. */
  lastStopId: string | null
}

// ---------------------------------------------------------------------------
// Vehicle position types
// ---------------------------------------------------------------------------

interface VehiclePosition {
  tripId: string
  vehicleId: string | null
  /** Unix seconds of the position fix. */
  timestamp: number | null
  routeId: string | null
  lat: number
  lon: number
  bearing: number | null
  speed: number | null
  status: "INCOMING_AT" | "STOPPED_AT" | "IN_TRANSIT_TO"
  occupancyStatus: string | null
}

// ---------------------------------------------------------------------------
// Enum reverse-lookups
// ---------------------------------------------------------------------------

const VehicleStopStatus =
  GtfsRealtimeBindings.transit_realtime.VehiclePosition.VehicleStopStatus
const VehicleStopStatusName = new Map<number, VehiclePosition["status"]>([
  [VehicleStopStatus.INCOMING_AT, "INCOMING_AT"],
  [VehicleStopStatus.STOPPED_AT, "STOPPED_AT"],
  [VehicleStopStatus.IN_TRANSIT_TO, "IN_TRANSIT_TO"],
])

const OccupancyStatus =
  GtfsRealtimeBindings.transit_realtime.VehiclePosition.OccupancyStatus
const OccupancyStatusName = new Map<number, string>([
  [OccupancyStatus.EMPTY, "EMPTY"],
  [OccupancyStatus.MANY_SEATS_AVAILABLE, "MANY_SEATS_AVAILABLE"],
  [OccupancyStatus.FEW_SEATS_AVAILABLE, "FEW_SEATS_AVAILABLE"],
  [OccupancyStatus.STANDING_ROOM_ONLY, "STANDING_ROOM_ONLY"],
  [OccupancyStatus.CRUSHED_STANDING_ROOM_ONLY, "CRUSHED_STANDING_ROOM_ONLY"],
  [OccupancyStatus.FULL, "FULL"],
  [OccupancyStatus.NOT_ACCEPTING_PASSENGERS, "NOT_ACCEPTING_PASSENGERS"],
  [OccupancyStatus.NO_DATA_AVAILABLE, "NO_DATA_AVAILABLE"],
  [OccupancyStatus.NOT_BOARDABLE, "NOT_BOARDABLE"],
])

// ---------------------------------------------------------------------------
// Cache state
// ---------------------------------------------------------------------------

let cachedTrips: Map<string, TripRT> = new Map()
let cachedVehicles: Array<VehiclePosition> = []
let cacheTime = 0
/** Last fetch attempt, ok or not: ZET answers 429 to calls under ~10 s apart. */
let triedAt = 0
let feedTime: number | null = null
let refreshPromise: Promise<void> | null = null

type FeedEntity = GtfsRealtimeBindings.transit_realtime.IFeedEntity

/** Plausibility bounds for RT delay values. ZET's feed intermittently emits
 * garbage after trip reassignments (observed live: -2846s "early", +5628s
 * "late"); such values corrupt routing far more than they inform, so
 * out-of-bounds entries are dropped and the static schedule wins. Mirrors
 * MIN/MAX_PLAUSIBLE_DELAY in transit/src/gtfs_rt.rs. */
const MIN_PLAUSIBLE_DELAY = -300
const MAX_PLAUSIBLE_DELAY = 1800

function parseTripUpdate(entity: FeedEntity, rt: Map<string, TripRT>) {
  const tu = entity.tripUpdate
  if (
    !tu?.trip?.tripId ||
    !tu.stopTimeUpdate ||
    tu.stopTimeUpdate.length === 0
  ) {
    return
  }

  const stopTimes: Array<StopTimeRT> = []
  for (const stu of tu.stopTimeUpdate) {
    const delay = stu.arrival?.delay ?? stu.departure?.delay ?? 0
    if (delay < MIN_PLAUSIBLE_DELAY || delay > MAX_PLAUSIBLE_DELAY) {
      continue
    }
    stopTimes.push({
      stopSequence: stu.stopSequence ?? 0,
      arrivalDelay: delay,
    })
  }
  if (stopTimes.length === 0) {
    return
  }
  stopTimes.sort((a, b) => a.stopSequence - b.stopSequence)
  rt.set(tu.trip.tripId, {
    stopTimes,
    lastStopId: tu.stopTimeUpdate.at(-1)?.stopId ?? null,
  })
}

function parseVehiclePosition(
  entity: FeedEntity,
  vehicles: Array<VehiclePosition>
) {
  const vp = entity.vehicle
  if (!vp?.trip?.tripId || !vp.position) {
    return
  }

  const statusNum = vp.currentStatus ?? VehicleStopStatus.IN_TRANSIT_TO
  const occNum = vp.occupancyStatus

  vehicles.push({
    tripId: vp.trip.tripId,
    vehicleId: vp.vehicle?.id ?? null,
    timestamp:
      vp.timestamp === null || vp.timestamp === undefined
        ? null
        : Number(vp.timestamp),
    routeId: vp.trip.routeId ?? null,
    lat: vp.position.latitude,
    lon: vp.position.longitude,
    bearing: vp.position.bearing ?? null,
    speed: vp.position.speed ?? null,
    status: VehicleStopStatusName.get(statusNum) ?? "IN_TRANSIT_TO",
    occupancyStatus:
      occNum === null || occNum === undefined
        ? null
        : (OccupancyStatusName.get(occNum) ?? null),
  })
}

async function refresh(): Promise<void> {
  try {
    const res = await fetch(ZET_RT_URL, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) {
      throw new Error(`GTFS-RT fetch failed: ${res.status}`)
    }

    const buf = await res.arrayBuffer()
    const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
      new Uint8Array(buf)
    )

    const rt = new Map<string, TripRT>()
    const vehicles: Array<VehiclePosition> = []

    for (const entity of feed.entity) {
      parseTripUpdate(entity, rt)
      parseVehiclePosition(entity, vehicles)
    }

    cachedTrips = rt
    cachedVehicles = vehicles
    cacheTime = Date.now()
    const header = feed.header?.timestamp
    feedTime = header === null || header === undefined ? null : Number(header)
  } catch {
    // Keep serving stale cache on failure
  } finally {
    refreshPromise = null
  }
}

/** Trigger a background refresh if the cache is stale. */
function ensureFresh(ttl = CACHE_TTL_MS): void {
  const now = Date.now()
  if (
    now - cacheTime >= ttl &&
    now - triedAt >= LIVE_TTL_MS &&
    !refreshPromise
  ) {
    triedAt = now
    refreshPromise = refresh()
  }
}

/** Returns cached RT trip-update data; triggers background refresh when stale. */
export function getRealtimeData(): Map<string, TripRT> {
  ensureFresh()
  return cachedTrips
}

/**
 * Vehicle positions with what the live tram map needs beside them: the feed's
 * own timestamp, each trip's current delay and the terminus it heads for.
 * Waits for the first fetch, so a cold server answers with data.
 */
export async function getVehicleFeed() {
  ensureFresh(LIVE_TTL_MS)
  if (cacheTime === 0 && refreshPromise) {
    await refreshPromise
  }
  return {
    feedTime,
    serverTime: Date.now() / 1000,
    fetchedAt: cacheTime === 0 ? null : Math.round(cacheTime / 1000),
    vehicles: cachedVehicles.map((v) => {
      const trip = cachedTrips.get(v.tripId)
      return {
        tripId: v.tripId,
        vehicleId: v.vehicleId,
        routeId: v.routeId,
        lat: v.lat,
        lon: v.lon,
        timestamp: v.timestamp,
        delay: trip?.stopTimes[0]?.arrivalDelay ?? null,
        lastStopId: trip?.lastStopId ?? null,
      }
    }),
  }
}

/**
 * Find the delay for a given stop index in a trip's RT data.
 * GTFS-RT stop_sequence is 1-based; pattern stopIdx is 0-based.
 * Per spec, delays propagate forward until overridden.
 */
export function getStopDelay(trip: TripRT, stopIdx: number): number {
  const seq = stopIdx + 1
  let delay = 0
  for (const st of trip.stopTimes) {
    if (st.stopSequence > seq) {
      break
    }
    delay = st.arrivalDelay
  }
  return delay
}
