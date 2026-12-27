import { describe, expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { loadStopData, loadStopIndex } from "@/lib/stop-data"
import nextConfig from "@/next.config.mjs"

const redirects = (await nextConfig.redirects?.()) ?? []
const sources = new Set(redirects.map((r) => r.source))

const pages = new Set([
  ...loadStopIndex()
    .stops.filter((s) => loadStopData(s.slug))
    .map((s) => `/stanice/${s.slug}`),
  ...loadLineIndex()
    .lines.filter((l) => loadLineData(l.broj))
    .map((l) => `/linije/${l.broj}`),
])

const isStopOrLine = (path: string) => /^\/(?:stanice|linije)\//u.test(path)
const pathOf = (url: string) => new URL(url, "https://doseg.hr").pathname

describe("next.config redirects", () => {
  it("sends stop and line redirects to pages in the committed data", () => {
    const targets = redirects
      .map((r) => pathOf(r.destination))
      .filter((path) => isStopOrLine(path))
    expect(targets.length).toBeGreaterThan(0)
    expect(targets.filter((path) => !pages.has(path))).toEqual([])
  })

  it("never shadows an existing stop or line page", () => {
    const retired = [...sources].filter((s) => isStopOrLine(s))
    // A pattern source could swallow live pages without equalling any of them.
    expect(retired.filter((s) => !/^\/[a-z]+\/[a-z0-9-]+$/u.test(s))).toEqual(
      []
    )
    expect(retired.filter((s) => pages.has(s))).toEqual([])
  })

  it("reaches the final address in one hop, so no chains or loops", () => {
    const chained = redirects.filter((r) => sources.has(pathOf(r.destination)))
    expect(chained).toEqual([])
  })
})
