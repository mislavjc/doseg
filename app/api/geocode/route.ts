import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { z } from "zod"

import { searchAdrese } from "@/lib/adrese-search"
import type { AdresaHit } from "@/lib/adrese-search"
import { NominatimAddress, shortLabel } from "@/lib/nominatim"
import { matchesWords, searchWords } from "@/lib/normalize"

const PHOTON_URL = "https://photon.komoot.io/api/"
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
const ZAGREB_CENTER = { lat: 45.815, lon: 15.982 }
// ~30km
const NEARBY_THRESHOLD = 0.3

/** Coarse place kind — drives the category dot in the autocomplete (spec §7). */
export type GeocodeKind =
  | "hospital"
  | "school"
  | "park"
  | "street"
  | "address"
  | "place"

type Result = {
  display_name: string
  lat: number
  lon: number
  kind: GeocodeKind
}

function kindFromOsm(key?: string, value?: string, type?: string): GeocodeKind {
  if (key === "amenity") {
    if (value === "hospital" || value === "clinic" || value === "doctors") {
      return "hospital"
    }
    if (
      value === "school" ||
      value === "university" ||
      value === "college" ||
      value === "kindergarten"
    ) {
      return "school"
    }
  }
  if (key === "leisure" && (value === "park" || value === "garden")) {
    return "park"
  }
  if (key === "highway" || type === "street") {
    return "street"
  }
  if (type === "house") {
    return "address"
  }
  return "place"
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim()
  if (!q || q.length < 2) {
    return NextResponse.json([])
  }

  const hits = searchAdrese(q)
  const register = hits.map((hit) => registerResult(hit))
  // Outside geocoders add places and stops beyond the city. When the register
  // already has an answer, a slow one must not hold it back.
  const signal = AbortSignal.timeout(register.length > 0 ? 1200 : 4000)
  const [photon, nominatim] = await Promise.all([
    orNull(searchPhoton(q, signal)),
    orNull(searchNominatim(q, signal)),
  ])
  if (register.length === 0 && !photon && !nominatim) {
    return NextResponse.json(
      { error: "Geocoders unavailable" },
      { status: 503 }
    )
  }
  // "Trešnjevka" is the kvart before it is the street Trešnjevac.
  const isPlace = (r: Result) =>
    r.kind === "place" &&
    matchesWords(searchWords(r.display_name), searchWords(q))
  const outside = [...(photon ?? []), ...(nominatim ?? [])]
  const results = dedup([
    ...register.filter((_, i) => !hits[i].loose),
    ...outside.filter((r) => isPlace(r)),
    ...register.filter((_, i) => hits[i].loose),
    ...outside.filter((r) => !isPlace(r)),
  ]).slice(0, 7)

  return NextResponse.json(results, {
    headers: { "Cache-Control": "private, max-age=300" },
  })
}

/** A source that is down, slow or replies with something other than its JSON
 * counts as null, so it never takes the others with it. */
async function orNull<T>(source: Promise<T>): Promise<T | null> {
  try {
    return await source
  } catch (error) {
    console.error("geocoder failed", error)
    return null
  }
}

async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  headers?: HeadersInit
): Promise<T> {
  const res = await fetch(url, { headers, next: { revalidate: 300 }, signal })
  if (!res.ok) {
    throw new Error(`${new URL(url).host} answered ${res.status}`)
  }
  return schema.parse(await res.json())
}

/** First comma segment, lowercased + diacritics stripped — the "same place"
 * key so "Trg bana Josipa Jelačića" variants collapse to one. */
function titleKey(name: string): string {
  return name
    .split(",")[0]
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
}

function dedup(results: Array<Result>): Array<Result> {
  const out: Array<Result> = []
  for (const r of results) {
    // Keep genuinely distinct house numbers; collapse same-named results that
    // carry no number (a bare street/place repeated as ulica/mjesto/adresa).
    const numbered = r.kind === "address" && /\d/u.test(r.display_name)
    const key = numbered ? null : titleKey(r.display_name)
    const dup = out.some(
      (o) =>
        (Math.abs(o.lat - r.lat) < 0.0005 &&
          Math.abs(o.lon - r.lon) < 0.0005) ||
        // Same unnumbered name → one result. Within the Zagreb bbox a repeated
        // street/place name is the same thing (the geocoder returns it as
        // ulica / mjesto / adresa, and long streets as several segments).
        (key !== null && titleKey(o.display_name) === key)
    )
    if (!dup) {
      out.push(r)
    }
  }
  return out
}

