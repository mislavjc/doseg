import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import { readJson } from "../json"
import type { Context, Drawn } from "./layout"
import { GRID, SPACING } from "./layout"
import type { Pt } from "./geometry"
import { toKm } from "./graph"
import { octilinear, rounded, segPath, simplify } from "./octilinear"
import { stitch } from "./osm-shapes"
import { stopWarps } from "./warp"

/**
 * The Sava as a stylised band. The real centreline (OSM, cached) is carried
 * into map space by the stop-fitted warp, smoothed, then schematised like
 * the tram lines: octilinear runs on the grid with wide rounded bends.
 * Stations that land on the wrong bank are counted.
 */

const OVERPASS = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
const QUERY =
  '[out:json][timeout:60];way["waterway"="river"]["name"="Sava"](45.70,15.80,45.85,16.15);out geom;'
const BAND = 26
/** How far the smoothed centreline may stray before it becomes a run. */
const SIMPLIFY = 10
/** Corner radius of the river's bends, wider than the tram lines'. */
const BEND = 90

export interface RiverResult {
  d: string
  width: number
  sideErrors: number
  /** Extent of the band, so the view box can hold all of it. */
  bounds: { x0: number; y0: number; x1: number; y1: number }
}

export async function loadSava(cachePath: string): Promise<Array<Pt>> {
  if (!existsSync(cachePath)) {
    const res = await fetch(OVERPASS, {
      method: "POST",
      body: new URLSearchParams({ data: QUERY }),
    })
    if (!res.ok) {
      throw new Error(`Overpass ${res.status}`)
    }
    mkdirSync(dirname(cachePath), { recursive: true })
    writeFileSync(cachePath, await res.text())
  }
  const json = readJson<{
    elements: Array<{ geometry: Array<{ lat: number; lon: number }> }>
  }>(cachePath)
  const pts = json.elements.flatMap((e) =>
    e.geometry.map((g) => toKm(g.lat, g.lon))
  )
  return pts.map((p) => ({ x: p.gx, y: p.gy })).toSorted((a, b) => a.x - b.x)
}

/**
 * The Sava as one ordered course, west to east: its ways stitched end to
 * end in OSM order. loadSava's x-sorted cloud is enough for the router's
 * bank test, but scrambles the meanders where the river runs north-south.
 */
export function savaCourse(cachePath: string): Array<Pt> {
  const json = readJson<{
    elements: Array<{ geometry: Array<{ lat: number; lon: number }> }>
  }>(cachePath)
  const course = stitch(json.elements.map((e) => e.geometry)).reduce((a, b) =>
    b.length > a.length ? b : a
  )
  const pts = course.map((g) => {
    const k = toKm(g.lat, g.lon)
    return { x: k.gx, y: k.gy }
  })
  return pts[0].x > pts[pts.length - 1].x ? pts.toReversed() : pts
}

export function chaikin(pts: Array<Pt>, rounds: number): Array<Pt> {
  let cur = pts
  for (let r = 0; r < rounds; r++) {
    const next: Array<Pt> = [cur[0]]
    for (let i = 1; i < cur.length; i++) {
      const [a, b] = [cur[i - 1], cur[i]]
      next.push(
        { x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y },
        { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y }
      )
    }
    next.push(cur.at(-1) ?? cur[0])
    cur = next
  }
  return cur
}

const yAt = (line: Array<Pt>, x: number) => {
  for (let i = 1; i < line.length; i++) {
    if (line[i].x >= x) {
      const t = (x - line[i - 1].x) / (line[i].x - line[i - 1].x || 1)
      return line[i - 1].y + t * (line[i].y - line[i - 1].y)
    }
  }
  return line.at(-1)?.y ?? 0
}

/** Per station, whether it lies south of the river centreline. */
export function southBank(
  stations: Array<{ gx: number; gy: number }>,
  sava: Array<Pt>
): Array<boolean> {
  return stations.map((s) => s.gy > yAt(sava, s.gx))
}

/**
 * The real centreline carried onto the drawing by the same stop-fitted warp
 * as the background (warp.ts), so the river bends with the schematic.
 */
function projectSava(ctx: Context, d: Drawn, sava: Array<Pt>): Array<Pt> {
  const real = ctx.net.stations.map((s) => ({ x: s.gx, y: s.gy }))
  const { forward } = stopWarps(real, d.pos)
  return sava.map((p) => forward(p)).toSorted((a, b) => a.x - b.x)
}

