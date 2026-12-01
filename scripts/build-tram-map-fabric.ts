/**
 * Quiet city fabric for tram map variant D "Tiho": buildings, primary and
 * secondary road knock-outs, parks and water, pulled into schematic map
 * units by the stop-fitted thin-plate spline.
 *
 *   bun scripts/build-tram-map-fabric.ts [--preview]
 *
 * Buildings and roads come from the OSM extract via loadBasemap
 * (scripts/lib/osm-basemap.ts, cached under .cache/osm-basemap/); parks and
 * water from Overpass, cached under .cache/tram-map/. All geometry ops
 * (closing, buffering, union, disc crop, simplification) run in true metres
 * and only the finished vertices go through the warp.
 *
 * Writes ~/.capy/work/variants/fabric.json and, with --preview, a PNG of the
 * fabric under the tram lines next to it.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import ClipperLib from "clipper-lib"
import sharp from "sharp"

import { readJson } from "./lib/json"
import { loadBasemap } from "./lib/osm-basemap"
import type { Pt } from "./lib/tram-map/geometry"
import { loadNetwork, toKm } from "./lib/tram-map/graph"
import { simplify } from "./lib/tram-map/octilinear"
import type { Warp } from "./lib/tram-map/warp"
import { stopWarps } from "./lib/tram-map/warp"
import type { TramMapLayout } from "@/lib/tram-map-layout"

const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"
const AREAS = ".cache/tram-map/fabric-areas-v1.json"
const OUT_DIR = join(homedir(), ".capy", "work", "variants")
const OVERPASS = "https://overpass-api.de/api/interpreter"

/** Trg bana Josipa Jelačića. */
const CENTRE = { lat: 45.8131, lon: 15.9772 }
const RADIUS_M = 5500
/** Water reaches past the disc across the network's extent. */
const BOX = { south: 45.74, west: 15.84, north: 45.87, east: 16.13 }
/** Clipper works in integers: decimetres. */
const SCALE = 10
const CLOSE_M = 2
/** Buildings are closed per cell (with a margin) and the cells unioned. */
const CELL_M = 500
const CELL_MARGIN_M = 12
/** Half widths of the road knock-outs (10 m and 7 m wide). */
const PRIMARY_HALF_M = 5
const SECONDARY_HALF_M = 3.5
const SIMPLIFY = { buildings: 4, roads: 3, parks: 5, water: 5 }
/** Rings smaller than this (m²) are dropped after simplification. */
const MIN_AREA = { buildings: 250, roads: 400, parks: 3000, water: 20_000 }
/** osm-basemap line classes and flags (motorway..secondary, ramp, tunnel). */
const PRIMARY_CLASSES = new Set([1, 2, 3])
const SECONDARY_CLASS = 4
const RAMP_OR_TUNNEL = 3

const AREA_QUERY = (() => {
  const around = `(around:${RADIUS_M + 200},${CENTRE.lat},${CENTRE.lon})`
  const box = `(${BOX.south},${BOX.west},${BOX.north},${BOX.east})`
  return [
    "[out:json][timeout:180];(",
    `wr["leisure"~"^(park|garden)$"]${around};`,
    `wr["landuse"="forest"]${around};`,
    `wr["natural"="wood"]${around};`,
    `wr["natural"="water"]["water"~"^(river|lake|reservoir|oxbow)$"]${box};`,
    `wr["waterway"="riverbank"]${box};`,
    ");out geom;",
  ].join("")
})()

type Path = Array<ClipperLib.IntPoint>
type Paths = Array<Path>

interface LatLon {
  lat: number
  lon: number
}

interface Element {
  type: "way" | "relation"
  tags?: Record<string, string>
  geometry?: Array<LatLon>
  members?: Array<{ type: string; role: string; geometry?: Array<LatLon> }>
}

const KM0 = toKm(CENTRE.lat, CENTRE.lon)

/** Lat/lon to integer decimetres east and south of Jelačić. */
function toLocal(lat: number, lon: number): ClipperLib.IntPoint {
  const km = toKm(lat, lon)
  return {
    X: Math.round((km.gx - KM0.gx) * 1000 * SCALE),
    Y: Math.round((km.gy - KM0.gy) * 1000 * SCALE),
  }
}

const fromMercator = (x: number, y: number) =>
  toLocal(
    (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
    x * 360 - 180
  )

function circle(r: number, n = 180): Path {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * 2 * Math.PI
    return {
      X: Math.round(Math.cos(t) * r * SCALE),
      Y: Math.round(Math.sin(t) * r * SCALE),
    }
  })
}

