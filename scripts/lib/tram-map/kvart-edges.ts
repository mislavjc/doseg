/**
 * Kvart boundaries in the network's own geometry (DOSE-16 pass 10): the
 * site's kvarts (data/districts.geojson) cut into the arcs between the
 * points where three kvarts meet or a boundary changes neighbours, each
 * arc warped onto the drawing and schematised once (schematic.ts) into long
 * 0, 45 and 90 degree runs. A boundary two kvarts share is one arc, so
 * neighbours never gap or overlap; every kvart's outline is rebuilt from
 * its arcs.
 *
 * Pass 13: the Sava is a hard edge. An arc that follows the real river runs
 * along the drawn octilinear Sava itself, between the grid points on it
 * nearest its ends, and every arc that meets it starts from those points, so
 * no kvart reaches across the band. Long arcs keep a bend per few km so the
 * big outer kvarts keep their size.
 */

import type { Pt } from "./geometry"
import { toKm } from "./graph"
import { GRID } from "./layout"
import { simplify } from "./octilinear"
import { schematise, toSeg } from "./schematic"
import type { Warp } from "./warp"

export interface Districts {
  features: Array<{
    properties: { name: string }
    geometry: { coordinates: Array<Array<[number, number]>> }
  }>
}

/** The Sava twice: its real centreline (km grid) and the drawn line (map units). */
export interface River {
  km: Array<Pt>
  line: Array<Pt>
}

type XY = [number, number]

/** Each arc: no run under 3 grid, one kept bend per ARC_KM of arc. */
const ARC = { grid: GRID, tol: 3 * GRID, minRun: 3 * GRID }
const ARC_KM = 2.5
/** An arc follows the river when this share of it lies within RIVER_KM of the centreline. */
const RIVER_KM = 0.35
const RIVER_SHARE = 0.6

const keyOf = ([lon, lat]: XY) => `${lon},${lat}`

const km = ([lon, lat]: XY): Pt => {
  const k = toKm(lat, lon)
  return { x: k.gx, y: k.gy }
}

const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)

/** Each ring as its vertices, the closing duplicate dropped. */
function ringsOf(d: Districts) {
  return d.features.flatMap((f, owner) =>
    f.geometry.coordinates.map((ring) => ({ owner, pts: ring.slice(0, -1) }))
  )
}

/** Which kvarts use each edge, as a sorted id list. */
const edge = (a: XY, b: XY) =>
  [keyOf(a), keyOf(b)].toSorted((x, y) => x.localeCompare(y)).join("|")

function edgeOwners(rings: ReturnType<typeof ringsOf>) {
  const owners = new Map<string, Set<number>>()
  for (const { owner, pts } of rings) {
    pts.forEach((p, i) => {
      const e = edge(p, pts[(i + 1) % pts.length])
      owners.set(e, (owners.get(e) ?? new Set()).add(owner))
    })
  }
  return (from: XY, to: XY) =>
    [...(owners.get(edge(from, to)) ?? [])].toSorted((a, b) => a - b).join(",")
}

/** Ring indices where an arc starts: a change of neighbour, or the first vertex. */
function cuts(pts: Array<XY>, side: (a: XY, b: XY) => string) {
  const n = pts.length
  const at = pts.flatMap((p, i) =>
    side(pts[(i - 1 + n) % n], p) === side(p, pts[(i + 1) % n]) ? [] : [i]
  )
  return at.length > 0 ? at : [0]
}

/** A ring cut into its arcs, each closed by the next arc's first vertex. */
function partsOf(pts: Array<XY>, side: (a: XY, b: XY) => string) {
  const starts = cuts(pts, side)
  return starts.map((s, j) => {
    const e = starts[(j + 1) % starts.length]
    const len =
      (e - s + pts.length) % pts.length > 0
        ? (e - s + pts.length) % pts.length
        : pts.length
    return Array.from({ length: len + 1 }, (_, i) => pts[(s + i) % pts.length])
  })
}

