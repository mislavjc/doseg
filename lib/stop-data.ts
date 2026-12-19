import { join } from "node:path"

import { getDataDir } from "@/lib/data-dir"
import { fastDistKm } from "@/lib/geo"
import { readHeroMeta } from "@/lib/line-data"
import type { LineHeroMeta } from "@/lib/line-data"
import type { StopIndexEntry } from "@/lib/generated/StopIndexEntry"
import type { StopMode } from "@/lib/generated/StopMode"
import type { StopPageData } from "@/lib/generated/StopPageData"
import type { StopPagesIndex } from "@/lib/generated/StopPagesIndex"
import { readJsonCached } from "@/lib/page-data"

/**
 * Loaders for the committed per-stop page data under data/stanice/, generated
 * by the transit crate: `cargo run --release --bin transit-scorer -- --stop-pages`.
 * Sibling of lib/line-data.ts.
 */

function staniceDir(): string {
  return join(getDataDir(), "stanice")
}

export function loadStopIndex(): StopPagesIndex {
  const index = readJsonCached<StopPagesIndex>(join(staniceDir(), "index.json"))
  if (!index) {
    throw new Error(
      "data/stanice/index.json missing — run the stop-pages generator"
    )
  }
  return index
}

/** First/last departure as a display window. 19 stops carry a degenerate
 *  "0:00"/"0:00" pair (transit-crate aggregation bug on stops whose night
 *  line wraps midnight) — treat those as unknown rather than printing
 *  "0:00 → 0:00". Fix in the generator on the next feed roll. */
export function serviceWindow(
  data: StopPageData
): { first: string; last: string } | null {
  if (data.firstDeparture === "0:00" && data.lastDeparture === "0:00") {
    return null
  }
  return { first: data.firstDeparture, last: data.lastDeparture }
}

export function loadStopData(slug: string): StopPageData | null {
  // slug comes from the URL — keep it from escaping the data directory.
  if (!/^[a-z0-9-]+$/u.test(slug)) {
    return null
  }
  return readJsonCached<StopPageData>(join(staniceDir(), `${slug}.json`))
}

export function platformDirections(stops: Array<StopIndexEntry>) {
  const labels = new Map<string, string>()
  const groups = Map.groupBy(stops, (s) => `${s.name}|${s.kvart}`)
  for (const pair of groups.values()) {
    if (pair.length !== 2) {
      continue
    }
    const [a, b] = pair
    const left = loadStopData(a.slug)?.lines ?? []
    const right = loadStopData(b.slug)?.lines ?? []
    for (const { broj, headsign } of left) {
      const other = right.filter((line) => line.broj === broj)
      if (
        headsign &&
        other.length === 1 &&
        other[0].headsign &&
        other[0].headsign !== headsign &&
        left.filter((line) => line.broj === broj).length === 1
      ) {
        labels.set(a.slug, `${broj} · smjer ${headsign}`)
        labels.set(b.slug, `${broj} · smjer ${other[0].headsign}`)
        break
      }
    }
  }
  return labels
}

/** Baked dither-crop bounds per stop (scripts/build-stop-heroes.ts); same shape
 *  as the line heroes. Null until/unless this stop's map is baked. */
export function loadStopHeroMeta(slug: string): LineHeroMeta | null {
  return readHeroMeta(staniceDir(), slug)
}

/**
 * Stop name → the index entries with that name. ~7% of names repeat across
 * kvartovi (e.g. "Borovje", "Arena centar"); the entries carry lat/lon so a
 * caller with coordinates can pick the right page. Prod-memoized
 * (build-time-static); empty Map if the index is absent (callers degrade to
 * plain text, never throw).
 */
let byName: Map<string, Array<StopIndexEntry>> | null = null
function stopsByName(): Map<string, Array<StopIndexEntry>> {
  if (byName && process.env.NODE_ENV === "production") {
    return byName
  }
  const m = new Map<string, Array<StopIndexEntry>>()
  try {
    for (const s of loadStopIndex().stops) {
      const arr = m.get(s.name)
      if (arr) {
        arr.push(s)
      } else {
        m.set(s.name, [s])
      }
    }
  } catch {
    // index not present (e.g. stanice data not deployed) — no links, no throw.
  }
  byName = m
  return m
}

export interface SiblingStop {
  slug: string
  kvart: string | null
  mode: StopMode
  lineCount: number
  /** Straight-line distance from the current stop, metres. */
  distM: number
}

/**
 * Other stop pages that share this stop's exact name, nearest first. ~105 pages
 * carry a non-unique name (e.g. two "Tr. Savica" in Trnje) and the slug only
 * disambiguates them with an opaque "-2"; surfacing the siblings (kvart +
 * distance) lets a reader tell which physical stop they're on. Empty when the
 * name is unique or the index is absent.
 */
export function siblingStops(self: {
  slug: string
  name: string
  lat: number
  lon: number
}): Array<SiblingStop> {
  const cands = stopsByName().get(self.name) ?? []
  return cands
    .filter((c) => c.slug !== self.slug)
    .map((c) => ({
      slug: c.slug,
      kvart: c.kvart,
      mode: c.mode,
      lineCount: c.lineCount,
      distM: Math.round(fastDistKm(self.lat, self.lon, c.lat, c.lon) * 1000),
    }))
    .toSorted((a, b) => a.distM - b.distM)
}

/**
 * Resolve stops (with coords) to their page slugs. Unique names map directly;
 * duplicate names pick the nearest index cluster by coordinate. Falls back to
 * skipping ambiguous names if the index lacks coords (pre-regen data).
 */
export function resolveStopSlugs(
  stops: Iterable<{ name: string; lat: number; lon: number }>
) {
  const idx = stopsByName()
  const out: Record<string, string> = {}
  for (const stop of stops) {
    const cands = idx.get(stop.name)
    if (!cands || cands.length === 0) {
      continue
    }
    if (cands.length === 1) {
      out[stop.name] = cands[0].slug
      continue
    }
    // Duplicate name → nearest by coords (needs coords on both sides).
    if (
      !Number.isFinite(stop.lat) ||
      cands.some((c) => !Number.isFinite(c.lat))
    ) {
      continue
    }
    let best = cands[0]
    let bestKm = fastDistKm(stop.lat, stop.lon, best.lat, best.lon)
    for (const c of cands.slice(1)) {
      const km = fastDistKm(stop.lat, stop.lon, c.lat, c.lon)
      if (km < bestKm) {
        bestKm = km
        best = c
      }
    }
    out[stop.name] = best.slug
  }
  return out
}

/** Kvartovi a route passes through, in route order, read from its stops'
 *  pages (stops outside the city carry no kvart). */
export function kvartoviOnRoute(
  stops: Array<{ name: string }>,
  stopSlugs: Record<string, string>
): Array<string> {
  const kvartBySlug = new Map(
    loadStopIndex().stops.map((s) => [s.slug, s.kvart])
  )
  const out: Array<string> = []
  for (const stop of stops) {
    const kvart = kvartBySlug.get(stopSlugs[stop.name] ?? "")
    if (kvart && !out.includes(kvart)) {
      out.push(kvart)
    }
  }
  return out
}