function clip(subject: Paths, by: Paths, type: ClipperLib.ClipType): Paths {
  const c = new ClipperLib.Clipper()
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, true)
  c.AddPaths(by, ClipperLib.PolyType.ptClip, true)
  const out: Paths = []
  c.Execute(
    type,
    out,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero
  )
  return out
}

const union = (paths: Paths) => clip(paths, [], ClipperLib.ClipType.ctUnion)

function offset(paths: Paths, metres: number, open = false): Paths {
  const co = new ClipperLib.ClipperOffset(2, 0.25 * SCALE)
  co.AddPaths(
    paths,
    open ? ClipperLib.JoinType.jtRound : ClipperLib.JoinType.jtMiter,
    open ? ClipperLib.EndType.etOpenRound : ClipperLib.EndType.etClosedPolygon
  )
  const out: Paths = []
  co.Execute(out, metres * SCALE)
  return out
}

/** Rings of one polygon with the largest as the outer (positive) one. */
function oriented(rings: Paths): Paths {
  const areas = rings.map((r) => Math.abs(ClipperLib.Clipper.Area(r)))
  const outer = areas.indexOf(Math.max(...areas))
  return rings.map((r, i) =>
    ClipperLib.Clipper.Orientation(r) === (i === outer) ? r : r.toReversed()
  )
}

/** Building polygons whose first vertex lies within reach of the disc. */
async function buildingPaths(): Promise<Paths> {
  const bm = await loadBasemap()
  const { xy, start } = bm.rings
  const reach = (RADIUS_M + 100) * SCALE
  const out: Paths = []
  for (let p = 0; p < bm.polyStart.length - 1; p++) {
    const rings: Paths = []
    for (let r = bm.polyStart[p]; r < bm.polyStart[p + 1]; r++) {
      const ring: Path = []
      for (let v = start[r]; v < start[r + 1]; v++) {
        ring.push(fromMercator(xy[v * 2], xy[v * 2 + 1]))
      }
      rings.push(ring)
    }
    const first = rings.at(0)?.at(0)
    if (first !== undefined && Math.hypot(first.X, first.Y) <= reach) {
      out.push(...oriented(rings))
    }
  }
  return out
}

/** Primary and secondary road centrelines near the disc, by half width. */
async function roadPaths(): Promise<Map<number, Paths>> {
  const bm = await loadBasemap()
  const { xy, start } = bm.lines
  const reach = (RADIUS_M + 100) * SCALE
  const byHalf = new Map<number, Paths>([
    [PRIMARY_HALF_M, []],
    [SECONDARY_HALF_M, []],
  ])
  for (let l = 0; l < bm.lineClass.length; l++) {
    const cls = bm.lineClass[l]
    const half = PRIMARY_CLASSES.has(cls)
      ? PRIMARY_HALF_M
      : cls === SECONDARY_CLASS
        ? SECONDARY_HALF_M
        : 0
    if (half === 0 || (bm.lineFlags[l] & RAMP_OR_TUNNEL) !== 0) {
      continue
    }
    const line: Path = []
    for (let v = start[l]; v < start[l + 1]; v++) {
      line.push(fromMercator(xy[v * 2], xy[v * 2 + 1]))
    }
    if (line.some((q) => Math.hypot(q.X, q.Y) <= reach)) {
      byHalf.get(half)?.push(line)
    }
  }
  return byHalf
}

/** Overpass elements for parks and water, fetched once and cached. */
async function areaElements(): Promise<Array<Element>> {
  if (!existsSync(AREAS)) {
    const res = await fetch(OVERPASS, {
      method: "POST",
      headers: { "User-Agent": "doseg-build" },
      body: new URLSearchParams({ data: AREA_QUERY }),
    })
    if (!res.ok) {
      throw new Error(`Overpass ${res.status}`)
    }
    writeFileSync(AREAS, await res.text())
  }
  return readJson<{ elements: Array<Element> }>(AREAS).elements
}

const sameLl = (a: LatLon, b: LatLon) => a.lat === b.lat && a.lon === b.lon

/** Join member ways of one role into rings (Clipper closes open ends). */
function stitch(parts: Array<Array<LatLon>>): Array<Array<LatLon>> {
  const open = parts.filter((p) => p.length > 1)
  const rings: Array<Array<LatLon>> = []
  while (open.length > 0) {
    const ring = [...(open.shift() ?? [])]
    for (;;) {
      const end = ring.at(-1) ?? ring[0]
      const i = sameLl(ring[0], end)
        ? -1
        : open.findIndex(
            (p) => sameLl(p[0], end) || sameLl(p.at(-1) ?? end, end)
          )
      if (i < 0) {
        break
      }
      const [p] = open.splice(i, 1)
      ring.push(...(sameLl(p[0], end) ? p : p.toReversed()).slice(1))
    }
    rings.push(ring)
  }
  return rings
}

