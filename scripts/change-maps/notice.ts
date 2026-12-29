/** One ZET change as written in notices/<id>.json, in stop and street names,
 *  and where those names are on the ground. */
import type {
  ChangeMapData,
  LineKind,
  StopKind,
} from "../../app/promjene/map-types"
import { direction, locate, metres, slice } from "./geometry"
import type { Pad, XY } from "./geometry"
import type { Side } from "./labels"
import type { Layers, LonLat } from "./osm-layers"
import { walkStreets } from "./streets"

type Where = string | LonLat
export type FrameSize = "phone" | "desktop"
interface FrameSpec {
  h: number
  pad: Pad
  /** Metres per pixel the frame may not go below. */
  min?: number
}
export interface Notice {
  id: string
  alt: string
  fit: Array<Where>
  /** Slopes and 10 m contours, where the hill is part of the story. */
  relief?: boolean
  phone: FrameSpec
  /** The phone's when missing. */
  desktop?: FrameSpec
  points?: Record<
    string,
    LonLat | { streets: [string, string] } | { street: string; nearest: LonLat }
  >
  detours?: Record<
    string,
    {
      streets: Array<string>
      regular: { line: string; toward: string }
      leaves: LonLat
      rejoins: LonLat
    }
  >
  lines: Array<{
    kind: LineKind
    line?: string
    toward?: string
    from?: Where
    to?: Where
    detour?: string
    /** Line numbers on a plate beside the line. */
    tag?: string
    /** Words after the number, such as "za Lukšić". */
    note?: string
    /** Put the number where the line leaves the picture. */
    leaves?: "top" | "bottom"
    /** Words beside the line. {length} becomes "570 m" or "1,7 km". */
    say?: string
    side?: Side
  }>
  stops: Array<{
    name: string
    text?: string
    kind: StopKind
    box?: "new" | "end" | "plain"
    side?: Side
    /** Line number and words under the name of an end stop. */
    badge?: string
    note?: string
    /** Label centre in pixels from the stop, where no side is free. */
    at?: Partial<Record<FrameSize, XY>>
    /** Draw the dot only, everywhere or in one size. */
    quiet?: true | FrameSize
  }>
  places: Array<string>
  streets: Array<string>
  water: Array<string>
  legend: ChangeMapData["legend"]
  note?: string
}

type Resolve = (where: Where) => LonLat

/** The first point two named streets share. Throws when they do not meet. */
function junction(layers: Layers, [one, other]: [string, string]): LonLat {
  const named = (name: string) =>
    layers.ways.filter((w) => w.kind === "road" && w.name === name)
  const refs = new Set(named(other).flatMap((w) => w.refs))
  for (const w of named(one)) {
    const i = w.refs.findIndex((r) => refs.has(r))
    if (i >= 0) {
      return w.pts[i]
    }
  }
  throw new Error(`${one} and ${other} do not meet in OSM`)
}

function onStreet(layers: Layers, street: string, nearest: LonLat): LonLat {
  const spots = layers.ways
    .filter((w) => w.kind === "road" && w.name === street)
    .map((w) => locate(w.pts, nearest))
    .toSorted((a, b) => a.d - b.d)
  if (spots.length === 0) {
    throw new Error(`no street "${street}" in OSM`)
  }
  return spots[0].pt
}

export function resolver(n: Notice, layers: Layers): Resolve {
  const stops = n.lines.flatMap(({ line, toward }) =>
    line !== undefined && toward !== undefined
      ? direction(line, toward).stops
      : []
  )
  return (where) => {
    if (typeof where !== "string") {
      return where
    }
    const p = n.points?.[where]
    if (p !== undefined) {
      if (Array.isArray(p)) {
        return p
      }
      return "streets" in p
        ? junction(layers, p.streets)
        : onStreet(layers, p.street, p.nearest)
    }
    const stop = stops.find((s) => s.name === where)
    if (!stop) {
      throw new Error(`${n.id}: no stop or point "${where}"`)
    }
    return [stop.lon, stop.lat]
  }
}

export const lengthOf = (pts: Array<LonLat>) =>
  pts.slice(1).reduce((sum, p, i) => sum + metres(pts[i], p), 0)

export const inWords = (m: number) =>
  m < 1000
    ? `${Math.round(m / 10) * 10} m`
    : `${(m / 1000).toFixed(1).replace(".", ",")} km`

/** Where a-b crosses c-d, if it does. */
function crossing(a: LonLat, b: LonLat, c: LonLat, d: LonLat): LonLat | null {
  const [rx, ry] = [b[0] - a[0], b[1] - a[1]]
  const [sx, sy] = [d[0] - c[0], d[1] - c[1]]
  const det = rx * sy - ry * sx
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / det
  return t >= 0 && t <= 1 && u >= 0 && u <= 1
    ? [a[0] + rx * t, a[1] + ry * t]
    : null
}

/**
 * A street met on the far carriageway starts a few metres past the bus line.
 * Start it where it crosses that line instead.
 */
function cutAt(path: Array<LonLat>, regular: Array<LonLat>): Array<LonLat> {
  for (let i = 0; i < path.length - 1; i++) {
    if (lengthOf(path.slice(0, i + 1)) > 40) {
      break
    }
    for (let j = 0; j < regular.length - 1; j++) {
      const at = crossing(path[i], path[i + 1], regular[j], regular[j + 1])
      if (at) {
        return [at, ...path.slice(i + 1)]
      }
    }
  }
  return path
}

type NoticeLine = Notice["lines"][number]

function pathOf(
  n: Notice,
  l: NoticeLine,
  layers: Layers,
  at: Resolve
): Array<LonLat> {
  if (l.detour !== undefined) {
    const d = n.detours?.[l.detour]
    if (!d) {
      throw new Error(`${n.id}: no detour "${l.detour}"`)
    }
    const path = walkStreets(layers, d.streets, d.leaves, d.rejoins)
    const { shape } = direction(d.regular.line, d.regular.toward)
    return cutAt(cutAt(path, shape).toReversed(), shape).toReversed()
  }
  const { shape, stops } = direction(l.line ?? "", l.toward ?? "")
  const from = l.from === undefined ? 0 : locate(shape, at(l.from)).at
  const to =
    l.to === undefined ? shape.length - 1 : locate(shape, at(l.to), from).at
  const pts = slice(shape, from, to)
  const last = stops.at(-1)
  const end = pts.at(-1)
  if (l.to === undefined && last && end) {
    const terminus: LonLat = [last.lon, last.lat]
    if (metres(end, terminus) > 40) {
      pts.push(terminus)
    }
  }
  return pts
}

export const geoLines = (n: Notice, layers: Layers, at: Resolve) =>
  n.lines.map((l) => ({ ...l, pts: pathOf(n, l, layers, at) }))
