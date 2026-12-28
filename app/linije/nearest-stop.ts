import { fastDistKm } from "@/lib/geo"

export interface Place {
  name: string
  lat: number
  lon: number
  /** Only some trips call here. */
  extra?: boolean
}

/** Beyond this the rider is not on their way to the stop: ask first. */
const WALK_KM = 1.5
/** How much further a stop every trip calls at may be and still win. */
const EXTRA_KM = 0.3

export interface Nearest {
  name: string
  km: number
  /** False when it is too far, or the position too rough, to pick unasked. */
  sure: boolean
}

export function nearestStop(
  places: Array<Place>,
  at: { latitude: number; longitude: number; accuracy: number }
): Nearest | null {
  let best: (Nearest & { cost: number }) | null = null
  for (const { name, lat, lon, extra } of places) {
    const km = fastDistKm(at.latitude, at.longitude, lat, lon)
    const cost = km + (extra ? EXTRA_KM : 0)
    if (!best || cost < best.cost) {
      const sure = km <= WALK_KM && at.accuracy <= WALK_KM * 1000
      best = { name, km, sure, cost }
    }
  }
  return best && { name: best.name, km: best.km, sure: best.sure }
}

/** "240 m", "3,4 km" */
export function distanceLabel(km: number): string {
  return km < 1
    ? `${Math.max(10, Math.round(km * 100) * 10)} m`
    : `${km.toLocaleString("hr-HR", { maximumFractionDigits: 1 })} km`
}
