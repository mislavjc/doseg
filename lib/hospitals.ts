import { join } from "node:path"

import { getDataDir } from "@/lib/data-dir"
import { fastDistKm } from "@/lib/geo"
import type { HospitalTrip } from "@/lib/generated"
import { readJsonCached } from "@/lib/page-data"

/**
 * data/hospitals.json, kept by hand: every hospital in the OSM snapshot, checked
 * against HZZO's contract list or the hospital's own site. `general` marks the
 * public ones with HZZO-contracted internal medicine and surgery beds and an
 * adult emergency department. OSM's amenity=hospital alone also covers private,
 * children's, single-specialty and prison hospitals.
 */
interface Hospital {
  osmId: number
  name: string
  lat: number
  lon: number
  general: boolean
  reason: string
  source: string
}

export function loadHospitals(): Array<Hospital> {
  return (
    readJsonCached<{ hospitals: Array<Hospital> }>(
      join(getDataDir(), "hospitals.json")
    )?.hospitals ?? []
  )
}

export function generalHospitals(): Array<Hospital> {
  return loadHospitals().filter((h) => h.general)
}

function closest<T>(items: Array<T>, km: (item: T) => number): T | null {
  return items.reduce<T | null>(
    (best, item) => (best === null || km(item) < km(best) ? item : best),
    null
  )
}

/** General hospital nearest to a point, however far. */
export function hospitalNear(lat: number, lon: number): Hospital | null {
  return closest(generalHospitals(), (h) => fastDistKm(lat, lon, h.lat, h.lon))
}

export interface KvartHospital {
  name: string
  km: number
  minutes: number | null
}

/** General hospital nearest to a kvart, with the morning trip the scorer timed. */
export function hospitalForKvart(
  trips: Array<HospitalTrip>
): KvartHospital | null {
  const names = new Map(generalHospitals().map((h) => [h.osmId, h.name]))
  const known = trips.flatMap(({ osmId, km, minutes }) => {
    const name = names.get(osmId)
    return name ? [{ name, km, minutes }] : []
  })
  return closest(known, (t) => t.km)
}