/**
 * The band follows the real Sava wherever the drawing leaves room for it,
 * and otherwise is pushed into the corridor between the drawn north-bank
 * tracks and the drawn south-bank stations, so every station stays on its
 * real bank.
 */
export function riverFor(ctx: Context, sava: Array<Pt>) {
  return (d: Drawn): RiverResult => {
    const real = projectSava(ctx, d, sava)
    const north: Array<[Pt, Pt]> = []
    d.routes.forEach((r, ci) => {
      const c = ctx.net.chains[ci]
      const seq = [c.a, ...c.mids, c.b]
      if (seq.every((v) => !ctx.south[v])) {
        north.push(...r.slice(1).map((b, i): [Pt, Pt] => [r[i], b]))
      }
    })
    const southPts = d.pos.filter((_, v) => ctx.south[v])
    const xs = d.pos.map((p) => p.x)
    const [minX, maxX] = [Math.min(...xs) - SPACING, Math.max(...xs) + SPACING]
    const window = SPACING * 1.5
    const samples: Array<Pt> = []
    const bands: Array<[number, number]> = []
    for (let x = minX; x <= maxX; x += GRID) {
      const yN = northEdge(north, x, window)
      const yS = Math.min(
        Infinity,
        ...southPts.filter((p) => Math.abs(p.x - x) < window).map((p) => p.y)
      )
      const lo = yN === -Infinity ? yS - HUG : yN + CLEAR
      const hi =
        yS === Infinity
          ? Math.max(lo, northEdge(north, x, REACH)) + HUG
          : yS - CLEAR
      const want = Number.isFinite(lo)
        ? yAt(real, x)
        : (samples.at(-1)?.y ?? yAt(real, x))
      const band: [number, number] =
        lo > hi ? [(yN + yS) / 2, (yN + yS) / 2] : [lo, hi]
      bands.push(band)
      samples.push({ x, y: Math.max(band[0], Math.min(band[1], want)) })
    }
    const clamp = (pts: Array<Pt>) =>
      pts.map((p, k) => ({
        x: p.x,
        y: Math.max(bands[k][0], Math.min(bands[k][1], p.y)),
      }))
    let settled = clamp(smoothY(samples, 4))
    for (let round = 0; round < 8; round++) {
      settled = clamp(smoothY(settled, 2))
    }
    const smooth = chaikin(settled, 3)
    const runs =
      octilinear(simplify(smooth, SIMPLIFY), false, GRID / 2) ?? smooth
    let sideErrors = 0
    ctx.net.stations.forEach((_, i) => {
      if (ctx.south[i] !== d.pos[i].y > yAt(runs, d.pos[i].x)) {
        sideErrors++
      }
    })
    const dPath = segPath(rounded(runs, BEND, false))
    const ys = runs.map((p) => p.y)
    return {
      d: dPath,
      width: BAND,
      sideErrors,
      bounds: {
        x0: minX - BAND / 2,
        y0: Math.min(...ys) - BAND / 2,
        x1: maxX + BAND / 2,
        y1: Math.max(...ys) + BAND / 2,
      },
    }
  }
}

const CLEAR = 30
/**
 * Where only one bank has track, the band stays within HUG of it: of the
 * southernmost north-bank track within REACH, so it runs below the whole
 * neighbourhood rather than up between its branches.
 */
const HUG = 70
const REACH = 600

/** Lowest (southernmost) north-bank track within w of x. */
function northEdge(north: Array<[Pt, Pt]>, x: number, w: number) {
  let yN = -Infinity
  for (const [a, b] of north) {
    if (Math.max(a.x, b.x) < x - w || Math.min(a.x, b.x) > x + w) {
      continue
    }
    const t =
      a.x === b.x ? 0.5 : Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)))
    yN = Math.max(
      yN,
      a.y + t * (b.y - a.y),
      Math.abs(a.x - b.x) < 1 ? Math.max(a.y, b.y) : -Infinity
    )
  }
  return yN
}

function smoothY(pts: Array<Pt>, radius: number): Array<Pt> {
  return pts.map((p, i) => {
    const win = pts.slice(Math.max(0, i - radius), i + radius + 1)
    return { x: p.x, y: win.reduce((a, q) => a + q.y, 0) / win.length }
  })
}
