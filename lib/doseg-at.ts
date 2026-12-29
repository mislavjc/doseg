import { weekdayTimes } from "@/app/stanice/line-days"
import { districtAt } from "@/lib/district-at"
import { loadScores, reachKm2 } from "@/lib/district-scores"
import { fastDistKm, walkMin } from "@/lib/geo"
import type { StopIndexEntry } from "@/lib/generated/StopIndexEntry"
import type { StopPageData } from "@/lib/generated/StopPageData"
import { kvartSlug } from "@/lib/kvart-slug"
import { loadStopData, loadStopIndex, serviceWindow } from "@/lib/stop-data"
import { suspensionsOf } from "@/lib/suspensions"
import { noticeOn, passesBy, suspensionOn } from "@/lib/suspension-rules"

/**
 * Doseg readout for a geocoded point: the kvart the point falls in (with its
 * reach numbers from the day-filtered district scores), the nearest stop
 * pages on foot, and the union of lines calling within a short walk. Kvart
 * reach is deliberately the KVART figure, not a per-address isochrone — the
 * true per-address answer lives on /karta; the payload says so via
 * `basis: "kvart"` and the UI labels it "prosjek kvarta". Renders server-side
 * on the /adresa/[slug] page.
 */

const NEARBY_MAX = 3
const NEARBY_RADIUS_KM = 0.8
/** Lines are aggregated over stops within this radius (~5 min walk). */
const LINES_RADIUS_KM = 0.45

export interface NearbyStop {
  slug: string
  name: string
  kvart: string | null
  distM: number
  walkMin: number
  lineCount: number
}

export interface NearbyLine {
  broj: string
  mode: "tram" | "bus"
  isNight: boolean
  /** Best (smallest) peak headway among nearby stops, minutes; null when the
   *  feed has no headway for this line (known gap on central hubs), or ZET has
   *  shortened it. */
  peakMin: number | null
  /** Headsign at the stop that provided peakMin — "prema X" in the UI. */
  headsign: string | null
}

export interface DosegAtPayload {
  found: boolean
  kvart?: {
    name: string
    slug: string
    rank: number
    total: number
    score: number
  }
  /** Avg 30-min reach across the kvart's sample grid, km². */
  reachKm2?: number
  basis?: "kvart"
  /** Nearest stop pages, deduped by name (platform pairs collapse). */
  nearby?: Array<NearbyStop>
  /** Distinct lines calling within LINES_RADIUS_KM, trams first. */
  lines?: Array<NearbyLine>
  /** First/last departure ("4:10" / "0:49") — from the nearest stop with a
   *  usable service window (a few stops carry degenerate data). */
  firstDeparture?: string | null
  lastDeparture?: string | null
  /** Stop the window came from, when it is NOT the nearest stop. */
  windowStop?: string | null
}

/** What ZET's changes leave of a line at a stop on `date`: nothing, a bus on
 *  other times than the feed's, or the feed's timetable. */
function callsAt(
  broj: string,
  stop: string,
  date: string
): "none" | "changed" | "ordinary" {
  const suspensions = suspensionsOf(broj)
  const suspension = suspensionOn(suspensions, date)
  const notice = noticeOn(suspensions, date)
  if (!suspension) {
    return notice && passesBy(notice, stop)
      ? "none"
      : notice?.notice?.interval === undefined
        ? "ordinary"
        : "changed"
  }
  const { partial } = suspension
  const replaced = partial?.timetables.some((t) => t.stops?.includes(stop))
  return partial && (replaced || !passesBy(suspension, stop))
    ? "changed"
    : "none"
}

/** A stop's first and last departure, unless one of them is, or may be, by a
 *  line ZET has changed. */
function unchangedWindow(data: StopPageData, date: string) {
  const window = serviceWindow(data)
  const { changed = [], ordinary = [] } = Object.groupBy(data.lines, (l) =>
    callsAt(l.broj, data.name, date) === "ordinary" ? "ordinary" : "changed"
  )
  if (!window || changed.length === 0) {
    return window
  }
  const leaves = (lines: typeof data.lines, time: string) =>
    lines.some((l) => weekdayTimes(l.broj, data.name).has(time))
  return [window.first, window.last].every(
    (time) => leaves(ordinary, time) && !leaves(changed, time)
  )
    ? window
    : null
}

/** Stops within walking range, nearest first, with the lines that call there
 *  on `date`. */
