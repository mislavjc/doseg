import { jsonResponse } from "@/lib/api-response"
import { loadLineData, loadLineIndex } from "@/lib/line-data"

/**
 * Stop names per line, for the /linije field: a place is often on a line
 * without being its end stop. Lazy-fetched on first focus. Names are stored
 * once and referenced by position. Static (fs-only), so it rolls with the
 * GTFS data.
 */

export interface LineStopsPayload {
  names: Array<string>
  lines: Record<string, Array<number>>
}

export function GET() {
  const ids = new Map<string, number>()
  const lines: LineStopsPayload["lines"] = {}
  for (const { broj } of loadLineIndex().lines) {
    const stops = loadLineData(broj)?.directions.flatMap((d) => d.stops) ?? []
    lines[broj] = [...new Set(stops.map((s) => s.name))].map((name) => {
      const id = ids.get(name) ?? ids.size
      ids.set(name, id)
      return id
    })
  }
  const payload: LineStopsPayload = { names: [...ids.keys()], lines }
  return jsonResponse(
    payload,
    "public, max-age=3600, stale-while-revalidate=86400"
  ).response
}
