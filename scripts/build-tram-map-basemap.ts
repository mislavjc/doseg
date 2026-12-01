/**
 * Background for /karta-tramvaja, drawn in the schematic's own language.
 *
 *   bun scripts/build-tram-map-basemap.ts
 *
 * Main streets (motorway to tertiary, scripts/lib/osm-basemap.ts) and a few
 * landmarks (Maksimir, Bundek, Jarun, Mirogoj, the Lenuci horseshoe parks,
 * Gornji grad) are pulled into schematic space by the stop-fitted thin-plate
 * spline (scripts/lib/tram-map/warp.ts), then snapped to octilinear runs on
 * the drawing grid with rounded corners (octilinear.ts), like the tram lines.
 * Streets fade out away from the network in three steps. Run after
 * scripts/build-tram-map.ts; it reads the committed layout.
 *
 * Writes data/karta-tramvaja/background.json.
 */

import { existsSync, writeFileSync } from "node:fs"

import { readJson } from "./lib/json"
import { loadBasemap } from "./lib/osm-basemap"
import type { Basemap } from "./lib/osm-basemap"
import { fromKm, loadNetwork, toKm } from "./lib/tram-map/graph"
import type { Pt } from "./lib/tram-map/geometry"
import { GRID } from "./lib/tram-map/layout"
import type { Seg } from "./lib/tram-map/octilinear"
import {
  octilinear,
  rounded,
  segPath,
  simplify,
} from "./lib/tram-map/octilinear"
import type { Warp } from "./lib/tram-map/warp"
import { stopWarps } from "./lib/tram-map/warp"
import type { TramMapBackground, TramMapLayout } from "@/lib/tram-map-layout"

const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"
const OUT_JSON = "data/karta-tramvaja/background.json"
const LANDMARKS = ".cache/tram-map/landmarks-v2.json"
const OVERPASS = "https://overpass-api.de/api/interpreter"

/** Street classes kept, as osm-basemap.ts numbers them: motorway to tertiary. */
const MAX_CLASS = 5
const RAMP = 1
/** Half the station grid, so streets share the tram lines' lattice. */
const SNAP = GRID / 2
/** Corner radii: streets like the tram lines, landmarks tighter. */
const STREET_BEND = 20
const AREA_BEND = 10
/** Source wiggle (map units) a run may absorb before it bends. */
const STREET_TOL = 7
const AREA_TOL = 5
/** Streets shorter than this after snapping are dropped as noise. */
const MIN_STREET = 40
/** Fade steps by distance from the nearest stop; nothing beyond the last. */
const TIERS = [110, 185, 260]
/** Longest straight piece judged as one, so fades step along long runs. */
const PIECE = 24

/** OSM ids of the landmark shapes. */
const PARKS = {
  way: [
    29_023_160, 35_866_855, 141_581_857, 203_987_011, 210_980_637, 210_980_638,
    435_637_069, 780_197_364, 1_079_006_825,
  ],
  relation: [1_147_778, 14_183_357],
}
const WATER = { way: [] as Array<number>, relation: [2_149_852, 4_030_503] }
const OLD_TOWN = { way: [397_593_718], relation: [] as Array<number> }

interface LatLon {
  lat: number
  lon: number
}

interface Element {
  type: "way" | "relation"
  id: number
  geometry?: Array<LatLon>
  members?: Array<{ type: string; role: string; geometry?: Array<LatLon> }>
}

async function landmarks(): Promise<Array<Element>> {
  if (!existsSync(LANDMARKS)) {
    const ids = (t: "way" | "relation") =>
      [PARKS, WATER, OLD_TOWN].flatMap((g) => g[t]).join(",")
    const query = `[out:json][timeout:90];(way(id:${ids("way")});relation(id:${ids("relation")}););out geom;`
    const res = await fetch(OVERPASS, {
      method: "POST",
      headers: { "User-Agent": "doseg-build" },
      body: new URLSearchParams({ data: query }),
    })
    if (!res.ok) {
      throw new Error(`Overpass ${res.status}`)
    }
    writeFileSync(LANDMARKS, await res.text())
  }
  return readJson<{ elements: Array<Element> }>(LANDMARKS).elements
}

const same = (a: LatLon, b: LatLon) => a.lat === b.lat && a.lon === b.lon

