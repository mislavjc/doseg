import { KM_PER_DEG_LAT, KM_PER_DEG_LON } from "./geo"
import { loadLineData } from "./line-data"
import list from "./route-lines.json"

/** A stop in ZET's timetable that the line was seen turning off before. */
export interface MissedStop {
  stop: string
  /** Last stop of the direction this holds for. */
  toward: string
  note: string
}

interface RouteLine {
  lines: Array<string>
  toward: string
  missedStop?: { name: string; note: string }
}

const ROUTE_LINES: Array<RouteLine> = list
/** A line we draw closer than this to the stop does pass it. */
const PASSES_KM = 0.05

function kmToSegment(
  p: { lat: number; lon: number },
  [aLon, aLat]: [number, number],
  [bLon, bLat]: [number, number]
): number {
  const x = (aLon - p.lon) * KM_PER_DEG_LON
  const y = (aLat - p.lat) * KM_PER_DEG_LAT
  const dx = (bLon - aLon) * KM_PER_DEG_LON
  const dy = (bLat - aLat) * KM_PER_DEG_LAT
  const along = -(x * dx + y * dy) / (dx * dx + dy * dy || 1)
  const t = Math.min(1, Math.max(0, along))
  return Math.hypot(x + t * dx, y + t * dy)
}

/** The stop of lib/route-lines.json the line misses, as long as the page data
 *  says so too: once ZET corrects its route line or moves the stop, the line we
 *  draw passes the stop and there is nothing to warn about. */
export function missedStopOf(
  broj: string,
  data = loadLineData(broj)
): (MissedStop & { lat: number; lon: number }) | undefined {
  const entry = ROUTE_LINES.find((e) => e.missedStop && e.lines.includes(broj))
  const direction = data?.directions.find(
    ({ stops }) => stops[stops.length - 1].name === entry?.toward
  )
  const stop = direction?.stops.find((s) => s.name === entry?.missedStop?.name)
  if (!entry?.missedStop || !direction || !stop) {
    return undefined
  }
  const { shape } = direction
  const passes = shape.some(
    (point, i) => i > 0 && kmToSegment(stop, shape[i - 1], point) < PASSES_KM
  )
  return passes
    ? undefined
    : {
        stop: stop.name,
        toward: entry.toward,
        note: entry.missedStop.note,
        lat: stop.lat,
        lon: stop.lon,
      }
}