/** Every grid point on the drawn river, with how far along it lies. */
function riverGrid(line: Array<Pt>) {
  const out: Array<{ p: Pt; seg: number; along: number }> = []
  let along = 0
  line.slice(1).forEach((b, seg) => {
    const a = line[seg]
    const steps = Math.max(
      1,
      Math.round(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / GRID)
    )
    for (let i = 0; i < steps; i++) {
      const p = {
        x: a.x + ((b.x - a.x) * i) / steps,
        y: a.y + ((b.y - a.y) * i) / steps,
      }
      out.push({ p, seg, along: along + dist(a, p) })
    }
    along += dist(a, b)
  })
  const last = line[line.length - 1]
  out.push({ p: last, seg: line.length - 2, along })
  return out
}

type Station = ReturnType<typeof riverGrid>[number]

/** The drawn river between two of its points, in the order given. */
function between(line: Array<Pt>, a: Station, b: Station): Array<Pt> {
  if (a.along > b.along) {
    return between(line, b, a).toReversed()
  }
  return [a.p, ...line.slice(a.seg + 1, b.seg + 1), b.p].filter(
    (p, i, v) => i === 0 || dist(v[i - 1], p) > 1e-6
  )
}

export interface KvartEdges {
  /** Snapped boundary arcs, map units. */
  arcs: Array<Array<XY>>
  /**
   * Each kvart's outline rebuilt from the snapped arcs, and its real outline
   * warped but not snapped, so names can be held inside both.
   */
  kvarts: Array<{
    name: string
    rings: Array<Array<XY>>
    real: Array<Array<XY>>
  }>
}

export function kvartEdges(
  d: Districts,
  forward: Warp,
  river: River
): KvartEdges {
  const toMap = (p: XY): Pt => forward(km(p))
  const rings = ringsOf(d)
  const side = edgeOwners(rings)
  const ringParts = rings.map(({ owner, pts }) => ({
    owner,
    parts: partsOf(pts, side),
  }))
  const onRiver = (part: Array<XY>) =>
    part.filter(
      (p) =>
        Math.min(
          ...river.km.slice(1).map((b, i) => toSeg(km(p), river.km[i], b))
        ) < RIVER_KM
    ).length >=
    RIVER_SHARE * part.length
  const grid = riverGrid(river.line)
  const nearest = (p: Pt) =>
    grid.reduce((best, s) => (dist(s.p, p) < dist(best.p, p) ? s : best))
  const pinned = new Map<string, Station>()
  for (const part of ringParts
    .flatMap((r) => r.parts)
    .filter((p) => onRiver(p))) {
    for (const end of [part[0], part[part.length - 1]]) {
      pinned.set(keyOf(end), nearest(toMap(end)))
    }
  }
  const arcs: Array<Array<XY>> = []
  const index = new Map<string, number>()
  const snap = (part: Array<XY>): Array<Pt> => {
    const [a, b] = [
      pinned.get(keyOf(part[0])),
      pinned.get(keyOf(part[part.length - 1])),
    ]
    if (a !== undefined && b !== undefined && onRiver(part)) {
      return between(river.line, a, b)
    }
    const src = part.map((p) => toMap(p))
    src[0] = a?.p ?? src[0]
    src[src.length - 1] = b?.p ?? src[src.length - 1]
    const length = part
      .slice(1)
      .reduce((s, p, i) => s + dist(km(part[i]), km(p)), 0)
    return schematise(src, {
      ...ARC,
      inner: Math.max(1, Math.round(length / ARC_KM)),
    })
  }
  const outlines = ringParts.map(({ owner, parts }) => {
    const ring = parts.flatMap((part) => {
      const fwd = part.map((p) => keyOf(p)).join(";")
      const back = part
        .toReversed()
        .map((p) => keyOf(p))
        .join(";")
      let id = index.get(fwd) ?? index.get(back)
      if (id === undefined) {
        id = arcs.length
        arcs.push(snap(part).map((p): XY => [Math.round(p.x), Math.round(p.y)]))
        index.set(fwd, id)
      }
      const arc = arcs[id]
      const along = index.get(fwd) === id ? arc : arc.toReversed()
      return along.slice(0, -1)
    })
    return { owner, ring }
  })
  return {
    arcs,
    kvarts: d.features.map((f, i) => ({
      name: f.properties.name,
      rings: outlines.filter((o) => o.owner === i).map((o) => o.ring),
      real: f.geometry.coordinates.map((ring) =>
        simplify(
          ring.slice(0, -1).map((p) => toMap(p)),
          GRID / 4
        ).map((p): XY => [Math.round(p.x), Math.round(p.y)])
      ),
    })),
  }
}