/** Join a relation's member ways of one role into closed rings. */
function stitch(parts: Array<Array<LatLon>>): Array<Array<LatLon>> {
  const open = parts.filter((p) => p.length > 1)
  const rings: Array<Array<LatLon>> = []
  while (open.length > 0) {
    const ring = [...(open.shift() ?? [])]
    for (;;) {
      const end = ring.at(-1) ?? ring[0]
      const i = same(ring[0], end)
        ? -1
        : open.findIndex((p) => same(p[0], end) || same(p.at(-1) ?? end, end))
      if (i < 0) {
        break
      }
      const [p] = open.splice(i, 1)
      ring.push(...(same(p[0], end) ? p : p.toReversed()).slice(1))
    }
    rings.push(ring)
  }
  return rings
}

function ringsOf(e: Element): Array<Array<LatLon>> {
  if (e.type === "way") {
    return [e.geometry ?? []]
  }
  const members = e.members ?? []
  return ["outer", "inner"].flatMap((role) =>
    stitch(
      members
        .filter((m) => m.type === "way" && m.role === role)
        .map((m) => m.geometry ?? [])
    )
  )
}

/** Landmark rings of one group, schematised, as one SVG path. */
function landmarkPath(
  elements: Array<Element>,
  group: { way: Array<number>; relation: Array<number> },
  forward: Warp
): string {
  return elements
    .filter((e) => group[e.type].includes(e.id))
    .flatMap((e) => ringsOf(e))
    .map((ring) => {
      const pts = ring.slice(0, -1).map((ll) => {
        const km = toKm(ll.lat, ll.lon)
        return forward({ x: km.gx, y: km.gy })
      })
      const half = Math.floor(pts.length / 2)
      const loose = [
        ...simplify(pts.slice(0, half + 1), AREA_TOL).slice(0, -1),
        ...simplify(pts.slice(half), AREA_TOL).slice(0, -1),
      ]
      const runs = loose.length > 2 ? octilinear(loose, true, SNAP) : null
      return runs ? segPath(rounded(runs, AREA_BEND, true), true) : ""
    })
    .join("")
}

/** Way polylines in lat/lon, joined end to end wherever exactly two meet. */
function streetChains(
  bm: Basemap,
  box: { s: number; w: number; n: number; e: number }
) {
  const ll = (k: number): LatLon => ({
    lon: bm.lines.xy[2 * k] * 360 - 180,
    lat:
      (Math.atan(Math.sinh(Math.PI * (1 - 2 * bm.lines.xy[2 * k + 1]))) * 180) /
      Math.PI,
  })
  const ways: Array<Array<LatLon>> = []
  for (let i = 0; i < bm.lineClass.length; i++) {
    if (bm.lineClass[i] > MAX_CLASS || (bm.lineFlags[i] & RAMP) !== 0) {
      continue
    }
    const pts = []
    for (let k = bm.lines.start[i]; k < bm.lines.start[i + 1]; k++) {
      pts.push(ll(k))
    }
    if (
      pts.some(
        (p) => p.lat > box.s && p.lat < box.n && p.lon > box.w && p.lon < box.e
      )
    ) {
      ways.push(pts)
    }
  }
  const key = (p: LatLon) => `${p.lat},${p.lon}`
  const ends = new Map<string, Array<number>>()
  ways.forEach((w, i) => {
    for (const p of [w[0], w.at(-1) ?? w[0]]) {
      ends.set(key(p), [...(ends.get(key(p)) ?? []), i])
    }
  })
  const used = new Set<number>()
  const next = (p: LatLon) => {
    const at = ends.get(key(p)) ?? []
    return at.length === 2 ? at.find((j) => !used.has(j)) : undefined
  }
  const chains: Array<Array<LatLon>> = []
  ways.forEach((w, i) => {
    if (used.has(i)) {
      return
    }
    used.add(i)
    let chain = [...w]
    for (const forward of [true, false]) {
      for (;;) {
        const tip = forward ? (chain.at(-1) ?? chain[0]) : chain[0]
        const j = next(tip)
        if (j === undefined) {
          break
        }
        used.add(j)
        const o = same(ways[j][0], tip) ? ways[j] : ways[j].toReversed()
        chain = forward
          ? [...chain, ...o.slice(1)]
          : [...o.toReversed().slice(0, -1), ...chain]
      }
    }
    chains.push(chain)
  })
  return chains
}

