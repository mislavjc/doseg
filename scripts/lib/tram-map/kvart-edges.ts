/**
 * Kvart boundaries in the network's own geometry (DOSE-16 pass 10): the
 * site's kvarts (data/districts.geojson) cut into the arcs between the
 * points where three kvarts meet or a boundary changes neighbours, each
 * arc warped onto the drawing and snapped once to 0, 45 and 90 degree
 * runs on the network grid. A boundary two kvarts share is one arc, so
 * neighbours never gap or overlap; every kvart's outline is rebuilt from
 * its arcs.
 */

import type { Pt } from "./geometry"
import { toKm } from "./graph"
import { GRID } from "./layout"
import { octilinear, simplify } from "./octilinear"
import type { Warp } from "./warp"

interface Districts {
  features: Array<{
    properties: { name: string }
    geometry: { coordinates: Array<Array<[number, number]>> }
  }>
}

type XY = [number, number]

const TOL = GRID / 2

const keyOf = ([lon, lat]: XY) => `${lon},${lat}`

/** Each ring as its vertices, the closing duplicate dropped. */
function ringsOf(d: Districts) {
  return d.features.flatMap((f, owner) =>
    f.geometry.coordinates.map((ring) => ({ owner, pts: ring.slice(0, -1) }))
  )
}

/** Which kvarts use each edge, as a sorted id list. */
function edgeOwners(rings: ReturnType<typeof ringsOf>) {
  const owners = new Map<string, Set<number>>()
  for (const { owner, pts } of rings) {
    pts.forEach((p, i) => {
      const e = [keyOf(p), keyOf(pts[(i + 1) % pts.length])]
        .toSorted((a, b) => a.localeCompare(b))
        .join("|")
      owners.set(e, (owners.get(e) ?? new Set()).add(owner))
    })
  }
  return (from: XY, to: XY) =>
    [
      ...(owners.get(
        [keyOf(from), keyOf(to)]
          .toSorted((a, b) => a.localeCompare(b))
          .join("|")
      ) ?? []),
    ]
      .toSorted((a, b) => a - b)
      .join(",")
}

/** Ring indices where an arc starts: a change of neighbour, or the first vertex. */
function cuts(pts: Array<XY>, side: (a: XY, b: XY) => string) {
  const n = pts.length
  const at = pts.flatMap((p, i) =>
    side(pts[(i - 1 + n) % n], p) === side(p, pts[(i + 1) % n]) ? [] : [i]
  )
  return at.length > 0 ? at : [0]
}

export interface KvartEdges {
  /** Snapped boundary arcs, map units. */
  arcs: Array<Array<XY>>
  /** Each kvart's outline rebuilt from the snapped arcs. */
  kvarts: Array<{ name: string; rings: Array<Array<XY>> }>
}

export function kvartEdges(d: Districts, forward: Warp): KvartEdges {
  const toMap = ([lon, lat]: XY): Pt => {
    const km = toKm(lat, lon)
    return forward({ x: km.gx, y: km.gy })
  }
  const node = (p: XY): Pt => {
    const m = toMap(p)
    return {
      x: Math.round(m.x / GRID) * GRID,
      y: Math.round(m.y / GRID) * GRID,
    }
  }
  const rings = ringsOf(d)
  const side = edgeOwners(rings)
  const arcs: Array<Array<XY>> = []
  const index = new Map<string, number>()
  const outlines = rings.map(({ owner, pts }) => {
    const starts = cuts(pts, side)
    const parts = starts.map((s, j) => {
      const e = starts[(j + 1) % starts.length]
      const len =
        (e - s + pts.length) % pts.length > 0
          ? (e - s + pts.length) % pts.length
          : pts.length
      return Array.from(
        { length: len + 1 },
        (_, i) => pts[(s + i) % pts.length]
      )
    })
    const ring = parts.flatMap((part) => {
      const fwd = part.map((p) => keyOf(p)).join(";")
      const back = part
        .toReversed()
        .map((p) => keyOf(p))
        .join(";")
      const known = index.get(fwd) ?? index.get(back)
      let id = known
      if (id === undefined) {
        const [a, b] = [node(part[0]), node(part.at(-1) ?? part[0])]
        const inner = simplify(
          part.map((p) => toMap(p)),
          TOL
        ).slice(1, -1)
        const snapped = octilinear([a, ...inner, b], false, GRID) ?? [a, b]
        id = arcs.length
        arcs.push(snapped.map((p): XY => [Math.round(p.x), Math.round(p.y)]))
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
    })),
  }
}
