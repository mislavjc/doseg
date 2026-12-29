/** Projection, ZET route slicing and line smoothing. No map styling here. */
import { join } from "node:path"

import { readJson } from "../lib/json"
import { mercatorX, mercatorY } from "../../lib/geo"
import type { LonLat } from "./osm-layers"

export type XY = [number, number]
export interface Frame {
  w: number
  h: number
  /** Metres per CSS pixel. */
  mpp: number
  xy: (p: LonLat) => XY
  lonLat: (p: XY) => LonLat
}

const LAT = 45.8
const M_PER_WORLD = 40_075_016.7 * Math.cos((LAT * Math.PI) / 180)

export interface Pad {
  t: number
  r: number
  b: number
  l: number
}

/** Fit the points inside the padded part of the widest-safe box, then centre. */
export function fitFrame(
  points: Array<LonLat>,
  {
    w,
    h,
    safe,
    pad,
    minMpp,
  }: { w: number; h: number; safe: number; pad: Pad; minMpp: number }
): Frame {
  const xs = points.map((p) => mercatorX(p[0]) * M_PER_WORLD)
  const ys = points.map((p) => mercatorY(p[1]) * M_PER_WORLD)
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)]
  const boxW = safe - pad.l - pad.r
  const boxH = h - pad.t - pad.b
  const mpp = Math.max((x1 - x0) / boxW, (y1 - y0) / boxH, minMpp)
  const cx = (w - safe) / 2 + pad.l + boxW / 2
  const cy = pad.t + boxH / 2
  return {
    w,
    h,
    mpp,
    xy: ([lon, lat]) => [
      (mercatorX(lon) * M_PER_WORLD - (x0 + x1) / 2) / mpp + cx,
      (mercatorY(lat) * M_PER_WORLD - (y0 + y1) / 2) / mpp + cy,
    ],
    lonLat: ([x, y]) => {
      const mx = ((x - cx) * mpp + (x0 + x1) / 2) / M_PER_WORLD
      const my = ((y - cy) * mpp + (y0 + y1) / 2) / M_PER_WORLD
      return [
        mx * 360 - 180,
        (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI,
      ]
    },
  }
}

export const metres = (a: LonLat, b: LonLat) =>
  Math.hypot(
    (a[0] - b[0]) * 111_320 * Math.cos((LAT * Math.PI) / 180),
    (a[1] - b[1]) * 111_320
  )

interface LineFile {
  directions: Array<{
    headsign: string
    shape: Array<LonLat>
    stops: Array<{ name: string; lat: number; lon: number }>
  }>
}
interface GeomFile {
  old: { shape: Array<LonLat> }
  removedStops: LineFile["directions"][number]["stops"]
}

/** A line of today, or "geom/<id>-<line>" for one that no longer runs. */
function readLine(broj: string): LineFile {
  if (!broj.startsWith("geom/")) {
    return readJson<LineFile>(join("data", "linije", `${broj}.json`))
  }
  const { old, removedStops } = readJson<GeomFile>(
    join("data", "promjene", `${broj}.json`)
  )
  return {
    directions: [{ headsign: "old", shape: old.shape, stops: removedStops }],
  }
}

const files = new Map<string, LineFile>()
function lineFile(broj: string): LineFile {
  const known = files.get(broj)
  if (known) {
    return known
  }
  const file = readLine(broj)
  files.set(broj, file)
  return file
}
export function direction(broj: string, toward: string) {
  const d = lineFile(broj).directions.find((x) => x.headsign === toward)
  if (!d) {
    throw new Error(`line ${broj} has no direction "${toward}"`)
  }
  return d
}

/** Where along the shape a point falls: segment index plus fraction. */
export function locate(shape: Array<LonLat>, p: LonLat, after = 0) {
  let best = { at: 0, d: Infinity, pt: shape[0] }
  for (let i = Math.floor(after); i < shape.length - 1; i++) {
    const [a, b] = [shape[i], shape[i + 1]]
    const kx = Math.cos((LAT * Math.PI) / 180)
    const [dx, dy] = [(b[0] - a[0]) * kx, b[1] - a[1]]
    const len2 = dx * dx + dy * dy
    const t =
      len2 === 0
        ? 0
        : Math.min(
            1,
            Math.max(0, ((p[0] - a[0]) * kx * dx + (p[1] - a[1]) * dy) / len2)
          )
    const pt: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    const d = metres(p, pt)
    if (d < best.d - 0.01 && i + t >= after) {
      best = { at: i + t, d, pt }
    }
  }
  return best
}

export function slice(shape: Array<LonLat>, from: number, to: number) {
  const point = (at: number): LonLat => {
    const i = Math.min(Math.floor(at), shape.length - 2)
    const t = at - i
    const [a, b] = [shape[i], shape[i + 1]]
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  }
  const mid = shape.filter((_, i) => i > from && i < to)
  return [point(from), ...mid, point(to)]
}

/** Douglas-Peucker in pixels: drops GPS jitter the eye would read as kinks. */
export function simplify(pts: Array<XY>, tol: number): Array<XY> {
  if (pts.length < 3) {
    return pts
  }
  const [a, b] = [pts[0], pts[pts.length - 1]]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  let [far, max] = [0, 0]
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const d =
      len < 1e-6
        ? Math.hypot(p[0] - a[0], p[1] - a[1])
        : Math.abs(
            (b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])
          ) / len
    if (d > max) {
      ;[far, max] = [i, d]
    }
  }
  if (max <= tol) {
    return [a, b]
  }
  return [
    ...simplify(pts.slice(0, far + 1), tol).slice(0, -1),
    ...simplify(pts.slice(far), tol),
  ]
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** Path data with every corner rounded by up to `radius` pixels. */
export function roundedPath(pts: Array<XY>, radius: number): string {
  const p = pts.filter(
    (q, i) =>
      i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.05
  )
  let d = `M${r1(p[0][0])} ${r1(p[0][1])}`
  for (let i = 1; i < p.length - 1; i++) {
    const toward = (q: XY): XY => {
      const len = Math.hypot(q[0] - p[i][0], q[1] - p[i][1])
      const t = Math.min(radius, len / 2) / len
      return [p[i][0] + (q[0] - p[i][0]) * t, p[i][1] + (q[1] - p[i][1]) * t]
    }
    const [a, b] = [toward(p[i - 1]), toward(p[i + 1])]
    d += `L${r1(a[0])} ${r1(a[1])}Q${r1(p[i][0])} ${r1(p[i][1])} ${r1(b[0])} ${r1(b[1])}`
  }
  const z = p[p.length - 1]
  return `${d}L${r1(z[0])} ${r1(z[1])}`
}