function stopsInRange(
  stops: Array<StopIndexEntry>,
  lon: number,
  lat: number,
  date: string
) {
  return stops
    .flatMap((s) => {
      const km = fastDistKm(lat, lon, s.lat, s.lon)
      return km <= NEARBY_RADIUS_KM ? [{ s, km }] : []
    })
    .toSorted((a, b) => a.km - b.km)
    .flatMap(({ s, km }) => {
      const data = loadStopData(s.slug)
      const all = data?.lines ?? []
      const lines = all
        .map((l) => ({ ...l, calls: callsAt(l.broj, s.name, date) }))
        .filter((l) => l.calls !== "none")
      const gone =
        new Set(all.map((l) => l.broj)).size -
        new Set(lines.map((l) => l.broj)).size
      // A stop where ZET has every line suspended is no stop to walk to.
      return all.length > 0 && lines.length === 0
        ? []
        : [{ s, km, data, lines, lineCount: s.lineCount - gone }]
    })
}

function nearbyBlock(
  lon: number,
  lat: number,
  date: string
): Pick<
  DosegAtPayload,
  "nearby" | "lines" | "firstDeparture" | "lastDeparture" | "windowStop"
> {
  let stops
  try {
    stops = loadStopIndex().stops
  } catch {
    return { nearby: [], lines: [] }
  }

  const inRange = stopsInRange(stops, lon, lat, date)

  // Platform pairs share a name — keep only the nearest of each.
  const seen = new Set<string>()
  const nearby: Array<NearbyStop> = []
  let window: { first: string; last: string } | null = null
  let windowStop: string | null = null
  for (const { s, km, data, lineCount } of inRange) {
    if (seen.has(s.name)) {
      continue
    }
    seen.add(s.name)
    const distM = Math.round(km * 1000)
    nearby.push({
      slug: s.slug,
      name: s.name,
      kvart: s.kvart,
      distM,
      walkMin: walkMin(distM),
      lineCount,
    })
    // First/last departure: the nearest stop's window when it's usable, else
    // walk outward through the other nearby stops (all a few minutes away)
    // rather than showing nothing: a handful of stops carry degenerate data,
    // and a window may rest on a line ZET has changed.
    if (!window && data) {
      window = unchangedWindow(data, date)
      windowStop = window && nearby.length > 1 ? s.name : null
    }
    if (nearby.length >= NEARBY_MAX) {
      break
    }
  }

  // Union of calling lines over ALL stops within the walk radius (platform
  // pairs included — directions can differ), from the per-stop page files.
  // Each line keeps its best peak headway across those stops.
  const lineMap = new Map<string, NearbyLine>()
  for (const { km, lines: calling } of inRange) {
    if (km > LINES_RADIUS_KM) {
      break
    }
    for (const l of calling) {
      const existing = lineMap.get(l.broj)
      const peakMin = l.calls === "ordinary" ? (l.peakHeadwayMin ?? null) : null
      if (!existing) {
        lineMap.set(l.broj, {
          broj: l.broj,
          mode: l.mode,
          isNight: l.isNight,
          peakMin,
          headsign: l.headsign ?? null,
        })
      } else if (
        peakMin !== null &&
        (existing.peakMin === null || peakMin < existing.peakMin)
      ) {
        existing.peakMin = peakMin
        existing.headsign = l.headsign ?? existing.headsign
      }
    }
  }
  const lines = [...lineMap.values()].toSorted(
    (a, b) =>
      (a.mode === "tram" ? 0 : 1) - (b.mode === "tram" ? 0 : 1) ||
      Number(a.broj) - Number(b.broj)
  )

  return {
    nearby,
    lines,
    firstDeparture: window?.first ?? null,
    lastDeparture: window?.last ?? null,
    windowStop,
  }
}

/** `date` is the day in Zagreb: lines ZET has suspended on it are left out. */
export function dosegAt(
  lon: number,
  lat: number,
  date: string
): DosegAtPayload {
  const scores = loadScores()
  const name = districtAt(lat, lon)
  const d = name ? scores?.districts.find((x) => x.name === name) : null
  if (!scores || !d) {
    return { found: false }
  }

  return {
    found: true,
    kvart: {
      name: d.name,
      slug: kvartSlug(d.name),
      rank: d.rank,
      total: scores.districts.length,
      score: d.score,
    },
    reachKm2: reachKm2(d.avgReachableCells),
    basis: "kvart",
    ...nearbyBlock(lon, lat, date),
  }
}
