import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match"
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

describe("links that end in invisible characters", () => {
  // Next matches redirect sources against the still-encoded request path.
  const matchers = redirects
    .filter((r) => r.source.includes("%E2%81%A"))
    .map((r) => getPathMatch(r.source, { strict: true }))
  const cleaned = (path: string) => {
    for (const matcher of matchers) {
      const match = matcher(path)
      if (match !== false) {
        return `/${match.path}`
      }
    }
    return null
  }

  it.each([
    "\u2060\uFFFC",
    "\u200B",
    "\u200C",
    "\u200D",
    "\u200E",
    "\u200F",
    "\uFEFF",
    "\u00A0",
    " ",
    " \u200B \uFFFC",
  ])("strips %j from any page", (ending) => {
    const suffix = encodeURIComponent(ending)
    for (const path of ["/karta", "/linije/109", "/stanice/%C5%A1kola"]) {
      expect(cleaned(path + suffix)).toBe(path)
      expect(cleaned(path + suffix.toLowerCase())).toBe(path)
      expect(cleaned(`${path}/${suffix}`)).toBe(path)
    }
    expect(cleaned(`/${suffix}`)).toBe("/")
  })

  it("leaves clean addresses alone", () => {
    const clean = [
      ...pages,
      "/",
      "/karta",
      "/statistika/podaci",
      "/nepostoji",
      "/%C5%A1kola",
      "/a%20b",
      "/a%E2%81%A0b",
      "/%E2%81%A0/b",
    ]
    expect(clean.filter((path) => cleaned(path) !== null)).toEqual([])
  })

  it("stays fast on a long run in the middle of a path", () => {
    const start = performance.now()
    expect(cleaned(`/${"%20".repeat(5000)}x`)).toBeNull()
    expect(performance.now() - start).toBeLessThan(100)
  })
})
