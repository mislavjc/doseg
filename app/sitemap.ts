import type { MetadataRoute } from "next"
import { cacheLife } from "next/cache"

import { loadKvartIndex } from "@/lib/kvart-data"
import { loadLineIndex } from "@/lib/line-data"
import { loadStopIndex } from "@/lib/stop-data"
import { CHANGES } from "@/lib/suspensions"

// oxlint-disable-next-line require-await, typescript/require-await -- "use cache" needs an async function
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache"
  // Daily, the cadence the /bajs entry below promises.
  cacheLife("days")
  const lines = loadLineIndex()
  const kvartovi = loadKvartIndex()
  const stops = loadStopIndex()
  const linesUpdated = new Date(lines.generatedAt)
  // The day ZET published the newest change on the page.
  const changesUpdated = new Date(
    CHANGES.reduce((day, c) => (c.published > day ? c.published : day), "")
  )
  const stopsUpdated = new Date(stops.generatedAt)
  return [
    // Honest, stable lastModified (the GTFS feed roll) instead of new Date() on
    // every build — blanket "modified today" reads as freshness spam on a
    // low-trust domain and wastes crawl budget on unchanged pages.
    { url: "https://doseg.hr", lastModified: linesUpdated },
    { url: "https://doseg.hr/karta", lastModified: linesUpdated },
    { url: "https://doseg.hr/o-projektu", lastModified: linesUpdated },
    { url: "https://doseg.hr/statistika", lastModified: linesUpdated },
    { url: "https://doseg.hr/statistika/podaci", lastModified: linesUpdated },
    { url: "https://doseg.hr/promjene", lastModified: changesUpdated },
    { url: "https://doseg.hr/linije", lastModified: linesUpdated },
    { url: "https://doseg.hr/kvartovi", lastModified: linesUpdated },
    { url: "https://doseg.hr/karta-tramvaja", lastModified: linesUpdated },
    { url: "https://doseg.hr/stanice", lastModified: stopsUpdated },
    // Rewritten whenever the ride measurement advances, which is daily.
    { url: "https://doseg.hr/bajs", lastModified: new Date() },
    ...lines.lines.map((l) => ({
      url: `https://doseg.hr/linije/${l.broj}`,
      lastModified: linesUpdated,
    })),
    ...kvartovi.map((k) => ({
      url: `https://doseg.hr/kvartovi/${k.slug}`,
      lastModified: linesUpdated,
    })),
    // All stop pages are in the sitemap: line/stop indexing is confirmed working
    // in GSC (stops entering the serving set), so the long tail is now worth
    // surfacing for discovery rather than gated behind an interchange threshold.
    ...stops.stops.map((s) => ({
      url: `https://doseg.hr/stanice/${s.slug}`,
      lastModified: stopsUpdated,
    })),
  ]
}
