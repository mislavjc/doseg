import { describe, expect, it } from "vitest"

import { loadTramMap } from "@/lib/tram-map-data"
import { openingView } from "./framing"
import type { Box } from "./label-placement"
import {
  GAP,
  labelAt,
  markBox,
  obstacles,
  placeLabels,
} from "./label-placement"

const map = loadTramMap()
const obs = obstacles(map)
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

/** Gap between two boxes, 0 when they touch or overlap. */
function gapBetween(a: Box, b: Box) {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2])
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3])
  return Math.hypot(dx, dy)
}

describe.each(Object.entries(ZOOMS))("station labels at %s", (_, k) => {
  const placed = placeLabels(map.stations, obs, k)
  const shown = map.stations
    .filter((s) => placed.has(s.id))
    .map((s) => ({
      s,
      box: labelAt(s, placed.get(s.id) ?? 0, k, map.lineWidth).box,
    }))

  it("anchors every label one gap from its own mark", () => {
    const far = shown.filter(
      ({ s, box }) =>
        Math.abs(gapBetween(box, markBox(s, map.lineWidth)) * k - GAP) > 0.5
    )
    expect(far.map(({ s }) => s.name)).toEqual([])
  })

  it("never overlaps two labels", () => {
    const hits = shown.flatMap((a, i) =>
      shown
        .slice(i + 1)
        .filter((b) => gapBetween(a.box, b.box) === 0)
        .map((b) => `${a.s.name} / ${b.s.name}`)
    )
    expect(hits).toEqual([])
  })
})

describe("the desktop opening view", () => {
  it("names every terminus and interchange", () => {
    const placed = placeLabels(map.stations, obs, ZOOMS["desktop fit"])
    const missing = map.stations
      .filter((s) => s.kind !== "tick")
      .filter((s) => !placed.has(s.id))
    expect(missing.map((s) => s.name)).toEqual([])
  })
})
