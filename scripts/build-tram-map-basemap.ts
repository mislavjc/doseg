/**
 * Background for /karta-tramvaja, drawn in the schematic's own language.
 *
 *   bun scripts/build-tram-map-basemap.ts
 *
 * Everything is pulled into schematic space by the stop-fitted thin-plate
 * spline (scripts/lib/tram-map/warp.ts) and snapped to octilinear runs on
 * the drawing grid (octilinear.ts): the HŽ main lines through Glavni and
 * Zapadni kolodvor, a handful of arterial avenues for orientation (only
 * where no tram line already draws them), and landmarks as sharp-cornered
 * flat shapes (Maksimir, Bundek, Jarun, Mirogoj, the Lenuci horseshoe parks,
 * Gornji grad). Run after scripts/build-tram-map.ts; it reads the committed
 * layout. OSM data comes from Overpass, cached under .cache/tram-map/.
 *
 * Writes data/karta-tramvaja/background.json.
 */

import { existsSync, writeFileSync } from "node:fs"

import { readJson } from "./lib/json"
import { loadNetwork, toKm } from "./lib/tram-map/graph"
import type { Pt } from "./lib/tram-map/geometry"
import { GRID } from "./lib/tram-map/layout"
import {
  octilinear,
  rounded,
  segPath,
  simplify,
} from "./lib/tram-map/octilinear"
import type { Warp } from "./lib/tram-map/warp"
import { stopWarps } from "./lib/tram-map/warp"
import { vertexRuns } from "@/app/karta-tramvaja/label-placement"
import type { TramMapBackground, TramMapLayout } from "@/lib/tram-map-layout"

const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"
const OUT_JSON = "data/karta-tramvaja/background.json"
const LANDMARKS = ".cache/tram-map/landmarks-v2.json"
const RAIL = ".cache/tram-map/rail-v1.json"
const ROADS_CACHE = ".cache/tram-map/roads-v1.json"
const OVERPASS = "https://overpass-api.de/api/interpreter"

/** Landmarks snap to half the station grid. Rail and roads take the full
 * grid, which also folds double track and dual carriageways into one. */
const SNAP = GRID / 2
/** The tram lines' corner radius. */
const BEND = 20
/** Source wiggle (map units) a run may absorb before it bends. */
const RAIL_TOL = 12
const ROAD_TOL = 18
const AREA_TOL = 8
/** Strokes shorter than this after snapping are dropped. */
const MIN_STROKE = 4 * GRID
/** Nothing further than this from a stop is drawn. */
const REACH = 280
/** A road this close to a tram line is left to the tram line. */
const TRAM_CLEAR = 14
/** Pieces road strokes are cut into when tested against the tram lines. */
const PIECE = 10
const BOX = "45.74,15.84,45.87,16.13"
const RAIL_QUERY = `[out:json][timeout:90];way["railway"="rail"]["usage"~"^(main|branch)$"][!"service"](${BOX});out geom;`
/** Arterials that orient a reader; names as tagged in OSM. */
const ROADS = [
  "Slavonska avenija",
  "Avenija Dubrovnik",
  "Zagrebačka avenija",
  "Avenija Većeslava Holjevca",
  "Radnička cesta",
  "Selska cesta",
  "Ulica grada Vukovara",
]
const ROAD_QUERY = `[out:json][timeout:90];way["highway"~"^(motorway|trunk|primary|secondary)$"]["name"~"^(${ROADS.join("|")})$"](${BOX});out geom;`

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

/** An Overpass query's elements, fetched once and cached at path. */
async function overpass(path: string, query: string): Promise<Array<Element>> {
  if (!existsSync(path)) {
    const res = await fetch(OVERPASS, {
      method: "POST",
      headers: { "User-Agent": "doseg-build" },
      body: new URLSearchParams({ data: query }),
    })
    if (!res.ok) {
      throw new Error(`Overpass ${res.status}`)
    }
    writeFileSync(path, await res.text())
  }
  return readJson<{ elements: Array<Element> }>(path).elements
}

const landmarkIds = (t: "way" | "relation") =>
  [PARKS, WATER, OLD_TOWN].flatMap((g) => g[t]).join(",")

function landmarks(): Promise<Array<Element>> {
  return overpass(
    LANDMARKS,
    `[out:json][timeout:90];(way(id:${landmarkIds("way")});relation(id:${landmarkIds("relation")}););out geom;`
  )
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

const toMap = (forward: Warp) => (ll: LatLon) => {
  const km = toKm(ll.lat, ll.lon)
  return forward({ x: km.gx, y: km.gy })
}

const polygon = (v: Array<Pt>) =>
  v.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join("") + "Z"

/** Landmark rings of one group as sharp-cornered octilinear shapes. */
function landmarkPath(
  elements: Array<Element>,
  group: { way: Array<number>; relation: Array<number> },
  forward: Warp
): string {
  return elements
    .filter((e) => group[e.type].includes(e.id))
    .flatMap((e) => ringsOf(e))
    .map((ring) => {
      const pts = ring.slice(0, -1).map(toMap(forward))
      const half = Math.floor(pts.length / 2)
      const loose = [
        ...simplify(pts.slice(0, half + 1), AREA_TOL).slice(0, -1),
        ...simplify(pts.slice(half), AREA_TOL).slice(0, -1),
      ]
      const runs = loose.length > 2 ? octilinear(loose, true, SNAP) : null
      return runs ? polygon(runs) : ""
    })
    .join("")
}

/** Ways joined end to end wherever exactly two of them meet. */
function chains(ways: Array<Array<LatLon>>): Array<Array<LatLon>> {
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
  const out: Array<Array<LatLon>> = []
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
    out.push(chain)
  })
  return out
}

