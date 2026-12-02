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
import { toKm } from "./lib/tram-map/graph"
import type { Pt } from "./lib/tram-map/geometry"
import { GRID } from "./lib/tram-map/layout"
import {
  octilinear,
  rounded,
  segPath,
  simplify,
} from "./lib/tram-map/octilinear"
import { kvartEdges } from "./lib/tram-map/kvart-edges"
import { clearOf, schematise } from "./lib/tram-map/schematic"
import { chaikin, loadSava } from "./lib/tram-map/river"
import {
  layoutWarp,
  ringArea,
  sameLatLon,
  stitch,
} from "./lib/tram-map/osm-shapes"
import type { Warp } from "./lib/tram-map/warp"
import { vertexRuns } from "@/app/karta-tramvaja/label-placement"
import type { TramMapBackground } from "@/lib/tram-map-layout"

const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"
const OUT_JSON = "data/karta-tramvaja/background.json"
const LANDMARKS = ".cache/tram-map/landmarks-v2.json"
const SAVA = ".cache/tram-map/sava.json"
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
/** Corners a landmark keeps at most, and the loosest tolerance to get there. */
const MAX_EDGES = 6
const MAX_TOL = 64
/** Landmarks smaller than three grid squares are noise at this scale. */
const MIN_AREA = 3 * GRID * GRID
/** Smoothing tolerance for the variants' geography, map units; Sava in km. */
const GEO_TOL = 4
const SAVA_TOL = 0.05
/** Strokes shorter than this after snapping are dropped. */
const MIN_STROKE = 8 * GRID
/** End legs shorter than this after a corner are trimmed away. */
const STUB = 6 * GRID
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

function ringsOf(e: Element): Array<Array<LatLon>> {
  if (e.type === "way") {
    return [e.geometry ?? []]
  }
  return stitch(
    (e.members ?? [])
      .filter((m) => m.type === "way" && m.role === "outer")
      .map((m) => m.geometry ?? [])
  )
}

const toMap = (forward: Warp) => (ll: LatLon) => {
  const km = toKm(ll.lat, ll.lon)
  return forward({ x: km.gx, y: km.gy })
}

const polygon = (v: Array<Pt>) =>
  v.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join("") + "Z"

/** A closed ring simplified at tolerance tol, split in two so DP has ends. */
function loosen(pts: Array<Pt>, tol: number) {
  const half = Math.floor(pts.length / 2)
  return [
    ...simplify(pts.slice(0, half + 1), tol).slice(0, -1),
    ...simplify(pts.slice(half), tol).slice(0, -1),
  ]
}

/**
 * A ring as a few long octilinear edges: simplified at a tolerance that
 * doubles until at most MAX_EDGES corners are left, then snapped, so a park
 * reads as a cut-out shape rather than a staircase of short steps. Parks
 * and lakes are near enough convex that their hull keeps their read.
 */
function cleanRing(pts: Array<Pt>): Array<Pt> | null {
  const outline = hull(pts)
  if (Math.abs(ringArea(outline)) < MIN_AREA) {
    return null
  }
  let tol = AREA_TOL
  let loose = loosen(outline, tol)
  while (loose.length > MAX_EDGES && tol < MAX_TOL) {
    tol *= 2
    loose = loosen(outline, tol)
  }
  return loose.length > 2 ? octilinear(loose, true, SNAP) : null
}

const cross = (o: Pt, a: Pt, b: Pt) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

/** One chain of the hull over points in sweep order, its last point left off. */
function chainOf(list: Array<Pt>): Array<Pt> {
  const out: Array<Pt> = []
  for (const p of list) {
    while (
      out.length >= 2 &&
      cross(out[out.length - 2], out[out.length - 1], p) <= 0
    ) {
      out.pop()
    }
    out.push(p)
  }
  return out.slice(0, -1)
}

