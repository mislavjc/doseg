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
export interface Notice {
  id: string
  alt: string
  fit: Array<Where>
  phone: { h: number; pad: Pad }
  desktop: { h: number; pad: Pad }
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
    /** Line numbers in a small box beside the line. */
    tag?: string
    /** Plain words beside the line, such as "ne vozi". */
    say?: string
    side?: Side
  }>
  stops: Array<{
    name: string
    text?: string
    kind: StopKind
    box?: "new" | "end" | "plain"
    side?: Side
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
    return walkStreets(layers, d.streets, d.leaves, d.rejoins)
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