const toPath = (ring: Array<LatLon>): Path =>
  ring.map((ll) => toLocal(ll.lat, ll.lon))

const orient = (paths: Paths, outer: boolean) =>
  paths.map((p) =>
    ClipperLib.Clipper.Orientation(p) === outer ? p : p.toReversed()
  )

/** One element as rings: outers counter to inners, so NonZero keeps holes. */
function elementPaths(e: Element): Paths {
  if (e.type === "way") {
    const ring = toPath(e.geometry ?? [])
    return ring.length > 2 ? orient([ring], true) : []
  }
  const role = (r: string) =>
    stitch(
      (e.members ?? [])
        .filter(
          (m) => m.type === "way" && (m.role === "" ? "outer" : m.role) === r
        )
        .map((m) => m.geometry ?? [])
    )
      .map((ring) => toPath(ring))
      .filter((p) => p.length > 2)
  return [...orient(role("outer"), true), ...orient(role("inner"), false)]
}

const isWater = (t: Record<string, string> = {}) =>
  t.natural === "water" || t.waterway === "riverbank"

/** Douglas-Peucker on a closed ring (split in two so DP has ends), in m. */
function simplifyRing(ring: Path, tolM: number): Array<Pt> {
  const pts = ring.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE }))
  const half = Math.floor(pts.length / 2)
  return [
    ...simplify(pts.slice(0, half + 1), tolM).slice(0, -1),
    ...simplify([...pts.slice(half), pts[0]], tolM).slice(0, -1),
  ]
}

const ringArea = (v: Array<Pt>) =>
  v.reduce((a, p, i) => {
    const q = v[(i + 1) % v.length]
    return a + (p.x * q.y - q.x * p.y) / 2
  }, 0)

const tenth = (n: number) => String(n / 10)

/** One ring as a relative SVG subpath from integer tenths of a map unit. */
function ringPath(t: Array<[number, number]>): string {
  let d = `M${tenth(t[0][0])} ${tenth(t[0][1])}l`
  for (let i = 1; i < t.length; i++) {
    const dx = t[i][0] - t[i - 1][0]
    const dy = t[i][1] - t[i - 1][1]
    d += `${i > 1 && dx >= 0 ? " " : ""}${tenth(dx)}${dy >= 0 ? " " : ""}${tenth(dy)}`
  }
  return d + "z"
}

/** Rings in metres to an SVG path in map units; counts outer shapes. */
function toSvg(paths: Paths, tolM: number, minArea: number, forward: Warp) {
  let count = 0
  const parts: Array<string> = []
  for (const ring of paths) {
    const v = simplifyRing(ring, tolM)
    if (v.length < 3 || Math.abs(ringArea(v)) < minArea) {
      continue
    }
    if (ClipperLib.Clipper.Orientation(ring)) {
      count++
    }
    parts.push(
      ringPath(
        v.map((p) => {
          const q = forward({ x: KM0.gx + p.x / 1000, y: KM0.gy + p.y / 1000 })
          return [Math.round(q.x * 10), Math.round(q.y * 10)]
        })
      )
    )
  }
  return { d: parts.join(""), count }
}

