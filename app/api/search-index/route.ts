import { jsonResponse } from "@/lib/api-response"
import { loadKvartIndex } from "@/lib/kvart-data"
import { loadLineIndex } from "@/lib/line-data"
import { loadStopIndex, platformDirections } from "@/lib/stop-data"
import type { Suspension } from "@/lib/suspension-rules"
import { listedSuspensions } from "@/lib/suspensions"

/**
 * Compact line + stop index for the homepage search box. Lazy-fetched by
 * components/home-search.tsx on first focus so the directory of 1200+ stop
 * names never rides along in the initial page payload. Static (fs-only), so
 * it prerenders with the build and rolls with the GTFS data.
 */

export interface SearchIndexPayload {
  lines: Array<{
    broj: string
    terminals: Array<string>
    suspensions?: Array<Suspension>
  }>
  stops: Array<{
    slug: string
    name: string
    kvart: string | null
    direction?: string
  }>
  /** Missing from a copy the browser cached before kvartovi were added. */
  kvartovi?: Array<{ slug: string; name: string }>
}

export function GET() {
  const index = loadStopIndex()
  const directions = platformDirections(index.stops)
  const seen = new Set<string>()
  const stops: SearchIndexPayload["stops"] = []
  for (const s of index.stops) {
    const direction = directions.get(s.slug)
    const key = `${s.name}|${s.kvart}`
    if (!direction && seen.has(key)) {
      continue
    }
    seen.add(key)
    stops.push({ slug: s.slug, name: s.name, kvart: s.kvart, direction })
  }

  const payload: SearchIndexPayload = {
    lines: loadLineIndex().lines.map((l) => ({
      broj: l.broj,
      terminals: l.terminals,
      suspensions: listedSuspensions(l.broj),
    })),
    stops,
    kvartovi: loadKvartIndex(),
  }
  return jsonResponse(
    payload,
    "public, max-age=3600, stale-while-revalidate=86400"
  ).response
}
