import GtfsRealtimeBindings from "gtfs-realtime-bindings"

const ZET_RT_URL = "https://www.zet.hr/gtfs-rt-protobuf"
/** workers/zet-relay: the same bytes for servers ZET's host does not answer. */
const RELAY_RT_URL =
  "https://doseg-zet-relay.mislavjc.workers.dev/gtfs-rt-protobuf"
const CACHE_TTL_MS = 30_000
const RELAY_TIMEOUT_MS = 5000
/** ZET answers at once or, to the production server, never. */
const ZET_TIMEOUT_MS = 1000
/** How long a visitor may wait for a feed when there is no live one. */
const FIRST_FEED_WAIT_MS = 2500
/** While the relay works, how long to leave a ZET that did not answer alone. */
const DIRECT_RETRY_MS = 600_000
/** Ten missed polls. Past this the timetable is the better guess, and ZET
 * reuses trip ids from day to day, so old delays would land on today's trips. */
const LIVE_MAX_AGE_MS = 300_000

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
}

// ---------------------------------------------------------------------------
// Vehicle position types
// ---------------------------------------------------------------------------

interface VehiclePosition {
  tripId: string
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
let checkedAt = 0
/** The time stamp of the feed the cached trips and vehicles came from. */
let stampedAt = 0
let directPausedUntil = 0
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
    // ZET sends 0 when it has not measured the trip, never for "on time".
    const delay = [stu.arrival?.delay, stu.departure?.delay].find(
      (d) => typeof d === "number" && d !== 0
    )
    if (typeof delay !== "number") {
      continue
    }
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
  rt.set(tu.trip.tripId, { stopTimes })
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

async function fetchFeed(url: string, timeout: number) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
  })
  if (!res.ok) {
    throw new Error(`GTFS-RT fetch failed: ${res.status}`)
  }
  // Throws on an empty or non-GTFS body: the header is a required field.
  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
    new Uint8Array(await res.arrayBuffer())
  )
  if (Math.abs(Date.now() - feedTime(feed)) > LIVE_MAX_AGE_MS) {
    throw new Error("GTFS-RT feed is undated or stale")
  }
  return feed
}

function feedTime(
  feed: GtfsRealtimeBindings.transit_realtime.FeedMessage
): number {
  return Number(feed.header.timestamp ?? 0) * 1000
}

/** Asks ZET first and the relay second. Once the relay has stood in for ZET it
 * goes first for a while, so a long block does not cost every poll a timeout. */
async function fetchLive() {
  const paused = Date.now() < directPausedUntil
  if (paused) {
    try {
      return await fetchFeed(RELAY_RT_URL, RELAY_TIMEOUT_MS)
    } catch {
      // Ask ZET this once, and the relay first again next time.
    }
  }
  try {
    const feed = await fetchFeed(ZET_RT_URL, ZET_TIMEOUT_MS)
    directPausedUntil = 0
    return feed
  } catch (error) {
    if (paused) {
      throw error
    }
    const feed = await fetchFeed(RELAY_RT_URL, RELAY_TIMEOUT_MS)
    directPausedUntil = Date.now() + DIRECT_RETRY_MS
    return feed
  }
}

async function refresh(): Promise<void> {
  try {
    const feed = await fetchLive()

    const rt = new Map<string, TripRT>()
    const vehicles: Array<VehiclePosition> = []

    for (const entity of feed.entity) {
      parseTripUpdate(entity, rt)
      parseVehiclePosition(entity, vehicles)
    }

    cachedTrips = rt
    cachedVehicles = vehicles
    stampedAt = feedTime(feed)
  } catch {
    // The last feed stays in use until it is too old to call live
  } finally {
    // Failures wait too: ZET answers 429 to requests less than ~10s apart.
    checkedAt = Date.now()
    refreshPromise = null
  }
}

/** Trigger a background refresh if the cache is stale. */
function ensureFresh(): void {
  if (Date.now() - checkedAt >= CACHE_TTL_MS && !refreshPromise) {
    refreshPromise = refresh()
  }
}

function isLive(): boolean {
  return Date.now() - stampedAt <= LIVE_MAX_AGE_MS
}

/** Call before reading: the first visitor after a deploy or a quiet spell waits
 * a moment for the feed instead of getting none. */
export async function waitForLive(): Promise<void> {
  ensureFresh()
  if (!isLive() && refreshPromise) {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      refreshPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FIRST_FEED_WAIT_MS)
      }),
    ])
    clearTimeout(timer)
  }
}

/** Live delays by trip, none once the last feed is too old; triggers a
 * background refresh when stale. */
export function getRealtimeData(): Map<string, TripRT> {
  ensureFresh()
  return isLive() ? cachedTrips : new Map<string, TripRT>()
}

/** Live vehicles, under the same rules as getRealtimeData. */
export function getVehiclePositions(): Array<VehiclePosition> {
  ensureFresh()
  return isLive() ? cachedVehicles : []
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