/** Convex hull, Andrew's monotone chain, counter-clockwise (y down). */
function hull(pts: Array<Pt>): Array<Pt> {
  const sorted = pts.toSorted((a, b) => a.x - b.x || a.y - b.y)
  return [...chainOf(sorted), ...chainOf(sorted.toReversed())]
}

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
      const runs = cleanRing(ring.slice(0, -1).map(toMap(forward)))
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
        const o = sameLatLon(ways[j][0], tip) ? ways[j] : ways[j].toReversed()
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

const span = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)

/**
 * A stroke without the short legs a corner leaves at either end, which
 * read as stubs rather than streets.
 */
function trimmed(v: Array<Pt>): Array<Pt> {
  let out = v
  while (out.length > 2 && span(out[0], out[1]) < STUB) {
    out = out.slice(1)
  }
  while (
    out.length > 2 &&
    span(out.at(-2) ?? out[0], out.at(-1) ?? out[0]) < STUB
  ) {
    out = out.slice(0, -1)
  }
  return out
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
        ? runsWhere(densify(v), (p) => nearest(o.trams, p) > TRAM_CLEAR).map(
            (k) => trimmed(simplify(k, 0.5))
          )
        : []
      out.push(...kept.filter((k) => length(k) >= MIN_STROKE))
    }
  }
  return out.map((v) => segPath(rounded(v, BEND, false))).join("")
}

const ofWays = (elements: Array<Element>) =>
  elements.flatMap((e) => (e.type === "way" && e.geometry ? [e.geometry] : []))

