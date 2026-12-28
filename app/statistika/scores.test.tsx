import type { FeatureCollection, Geometry } from "geojson"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { GET as openData } from "@/app/api/open-data/route"
import { getDataDir } from "@/lib/data-dir"
import type { DistrictScoresOutput as ScoreData } from "@/lib/generated"
import { parseJson } from "@/lib/json"
import { loadKvart, loadKvartBoard, loadKvartIndex } from "@/lib/kvart-data"
import {
  buildDistrictMapSvg,
  enrichGeoJSON,
} from "@/scripts/build-district-map-svg"

import { computeEditorialFacts, computePovezanost } from "./editorial/facts"
import {
  AccessibilityGapSection,
  ChoroplethSection,
  HeadlineInsights,
  ScoreMeaningSection,
} from "./hero-section"
import { loadAllData, loadScores } from "./stat-data"

const committed = loadScores()
if (!committed) {
  throw new Error("no committed district scores")
}

/** Other scores for the same kvarts, so a number typed into a page cannot pass
 *  by matching today's data. */
const shifted: ScoreData = {
  ...committed,
  districts: committed.districts.map((d, i) => ({ ...d, score: 97 - i * 6 })),
}

const byName = (districts: Array<{ name: string; score: number }>) =>
  Object.fromEntries(districts.map((d) => [d.name, d.score]))

const people = (list: ScoreData["districts"]) =>
  list.reduce((s, d) => s + (d.population ?? 0), 0).toLocaleString("hr-HR")

const text = (html: string) =>
  html.replaceAll(/<[^>]*>/gu, "").replaceAll(/\s+/gu, " ")

/** What a reader sees on the map: "Trnje: 88/100". */
const mapScores = (html: string) =>
  Object.fromEntries(
    [...html.matchAll(/>([^<>]+): (\d+)\/100/gu)].map((m) => [m[1], +m[2]])
  )

describe.each([
  ["the committed scores", committed],
  ["other scores", shifted],
])("/statistika/podaci with %s", (_, data) => {
  const all = loadAllData(data)
  const map = mapScores(renderToStaticMarkup(<ChoroplethSection data={data} />))
  const onMap = (test: (score: number) => boolean) =>
    data.districts.filter((d) => test(map[d.name]))

  it("draws every kvart on the map with its own score", () => {
    expect(map).toEqual(byName(data.districts))
  })

  it("counts and names in the text what the map shows", () => {
    const headline = text(
      renderToStaticMarkup(
        <HeadlineInsights data={data} base={all.base} bajs={all.bajs} />
      )
    )
    const gap = text(
      renderToStaticMarkup(<AccessibilityGapSection base={all.base} />)
    )
    const good = onMap((score) => score >= 50)
    const poor = onMap((score) => score < 25)
    expect(headline).toContain(
      `${good.length}Od ${data.districts.length} kvartova ima rezultat`
    )
    expect(gap).toContain(`(${people(good)} stan.)`)
    expect(gap).toContain(`(${people(poor)} stan.)`)
    expect(gap).toContain(poor.map((d) => d.name).join(", "))
  })

  it("gives the worst kvart the score it has on the map", () => {
    const { worst } = all.base
    expect(
      text(
        renderToStaticMarkup(
          <ScoreMeaningSection data={data} base={all.base} bajs={all.bajs} />
        )
      )
    ).toContain(`${worst.name} ima rezultat ${map[worst.name]} `)
  })

  it("agrees with the ranking and averages on /statistika", () => {
    const ranking = computePovezanost(data)
    expect(byName(ranking.rows)).toEqual(map)
    expect(ranking.good).toBe(all.base.goodDistricts.length)
    expect(ranking.avg).toBe(all.base.cityWeightedScore)
    expect(computeEditorialFacts(data).ratio).toBe(all.base.ratio)
  })
})

describe("every other place that publishes the scores", () => {
  const expected = byName(committed.districts)
  const all = loadAllData(committed)

  it("/api/open-data", async () => {
    const body = parseJson<ScoreData>(await openData().text())
    expect(byName(body.districts)).toEqual(expected)
  })

  it("district-map.svg, which the 3D map on /statistika is built from", () => {
    const geojson = parseJson<
      FeatureCollection<Geometry | null, { name?: string } | null>
    >(readFileSync(join(getDataDir(), "districts.geojson"), "utf8"))
    const svg = buildDistrictMapSvg(enrichGeoJSON(geojson, committed))
    expect(
      Object.fromEntries(
        [...svg.matchAll(/<title>([^\n<]+)\n(\d+)\/100/gu)].map((m) => [
          m[1],
          +m[2],
        ])
      )
    ).toEqual(expected)
  })

  it("the /kvartovi ranking", () => {
    const board = loadKvartBoard()
    expect(board?.rows.map((r) => [r.name, r.score])).toEqual(
      Object.entries(expected)
    )
    expect(board?.cityAvgScore).toBe(all.base.cityWeightedScore)
  })

  it.each(loadKvartIndex())("/kvartovi/$slug", ({ slug, name }) => {
    const kvart = loadKvart(slug)
    expect(kvart?.score).toBe(expected[name])
    expect(kvart?.cityAvgScore).toBe(all.base.cityWeightedScore)
    const saturday = all.weekend.weekendComparison?.find((w) => w.name === name)
    // The kvart page rounds what is kept, the dashboard what is lost.
    expect(
      Math.abs(
        Number(kvart?.weekendRetentionPct) - 100 - Number(saturday?.change)
      )
    ).toBeLessThan(0.56)
  })
})