function isNearby(lat: number, lon: number) {
  return (
    Math.abs(lat - ZAGREB_CENTER.lat) < NEARBY_THRESHOLD &&
    Math.abs(lon - ZAGREB_CENTER.lon) < NEARBY_THRESHOLD
  )
}

async function searchPhoton(
  q: string,
  signal: AbortSignal
): Promise<Array<Result>> {
  const params = new URLSearchParams({
    q,
    lat: String(ZAGREB_CENTER.lat),
    lon: String(ZAGREB_CENTER.lon),
    limit: "15",
    lang: "default",
  })
  const data = await fetchJson(
    `${PHOTON_URL}?${params}`,
    PhotonResponse,
    signal
  )
  return (data.features ?? [])
    .filter((f) => {
      const [lon, lat] = f.geometry.coordinates
      return isNearby(lat, lon)
    })
    .map((f): Result => {
      const p = f.properties
      const [lon, lat] = f.geometry.coordinates
      const parts: Array<string> = []
      if (p.name) {
        parts.push(p.name)
      }
      if (p.street && p.street !== p.name) {
        parts.push(p.street)
      }
      if (p.housenumber) {
        parts[parts.length - 1] += ` ${p.housenumber}`
      }
      if (p.city) {
        parts.push(p.city)
      }
      const kind = p.housenumber
        ? "address"
        : kindFromOsm(p.osm_key, p.osm_value, p.type)
      return { display_name: parts.join(", "), lat, lon, kind }
    })
    .slice(0, 5)
}

async function searchNominatim(
  q: string,
  signal: AbortSignal
): Promise<Array<Result>> {
  const params = new URLSearchParams({
    q,
    format: "jsonv2",
    limit: "10",
    countrycodes: "hr",
    viewbox: "15.82,45.90,16.14,45.72",
    bounded: "0",
    "accept-language": "hr",
    addressdetails: "1",
  })
  const items = await fetchJson(
    `${NOMINATIM_URL}?${params}`,
    NominatimResponse,
    signal,
    { "User-Agent": "Doseg/1.0 (https://doseg.hr)" }
  )
  return items
    .filter((item) => isNearby(Number(item.lat), Number(item.lon)))
    .map((item) => ({
      display_name:
        shortLabel(item.name, item.address ?? {}) || item.display_name,
      lat: Number(item.lat),
      lon: Number(item.lon),
      kind: kindFromOsm(
        item.category,
        item.type,
        item.addresstype === "road" ? "street" : undefined
      ),
    }))
}

const Point = z.object({
  coordinates: z.tuple([z.number(), z.number()]).rest(z.number()),
})

const PhotonResponse = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          name: z.string().optional(),
          street: z.string().optional(),
          housenumber: z.string().optional(),
          city: z.string().optional(),
          osm_key: z.string().optional(),
          osm_value: z.string().optional(),
          type: z.string().optional(),
        }),
        geometry: Point,
      })
    )
    .optional(),
})

const NominatimResponse = z.array(
  z.object({
    display_name: z.string(),
    name: z.string().nullish(),
    address: NominatimAddress.optional(),
    lat: z.string(),
    lon: z.string(),
    category: z.string().optional(),
    type: z.string().optional(),
    addresstype: z.string().optional(),
  })
)

/** Streets and house numbers from the committed state address register, so
 * they are found even when every outside geocoder is down. */
function registerResult(hit: AdresaHit): Result {
  return {
    display_name: hit.kvart ? `${hit.label}, ${hit.kvart}` : hit.label,
    lat: hit.lat,
    lon: hit.lon,
    kind: hit.kind === "adresa" ? "address" : "street",
  }
}