const argv = (name: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const smoothPath = (v: Array<Pt>, closed: boolean) =>
  v.map((p, i) => `${i === 0 ? "M" : "L"}${r1(p.x)} ${r1(p.y)}`).join("") +
  (closed ? "Z" : "")

const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * Landmarks as smooth true outlines rather than octilinear cut-outs: the
 * hull simplified at GEO_TOL, for the design variants' background.
 */
const smoothShapes = (
  elements: Array<Element>,
  group: { way: Array<number>; relation: Array<number> },
  forward: Warp
) =>
  elements
    .flatMap((e) => (group[e.type].includes(e.id) ? ringsOf(e) : []))
    .flatMap((ring) => {
      const v = hull(ring.map(toMap(forward)))
      return Math.abs(ringArea(v)) >= MIN_AREA
        ? [smoothPath(loosen(v, GEO_TOL), true)]
        : []
    })
    .join("")

/**
 * The design variants' geography (scripts/build-tram-map-variants.ts): the
 * real Sava centreline and main railway, smoothed but never snapped to the
 * network's grid, landmark outlines, and the kvarts with their boundaries
 * snapped like the network (kvart-edges.ts), all warped onto the drawing.
 */
function writeGeo(
  path: string,
  src: {
    elements: Array<Element>
    rail: Array<Array<LatLon>>
    sava: Array<Pt>
    forward: Warp
    near: (p: Pt) => number
    stations: Array<{ name: string; x: number; y: number }>
    trams: Array<[Pt, Pt]>
  }
) {
  const { elements, rail, forward, near } = src
  const sava = chaikin(simplify(src.sava, SAVA_TOL), 3).map((p) => forward(p))
  const tracks = chains(rail).flatMap((chain) =>
    runsWhere(chain.map(toMap(forward)), (p) => near(p) <= REACH)
      .map((run) => chaikin(simplify(run, GEO_TOL), 2))
      .filter((v) => length(v) >= MIN_STROKE)
  )
  const districts = readJson<Parameters<typeof kvartEdges>[0]>(
    "data/districts.geojson"
  )
  const geo = {
    ...kvartEdges(districts, forward),
    savaLine: xy(
      clearOf(schematise(sava, SAVA_LINE), src.trams, SAVA_CLEAR, GRID)
    ),
    railLine: xy(mainLine(tracks, src.stations, src.trams)),
    sava: smoothPath(sava, false),
    rail: tracks.map((v) => smoothPath(v, false)).join(""),
    parks: smoothShapes(elements, PARKS, forward),
    water: smoothShapes(elements, WATER, forward),
    oldTown: smoothShapes(elements, OLD_TOWN, forward),
  }
  writeFileSync(path, JSON.stringify(geo) + "\n")
  console.log(`wrote ${path}`)
}

const xy = (v: Array<Pt>) =>
  v.map((p): [number, number] => [Math.round(p.x), Math.round(p.y)])

/** The schematic Sava: long runs, few bends, the dip under Novi Zagreb kept. */
const SAVA_LINE = { grid: GRID, tol: 4 * GRID, inner: 6, minRun: 5 * GRID }
/** How far the Sava's and the railway's centrelines stay from a parallel tram, map units. */
const SAVA_CLEAR = 3 * GRID
const RAIL_CLEAR = 2 * GRID
/**
 * How far south of Glavni kolodvor the railway runs: one name's height, so
 * it crosses Savska between Tehnički muzej and Studentski centar as the
 * real line does, under the names rather than through them.
 */
const RAIL_DROP = 5 * GRID
/** How far past its data the railway runs, so it leaves the frame. */
const RAIL_RUNOUT = 40 * GRID

const snap = (n: number) => Math.round(n / GRID) * GRID

/**
 * The HŽ main line as one octilinear line built on the stations it serves:
 * in from the west through Zapadni kolodvor, straight down across the
 * network, one long run just south of Glavni kolodvor, then out to the
 * north-east where the real track leaves the drawing. The real tracks only
 * set how far west and east it reaches; both ends run off the frame.
 */
function mainLine(
  tracks: Array<Array<Pt>>,
  stations: Array<{ name: string; x: number; y: number }>,
  trams: Array<[Pt, Pt]>
) {
  const at = (n: string) => {
    const s = stations.find((st) => st.name === n)
    if (s === undefined) {
      throw new Error(`no station ${n}`)
    }
    return s
  }
  const near = (p: Pt) =>
    tracks
      .filter((run) =>
        run.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 4 * GRID)
      )
      .flat()
  const zapadni = at("Zapadni kolodvor")
  const glavni = at("Glavni kolodvor")
  const west = snap(Math.min(...near(zapadni).map((q) => q.x))) - RAIL_RUNOUT
  const out = near(glavni).reduce((best, q) => (q.x > best.x ? q : best))
  const along = (y: number) =>
    trams.some(
      ([p, q]) =>
        Math.abs(p.y - q.y) < 1e-6 &&
        Math.abs(p.y - y) < RAIL_CLEAR &&
        Math.min(Math.max(p.x, q.x), out.x) -
          Math.max(Math.min(p.x, q.x), zapadni.x) >
          GRID
    )
  let y = glavni.y + RAIL_DROP
  while (along(y)) {
    y += GRID
  }
  const rise = y - snap(out.y)
  const bend = snap(out.x) - rise
  return [
    { x: west, y: zapadni.y },
    { x: zapadni.x, y: zapadni.y },
    { x: zapadni.x, y },
    { x: bend, y },
    { x: bend + rise + RAIL_RUNOUT, y: y - rise - RAIL_RUNOUT },
  ]
}

async function main() {
  const { layout, drawn, forward } = layoutWarp(LAYOUT, NETWORK)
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
  const geo = argv("--geo")
  if (geo !== undefined) {
    writeGeo(geo, {
      elements,
      rail: ofWays(await overpass(RAIL, RAIL_QUERY)),
      sava: await loadSava(SAVA),
      forward,
      near,
      stations: layout.stations,
      trams,
    })
    return
  }
  writeFileSync(OUT_JSON, JSON.stringify(background, null, 1) + "\n")
  console.log(
    `wrote ${OUT_JSON}: rail ${background.rail.length} chars, roads ${background.roads.length}, parks ${background.parks.length}, water ${background.water.length}, old town ${background.oldTown.length}`
  )
}

await main()