/** Split runs into the fade tiers by their distance from the nearest stop. */
function tiered(segs: Array<Seg>, near: (p: Pt) => number): Array<Array<Seg>> {
  const out: Array<Array<Seg>> = TIERS.map(() => [])
  for (const s of segs) {
    const n =
      s.kind === "L"
        ? Math.max(
            1,
            Math.ceil(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) / PIECE)
          )
        : 1
    for (let k = 0; k < n; k++) {
      const piece: Seg =
        s.kind === "A"
          ? s
          : {
              kind: "L",
              a: {
                x: s.a.x + ((s.b.x - s.a.x) * k) / n,
                y: s.a.y + ((s.b.y - s.a.y) * k) / n,
              },
              b: {
                x: s.a.x + ((s.b.x - s.a.x) * (k + 1)) / n,
                y: s.a.y + ((s.b.y - s.a.y) * (k + 1)) / n,
              },
            }
      const d = near({
        x: (piece.a.x + piece.b.x) / 2,
        y: (piece.a.y + piece.b.y) / 2,
      })
      const t = TIERS.findIndex((limit) => d <= limit)
      if (t >= 0) {
        out[t].push(piece)
      }
    }
  }
  return out
}

function streets(
  bm: Basemap,
  stations: Array<LatLon>,
  forward: Warp,
  drawn: Array<Pt>
) {
  const lats = stations.map((s) => s.lat)
  const lons = stations.map((s) => s.lon)
  const box = {
    s: Math.min(...lats) - 0.03,
    n: Math.max(...lats) + 0.03,
    w: Math.min(...lons) - 0.04,
    e: Math.max(...lons) + 0.04,
  }
  const near = (p: Pt) =>
    Math.min(...drawn.map((d) => Math.hypot(d.x - p.x, d.y - p.y)))
  const reach = (TIERS.at(-1) ?? 0) + STREET_TOL * 4
  const tiers: Array<Array<Seg>> = TIERS.map(() => [])
  for (const chain of streetChains(bm, box)) {
    const pts = chain.map((ll) => {
      const km = toKm(ll.lat, ll.lon)
      return forward({ x: km.gx, y: km.gy })
    })
    const runs: Array<Array<Pt>> = [[]]
    for (const p of pts) {
      if (near(p) <= reach) {
        runs.at(-1)?.push(p)
      } else if ((runs.at(-1) ?? []).length > 0) {
        runs.push([])
      }
    }
    for (const run of runs.filter((r) => r.length > 1)) {
      const v = octilinear(simplify(run, STREET_TOL), false, SNAP)
      const len = (v ?? []).reduce(
        (a, p, i, all) =>
          i === 0 ? 0 : a + Math.hypot(p.x - all[i - 1].x, p.y - all[i - 1].y),
        0
      )
      if (v && len >= MIN_STREET) {
        tiered(rounded(v, STREET_BEND, false), near).forEach((t, i) => {
          tiers[i].push(...t)
        })
      }
    }
  }
  return tiers.map((t) => segPath(t))
}

async function main() {
  const layout = readJson<TramMapLayout>(LAYOUT)
  const net = loadNetwork(NETWORK)
  const drawnById = new Map(layout.stations.map((s) => [s.id, s]))
  const real = net.stations.map((s) => ({ x: s.gx, y: s.gy }))
  const drawn = net.stations.map((s) => {
    const d = drawnById.get(s.id)
    if (d === undefined) {
      throw new Error(`station ${s.id} missing from the layout`)
    }
    return { x: d.x, y: d.y }
  })
  const { forward } = stopWarps(real, drawn)
  const elements = await landmarks()
  const background: TramMapBackground = {
    streets: streets(
      await loadBasemap(),
      net.stations.map((s) => fromKm(s.gx, s.gy)),
      forward,
      drawn
    ),
    parks: landmarkPath(elements, PARKS, forward),
    water: landmarkPath(elements, WATER, forward),
    oldTown: landmarkPath(elements, OLD_TOWN, forward),
  }
  writeFileSync(OUT_JSON, JSON.stringify(background, null, 1) + "\n")
  console.log(
    `wrote ${OUT_JSON}: streets ${background.streets.map((s) => s.length).join("/")} chars, parks ${background.parks.length}, water ${background.water.length}, old town ${background.oldTown.length}`
  )
}

await main()
