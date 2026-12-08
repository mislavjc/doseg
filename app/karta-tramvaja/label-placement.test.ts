import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { loadTramMap } from "@/lib/tram-map-data"
import { openingView } from "./framing"
import type { Box } from "./label-placement"
import {
  attachment,
  CENTRE_RATIO,
  SPAN,
  centre,
  CLEAR,
  GAP,
  gapBetween,
  LEADING,
  labelFont,
  markBox,
  obstacles,
  placeLabels,
  textWidth,
  vertexRuns,
} from "./label-placement"
import { StationLabels } from "./station-labels"

const map = loadTramMap()
type Station = (typeof map.stations)[number]
const [, , vw, vh] = map.viewBox

/** Screen pixels per map unit at a viewport's opening view. */
function openingZoom(width: number, height: number) {
  return Math.min(width / vw, height / vh) * openingView(map)(width, height).s
}

const ZOOMS = {
  "desktop fit": openingZoom(1440, 900),
  "desktop one step in": openingZoom(1440, 900) * 1.3,
  mobile: openingZoom(390, 844),
}

/**
 * The labels StationLabels renders at zoom k, each with its box in map units
 * read back from the markup: the text's translate, at its font's size.
 */
function rendered(k: number) {
  const html = renderToStaticMarkup(
    createElement(StationLabels, { data: map, k, activeLine: null })
  )
  const byName = Map.groupBy(map.stations, (s) => s.name)
  return [
    ...html.matchAll(/translate\(([-\d.e]+) ([-\d.e]+)\)[^>]*>(.*?)<\/text>/gu),
  ].map(([, x, y, inner]) => {
    const lines = [...inner.matchAll(/>([^<]+)</gu)].map((m) => m[1])
    const name = lines.join(" ")
    const s = byName.get(name)?.[0]
    if (s === undefined) {
      throw new Error(`no station named ${name}`)
    }
    const f = labelFont(s)
    const width = Math.max(...lines.map((l) => textWidth(s, l)))
    const depth = f.descent + (lines.length - 1) * LEADING
    const [ax, ay] = [Number(x), Number(y)]
    const box: Box = [ax, ay - f.ascent / k, ax + width / k, ay + depth / k]
    return { name, box, own: byName.get(name) ?? [] }
  })
}

/**
 * The other stations a rendered label reads as: one whose mark lies within
 * CLEAR of its own distance from where the label attaches, or a terminus
 * or interchange within two gaps of the label anywhere, or within a line
 * of text of it and not clearly farther from its middle than its own mark.
 */
function misreadings(l: ReturnType<typeof rendered>[number], k: number) {
  const own = markBox(l.own[0], map.lineWidth)
  const at = attachment(l.box, own)
  const reach = gapBetween(at, own) * k + CLEAR - 0.5
  const close = (s: Station) =>
    gapBetween(at, markBox(s, map.lineWidth)) * k < reach
  const mid = centre(l.box)
  const pull = gapBetween(mid, own) * CENTRE_RATIO * 0.99
  const spans = (s: Station) => {
    const gap = gapBetween(l.box, markBox(s, map.lineWidth)) * k
    return (
      s.kind !== "tick" &&
      (gap < 2 * GAP - 0.5 ||
        (gap < SPAN - 0.5 && gapBetween(mid, markBox(s, map.lineWidth)) < pull))
    )
  }
  return map.stations
    .filter((s) => s.name !== l.name && (close(s) || spans(s)))
    .map((s) => `${l.name} reads as ${s.name}`)
}

/** Day-line segments, each grown by half a line width. */
const segments = map.lines
  .filter((l) => !l.isNight)
  .flatMap((l) =>
    vertexRuns(l.d).flatMap((run) =>
      run.slice(1).map(([x, y], i) => [run[i][0], run[i][1], x, y] as const)
    )
  )

/** Whether a segment grown by r reaches into box b (sampled every unit). */
function crosses(
  [x1, y1, x2, y2]: readonly [number, number, number, number],
  b: Box
) {
  const r = map.lineWidth / 2
  const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1))
  return Array.from({ length: n + 1 }, (_, i) => i / Math.max(n, 1)).some(
    (t) => {
      const [x, y] = [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]
      return x > b[0] - r && x < b[2] + r && y > b[1] - r && y < b[3] + r
    }
  )
}

describe.each(Object.entries(ZOOMS))("station labels at %s", (_, k) => {
  const shown = rendered(k)
  const gapToOwn = (l: (typeof shown)[number]) =>
    Math.min(
      ...l.own.map((s) => gapBetween(l.box, markBox(s, map.lineWidth)))
    ) * k

  it("renders labels", () => {
    expect(shown.length).toBeGreaterThan(20)
  })

  it("anchors every label one gap from its own mark", () => {
    const far = shown.filter((l) => Math.abs(gapToOwn(l) - GAP) > 0.5)
    expect(far.map((l) => l.name)).toEqual([])
  })

  it("reads as its own stop, never a neighbour's", () => {
    expect(shown.flatMap((l) => misreadings(l, k))).toEqual([])
  })

  it("never sets a label across a line", () => {
    const across = shown.filter((l) => segments.some((s) => crosses(s, l.box)))
    expect(across.map((l) => l.name)).toEqual([])
  })

  it("never overlaps two labels", () => {
    const hits = shown.flatMap((a, i) =>
      shown
        .slice(i + 1)
        .filter((b) => gapBetween(a.box, b.box) === 0)
        .map((b) => `${a.name} / ${b.name}`)
    )
    expect(hits).toEqual([])
  })
})

describe("the desktop opening view", () => {
  const k = ZOOMS["desktop fit"]
  const placed = placeLabels(map.stations, obstacles(map), k)
  const named = new Set(
    map.stations.filter((s) => placed.has(s.id)).map((s) => s.name)
  )
  const missing = map.stations.filter(
    (s) => s.kind !== "tick" && !named.has(s.name)
  )
  const closer = placeLabels(map.stations, obstacles(map), k * 1.3)
  const missingCloser = map.stations.filter(
    (s) => s.kind !== "tick" && !closer.has(s.id)
  )
  /**
   * A terminus or interchange with another one closer than its own name is
   * long: both names compete for the same few spots at this zoom.
   */
  const crowded = (s: (typeof map.stations)[number]) =>
    map.stations.some(
      (t) =>
        t.kind !== "tick" &&
        t.name !== s.name &&
        gapBetween(markBox(s, map.lineWidth), markBox(t, map.lineWidth)) * k <
          labelFont(s).width
    )

  it("names every terminus", () => {
    const termini = missing.filter((s) => s.kind === "terminal")
    expect(termini.map((s) => s.name)).toEqual([])
  })

  it("names every interchange that is not crowded", () => {
    const open = missing.filter((s) => !crowded(s))
    expect(open.map((s) => s.name)).toEqual([])
  })

  it("hides at most two crowded interchanges", () => {
    expect(missing.length).toBeLessThanOrEqual(2)
  })

  it("names every terminus and interchange one zoom step in", () => {
    expect(missingCloser.map((s) => s.name)).toEqual([])
  })
})