/** Split a polyline into runs of consecutive points that pass keep. */
function runsWhere(pts: Array<Pt>, keep: (p: Pt) => boolean): Array<Array<Pt>> {
  const runs: Array<Array<Pt>> = [[]]
  for (const p of pts) {
    if (keep(p)) {
      runs.at(-1)?.push(p)
    } else if ((runs.at(-1) ?? []).length > 0) {
      runs.push([])
    }
  }
  return runs.filter((r) => r.length > 1)
}

/** Points every PIECE map units along a polyline, corners included. */
function densify(v: Array<Pt>): Array<Pt> {
  return v.flatMap((p, i) => {
    if (i === 0) {
      return [p]
    }
    const q = v[i - 1]
    const n = Math.max(1, Math.ceil(Math.hypot(p.x - q.x, p.y - q.y) / PIECE))
    return Array.from({ length: n }, (_, j) => ({
      x: q.x + ((p.x - q.x) * (j + 1)) / n,
      y: q.y + ((p.y - q.y) * (j + 1)) / n,
    }))
  })
}

const length = (v: Array<Pt>) =>
  v.reduce(
    (a, p, i) =>
      i === 0 ? 0 : a + Math.hypot(p.x - v[i - 1].x, p.y - v[i - 1].y),
    0
  )

/** Distance from p to the nearest of the segments. */
function nearest(segs: Array<[Pt, Pt]>, p: Pt) {
  let best = Infinity
  for (const [a, b] of segs) {
    const [dx, dy] = [b.x - a.x, b.y - a.y]
    const t = Math.max(
      0,
      Math.min(
        1,
        ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
      )
    )
    best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y))
  }
  return best
}

interface StrokeOptions {
  tol: number
  /** Keep only points this function accepts, before and after snapping. */
  near: (p: Pt) => number
  /** Tram line segments to leave alone, or none. */
  trams: Array<[Pt, Pt]>
}

/** Ways as long octilinear strokes with the tram corner radius. */
function strokes(ways: Array<Array<LatLon>>, forward: Warp, o: StrokeOptions) {
  const out: Array<Array<Pt>> = []
  for (const chain of chains(ways)) {
    const pts = chain.map(toMap(forward))
    for (const run of runsWhere(pts, (p) => o.near(p) <= REACH)) {
      const v = octilinear(simplify(run, o.tol), false, GRID)
      const kept = v
        ? runsWhere(densify(v), (p) => nearest(o.trams, p) > TRAM_CLEAR)
        : []
      out.push(...kept.filter((k) => length(k) >= MIN_STROKE))
    }
  }
  return out.map((v) => segPath(rounded(v, BEND, false))).join("")
}

const ofWays = (elements: Array<Element>) =>
  elements.flatMap((e) => (e.type === "way" && e.geometry ? [e.geometry] : []))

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
  const near = (p: Pt) =>
    Math.min(...drawn.map((d) => Math.hypot(d.x - p.x, d.y - p.y)))
  const trams = layout.lines
    .filter((l) => !l.isNight)
    .flatMap((l) => vertexRuns(l.d))
    .flatMap((run) =>
      run.slice(1).map(([x, y], i): [Pt, Pt] => [
        { x: run[i][0], y: run[i][1] },
        { x, y },
      ])
    )
  const elements = await landmarks()
  const background: TramMapBackground = {
    rail: strokes(ofWays(await overpass(RAIL, RAIL_QUERY)), forward, {
      tol: RAIL_TOL,
      near,
      trams: [],
    }),
    roads: strokes(ofWays(await overpass(ROADS_CACHE, ROAD_QUERY)), forward, {
      tol: ROAD_TOL,
      near,
      trams,
    }),
    parks: landmarkPath(elements, PARKS, forward),
    water: landmarkPath(elements, WATER, forward),
    oldTown: landmarkPath(elements, OLD_TOWN, forward),
  }
  writeFileSync(OUT_JSON, JSON.stringify(background, null, 1) + "\n")
  console.log(
    `wrote ${OUT_JSON}: rail ${background.rail.length} chars, roads ${background.roads.length}, parks ${background.parks.length}, water ${background.water.length}, old town ${background.oldTown.length}`
  )
}

await main()