function warps() {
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
  return { layout, forward: stopWarps(real, drawn).forward }
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** The warped disc: centre and the mean distance of its warped rim. */
function warpedDisc(forward: Warp) {
  const c = forward({ x: KM0.gx, y: KM0.gy })
  const rim = circle(RADIUS_M, 72).map((p) =>
    forward({ x: KM0.gx + p.X / SCALE / 1000, y: KM0.gy + p.Y / SCALE / 1000 })
  )
  const r =
    rim.reduce((s, p) => s + Math.hypot(p.x - c.x, p.y - c.y), 0) / rim.length
  return { cx: r1(c.x), cy: r1(c.y), r: r1(r) }
}

const tick = (label: string, t0: number) =>
  console.log(`  ${label}: ${((performance.now() - t0) / 1000).toFixed(1)} s`)

function cellRect(x0: number, y0: number, size: number): Path {
  const [a, b] = [x0 * SCALE, (x0 + size) * SCALE]
  const [c, d] = [y0 * SCALE, (y0 + size) * SCALE]
  return [
    { X: a, Y: c },
    { X: b, Y: c },
    { X: b, Y: d },
    { X: a, Y: d },
  ]
}

/**
 * Morphological closing (buffer +CLOSE_M, union, buffer -CLOSE_M) run per
 * CELL_M square on the rings that reach it, each result cut back to its
 * cell, then the cells unioned row by row. One global pass takes ~15 min.
 */
function closedBuildings(raw: Paths): Paths {
  const boxes = raw.map((r) => {
    const xs = r.map((p) => p.X)
    const ys = r.map((p) => p.Y)
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  })
  const m = CELL_MARGIN_M * SCALE
  const rows: Paths = []
  for (let y0 = -RADIUS_M; y0 < RADIUS_M; y0 += CELL_M) {
    const row: Paths = []
    for (let x0 = -RADIUS_M; x0 < RADIUS_M; x0 += CELL_M) {
      const [x1, y1] = [(x0 + CELL_M) * SCALE, (y0 + CELL_M) * SCALE]
      const sel = raw.filter((_, i) => {
        const [a, b, c, d] = boxes[i]
        return (
          c >= x0 * SCALE - m &&
          a <= x1 + m &&
          d >= y0 * SCALE - m &&
          b <= y1 + m
        )
      })
      if (sel.length > 0) {
        const closed = offset(offset(sel, CLOSE_M), -CLOSE_M)
        row.push(
          ...clip(
            closed,
            [cellRect(x0, y0, CELL_M)],
            ClipperLib.ClipType.ctIntersection
          )
        )
      }
    }
    rows.push(...union(row))
  }
  return union(rows)
}

async function fabricShapes() {
  const t0 = performance.now()
  const disc = [circle(RADIUS_M)]
  const intersect = (p: Paths) =>
    clip(p, disc, ClipperLib.ClipType.ctIntersection)
  const raw = await buildingPaths()
  tick(`${raw.length} building rings loaded`, t0)
  const buildings = intersect(closedBuildings(raw))
  tick("buildings closed", t0)
  const lines = await roadPaths()
  const roads = intersect(
    union([...lines].flatMap(([half, paths]) => offset(paths, half, true)))
  )
  tick("roads buffered", t0)
  const elements = await areaElements()
  const parks = intersect(
    union(
      elements.filter((e) => !isWater(e.tags)).flatMap((e) => elementPaths(e))
    )
  )
  const box = [
    toLocal(BOX.north, BOX.west),
    toLocal(BOX.north, BOX.east),
    toLocal(BOX.south, BOX.east),
    toLocal(BOX.south, BOX.west),
  ]
  const water = clip(
    union(
      elements.filter((e) => isWater(e.tags)).flatMap((e) => elementPaths(e))
    ),
    [box],
    ClipperLib.ClipType.ctIntersection
  )
  tick("parks and water", t0)
  return { buildings, roads, parks, water }
}

/** The fabric under the day tram lines, 1 map unit to 1 px. */
async function preview(fabric: Record<string, string>, layout: TramMapLayout) {
  const [x, y, w, h] = layout.viewBox
  const lines = layout.lines
    .filter((l) => !l.isNight)
    .map((l) => `<path d="${l.d}"/>`)
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">
<defs><pattern id="dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="#c2d2f2"/></pattern></defs>
<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>
<path d="${fabric.buildings}" fill="#eceef0"/>
<path d="${fabric.roads}" fill="#fff"/>
<path d="${fabric.parks}" fill="#fff"/><path d="${fabric.parks}" fill="url(#dots)"/>
<path d="${fabric.water}" fill="#dbe6f8"/>
<g fill="none" stroke="#1f5fd6" stroke-width="3" stroke-linejoin="round">${lines}</g>
</svg>`
  const out = join(OUT_DIR, "fabric-preview.png")
  await sharp(Buffer.from(svg)).png().toFile(out)
  console.log(`wrote ${out}`)
}

async function main() {
  const t0 = performance.now()
  const { layout, forward } = warps()
  const shapes = await fabricShapes()
  const layer = (k: keyof typeof shapes) =>
    toSvg(shapes[k], SIMPLIFY[k], MIN_AREA[k], forward)
  const layers = {
    buildings: layer("buildings"),
    roads: layer("roads"),
    parks: layer("parks"),
    water: layer("water"),
  }
  const fabric = {
    buildings: layers.buildings.d,
    roads: layers.roads.d,
    parks: layers.parks.d,
    water: layers.water.d,
    disc: warpedDisc(forward),
  }
  mkdirSync(OUT_DIR, { recursive: true })
  const out = join(OUT_DIR, "fabric.json")
  const json = JSON.stringify(fabric)
  writeFileSync(out, json + "\n")
  const counts = Object.entries(layers)
    .map(([k, v]) => `${k} ${v.count} (${(v.d.length / 1024).toFixed(0)} kB)`)
    .join(", ")
  console.log(`wrote ${out}: ${(json.length / 1024).toFixed(0)} kB; ${counts}`)
  console.log(`disc ${JSON.stringify(fabric.disc)}`)
  tick("total", t0)
  if (process.argv.includes("--preview")) {
    await preview(fabric, layout)
  }
}

await main()
