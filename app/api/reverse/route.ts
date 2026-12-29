import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { z } from "zod"

import { loadAdrese } from "@/lib/adresa"
import { fastDistKm } from "@/lib/geo"
import { NominatimAddress, shortLabel, townOf } from "@/lib/nominatim"
import { loadStopIndex } from "@/lib/stop-data"

const PHOTON_REVERSE = "https://photon.komoot.io/reverse"
const NOMINATIM_REVERSE = "https://nominatim.openstreetmap.org/reverse"
const ZAGREB_CENTER = { lat: 45.815, lon: 15.982 }
const NEARBY_THRESHOLD = 0.35

const PhotonFeatureSchema = z.object({
  properties: z.object({
    name: z.string().optional(),
    street: z.string().optional(),
    housenumber: z.string().optional(),
    city: z.string().optional(),
    type: z.string().optional(),
  }),
  geometry: z.object({
    coordinates: z.tuple([z.number(), z.number()]).rest(z.number()),
  }),
})

type PhotonFeature = z.infer<typeof PhotonFeatureSchema>

const PhotonResponse = z.object({
  features: z.array(PhotonFeatureSchema).optional(),
})

const NominatimReverse = z.object({
  name: z.string().nullish(),
  lat: z.string().optional(),
  lon: z.string().optional(),
  address: NominatimAddress.optional(),
})

interface Found {
  label: string
  /** Only the town around the point, as on an open square. */
  townOnly: boolean
}

function isNearby(lat: number, lon: number) {
  return (
    Math.abs(lat - ZAGREB_CENTER.lat) < NEARBY_THRESHOLD &&
    Math.abs(lon - ZAGREB_CENTER.lon) < NEARBY_THRESHOLD
  )
}

/** A clicked point is a location, not a venue — prefer the street (+number)
 * over a nearby POI name ("Blagajna HNB"), falling back to the name only
 * when there's no street. */
function photonLabel(p: PhotonFeature["properties"]): string {
  const parts: Array<string> = []
  if (p.street) {
    parts.push(p.housenumber ? `${p.street} ${p.housenumber}` : p.street)
  } else if (p.name) {
    parts.push(p.name)
  }
  if (p.city && parts[0] !== p.city) {
    parts.push(p.city)
  }
  return parts.join(", ")
}

const ADDRESS_MAX_KM = 0.1
const STOP_MAX_KM = 0.2

/** The nearest address in the state register, or else the nearest stop. */
function nearestOwnName(lat: number, lon: number): string | null {
  let best: string | null = null
  let km = ADDRESS_MAX_KM
  for (const { name, naselje, addrs } of loadAdrese()) {
    for (const [number, alat, alon] of addrs) {
      const d = fastDistKm(lat, lon, alat, alon)
      if (d < km) {
        km = d
        best = `${name} ${number}, ${naselje}`
      }
    }
  }
  if (best) {
    return best
  }
  km = STOP_MAX_KM
  for (const stop of loadStopIndex().stops) {
    const d = fastDistKm(lat, lon, stop.lat, stop.lon)
    if (d < km) {
      km = d
      best = stop.name
    }
  }
  return best
}

export async function GET(req: NextRequest) {
  const latStr = req.nextUrl.searchParams.get("lat")
  const lonStr = req.nextUrl.searchParams.get("lon")
  const lat = latStr === null ? Number.NaN : Number(latStr)
  const lon = lonStr === null ? Number.NaN : Number(lonStr)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return NextResponse.json({ error: "invalid lat/lon" }, { status: 400 })
  }
  if (!isNearby(lat, lon)) {
    return NextResponse.json(
      { display_name: `${lat.toFixed(4)}°, ${lon.toFixed(4)}°` },
      { headers: { "Cache-Control": "private, max-age=300" } }
    )
  }

  const found =
    (await orNull(reversePhoton(lat, lon))) ??
    (await orNull(reverseNominatim(lat, lon)))
  const own = !found || found.townOnly ? nearestOwnName(lat, lon) : null
  const displayName =
    own ?? found?.label ?? `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`

  return NextResponse.json(
    { display_name: displayName },
    { headers: { "Cache-Control": "private, max-age=300" } }
  )
}

async function orNull<T>(source: Promise<T>): Promise<T | null> {
  try {
    return await source
  } catch (error) {
    console.error("reverse geocoder failed", error)
    return null
  }
}

async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  headers?: HeadersInit
): Promise<T> {
  const res = await fetch(url, {
    headers,
    next: { revalidate: 300 },
    signal: AbortSignal.timeout(4000),
  })
  if (!res.ok) {
    throw new Error(`${new URL(url).host} answered ${res.status}`)
  }
  return schema.parse(await res.json())
}

async function reversePhoton(lat: number, lon: number): Promise<Found | null> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    lang: "default",
  })
  const data = await fetchJson(`${PHOTON_REVERSE}?${params}`, PhotonResponse)
  const f = data.features?.[0]
  if (!f) {
    return null
  }
  const [flon, flat] = f.geometry.coordinates
  const label = photonLabel(f.properties)
  return label && isNearby(flat, flon)
    ? { label, townOnly: f.properties.type === "city" }
    : null
}

async function reverseNominatim(
  lat: number,
  lon: number
): Promise<Found | null> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    format: "jsonv2",
    "accept-language": "hr",
    zoom: "18",
    addressdetails: "1",
  })
  const item = await fetchJson(
    `${NOMINATIM_REVERSE}?${params}`,
    NominatimReverse,
    {
      "User-Agent": "Doseg/1.0 (https://doseg.hr)",
    }
  )
  if (!item.address || !isNearby(Number(item.lat), Number(item.lon))) {
    return null
  }
  // A clicked point is a location: the street beats the name of what is there.
  const label = shortLabel(item.address.road ? null : item.name, item.address)
  return label ? { label, townOnly: label === townOf(item.address) } : null
}
