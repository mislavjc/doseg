/**
 * Background for /karta-tramvaja, aligned with the schematic.
 *
 *   bun scripts/build-tram-map-basemap.ts
 *
 * The OSM basemap (buildings and road fills, scripts/lib/osm-basemap.ts, the
 * same figure-ground as the dithered line heroes) is pulled into schematic
 * space through the stop-fitted thin-plate spline (scripts/lib/tram-map/
 * warp.ts), so streets and blocks sit where the schematic puts the stops
 * around them. It fades out away from the network with an ordered dither
 * and is written as a two-colour PNG. A few landmarks (Maksimir, Bundek,
 * Jarun, the Lenuci horseshoe parks, Gornji grad) are warped the same way
 * and kept as vector washes. Run after scripts/build-tram-map.ts; it reads
 * the committed layout.
 *
 * Writes public/karta-tramvaja/basemap.png and
 * data/karta-tramvaja/background.json.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs"

import sharp from "sharp"

import { readJson } from "./lib/json"
import { mercX, mercY } from "./lib/dither-crop"
import { loadBasemap, renderBasemap } from "./lib/osm-basemap"
import { fromKm, loadNetwork, toKm } from "./lib/tram-map/graph"
import type { Pt } from "./lib/tram-map/geometry"
import type { Warp } from "./lib/tram-map/warp"
import { stopWarps } from "./lib/tram-map/warp"
import type { TramMapBackground, TramMapLayout } from "@/lib/tram-map-layout"

const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"
const OUT_PNG = "public/karta-tramvaja/basemap.png"
const OUT_JSON = "data/karta-tramvaja/background.json"
const LANDMARKS = ".cache/tram-map/landmarks.json"
const OVERPASS = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"

/** Mirrors --blue-pale in app/globals.css (PNG pixels can't read CSS vars). */
const BLUE_PALE = [0xc2, 0xd2, 0xf2, 0xff]
/** Basemap zoom: about 7 m per pixel, a little finer than the drawing. */
const ZOOM = 14
const WORLD = 256 * 2 ** ZOOM
/** Inverse warp evaluated every STEP output pixels, bilinear in between. */
const STEP = 6
/** Fade from full density at FULL map units from any stop to none at NONE. */
const FULL = 90
const NONE = 260

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (v) => (v + 0.5) / 16
)

/** OSM ids of the landmark washes. */
const PARKS = {
  way: [
    29_023_160, 35_866_855, 141_581_857, 203_987_011, 210_980_637, 210_980_638,
    435_637_069,
  ],
  relation: [1_147_778, 14_183_357],
}
const WATER = { way: [] as Array<number>, relation: [2_149_852, 4_030_503] }
const OLD_TOWN = { way: [397_593_718], relation: [] as Array<number> }

interface Element {
  type: "way" | "relation"
  id: number
  geometry?: Array<{ lat: number; lon: number }>
  members?: Array<{
    type: string
    role: string
    geometry?: Array<{ lat: number; lon: number }>
  }>
}

async function landmarks(): Promise<Array<Element>> {
  if (!existsSync(LANDMARKS)) {
    const ids = (t: "way" | "relation") =>
      [PARKS, WATER, OLD_TOWN].flatMap((g) => g[t]).join(",")
    const query = `[out:json][timeout:90];(way(id:${ids("way")});relation(id:${ids("relation")}););out geom;`
    const res = await fetch(OVERPASS, {
      method: "POST",
      body: new URLSearchParams({ data: query }),
    })
    if (!res.ok) {
      throw new Error(`Overpass ${res.status}`)
    }
    writeFileSync(LANDMARKS, await res.text())
  }
  return readJson<{ elements: Array<Element> }>(LANDMARKS).elements
}

interface LatLon {
  lat: number
  lon: number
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

function perp(p: Pt, a: Pt, b: Pt) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  return (
    Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / (Math.hypot(dx, dy) || 1)
  )
}

function simplify(pts: Array<Pt>, tol: number): Array<Pt> {
  if (pts.length < 3) {
    return pts
  }
  let [idx, max] = [0, 0]
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perp(pts[i], pts[0], pts.at(-1) ?? pts[0])
    if (d > max) {
      ;[idx, max] = [i, d]
    }
  }
  return max <= tol
    ? [pts[0], pts.at(-1) ?? pts[0]]
    : [
        ...simplify(pts.slice(0, idx + 1), tol).slice(0, -1),
        ...simplify(pts.slice(idx), tol),
      ]
}

interface Grid {
  w: number
  h: number
  gw: number
  /** World pixel at zoom ZOOM per grid node, and the fade there (0-1). */
  gx: Float64Array
  gy: Float64Array
  fade: Float64Array
}

/** The inverse warp and the fade sampled every STEP output pixels. */
function warpGrid(
  layout: TramMapLayout,
  drawn: Array<Pt>,
  inverse: Warp
): Grid {
  const [vx, vy, vw, vh] = layout.viewBox
  const [w, h] = [Math.ceil(vw), Math.ceil(vh)]
  const gw = Math.ceil(w / STEP) + 2
  const gh = Math.ceil(h / STEP) + 2
  const grid = {
    w,
    h,
    gw,
    gx: new Float64Array(gw * gh),
    gy: new Float64Array(gw * gh),
    fade: new Float64Array(gw * gh),
  }
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const p = { x: vx + i * STEP, y: vy + j * STEP }
      const km = inverse(p)
      const ll = fromKm(km.x, km.y)
      const near = Math.min(
        ...drawn.map((d) => Math.hypot(d.x - p.x, d.y - p.y))
      )
      const t = Math.max(0, Math.min(1, (NONE - near) / (NONE - FULL)))
      grid.gx[j * gw + i] = mercX(ll.lon, WORLD)
      grid.gy[j * gw + i] = mercY(ll.lat, WORLD)
      grid.fade[j * gw + i] = t * t * (3 - 2 * t)
    }
  }
  return grid
}

/** The basemap mask pulled through the grid, dithered out by the fade. */
async function renderImage(g: Grid): Promise<Buffer> {
  const live = [...g.fade.keys()].filter((k) => g.fade[k] > 0)
  const x0 = Math.floor(Math.min(...live.map((k) => g.gx[k])))
  const y0 = Math.floor(Math.min(...live.map((k) => g.gy[k])))
  const mw = Math.ceil(Math.max(...live.map((k) => g.gx[k]))) - x0 + 1
  const mh = Math.ceil(Math.max(...live.map((k) => g.gy[k]))) - y0 + 1
  console.log(`basemap mask ${mw}x${mh} at z${ZOOM}`)
  const mask = renderBasemap(await loadBasemap(), ZOOM, x0, y0, mw, mh, {
    erase: 0,
    blue: -0.5,
    outline: 0,
    ss: 2,
    cov: 0.5,
  })
  const rgba = Buffer.alloc(g.w * g.h * 4)
  for (let y = 0; y < g.h; y++) {
    const j = Math.floor(y / STEP)
    const fy = y / STEP - j
    for (let x = 0; x < g.w; x++) {
      const i = Math.floor(x / STEP)
      const fx = x / STEP - i
      const k = j * g.gw + i
      const lerp = (a: Float64Array) =>
        (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) +
        (a[k + g.gw] * (1 - fx) + a[k + g.gw + 1] * fx) * fy
      if (lerp(g.fade) <= BAYER[(y % 4) * 4 + (x % 4)]) {
        continue
      }
      const mx = Math.round(lerp(g.gx)) - x0
      const my = Math.round(lerp(g.gy)) - y0
      if (
        mx >= 0 &&
        my >= 0 &&
        mx < mw &&
        my < mh &&
        mask[my * mw + mx] === 1
      ) {
        rgba.set(BLUE_PALE, (y * g.w + x) * 4)
      }
    }
  }
  return rgba
}

/** Warped landmark rings of one group as a single SVG path. */
function landmarkPath(
  elements: Array<Element>,
  group: { way: Array<number>; relation: Array<number> },
  forward: Warp
): string {
  const rings = elements
    .filter((e) => group[e.type].includes(e.id))
    .flatMap((e) => ringsOf(e))
  return rings
    .flatMap((ring) => {
      const pts = ring.map((ll) => {
        const km = toKm(ll.lat, ll.lon)
        return forward({ x: km.gx, y: km.gy })
      })
      const half = Math.floor(pts.length / 2)
      const out = [
        ...simplify(pts.slice(0, half + 1), 1.5).slice(0, -1),
        ...simplify(pts.slice(half), 1.5),
      ]
      return out.length > 2 ? [out] : []
    })
    .map(
      (pts) =>
        pts
          .map(
            (p, i) =>
              `${i === 0 ? "M" : "L"}${Math.round(p.x)} ${Math.round(p.y)}`
          )
          .join("") + "Z"
    )
    .join("")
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
  const warp = stopWarps(real, drawn)
  const grid = warpGrid(layout, drawn, warp.inverse)
  mkdirSync("public/karta-tramvaja", { recursive: true })
  await sharp(await renderImage(grid), {
    raw: { width: grid.w, height: grid.h, channels: 4 },
  })
    .png({ palette: true, colours: 2, compressionLevel: 9, effort: 10 })
    .toFile(OUT_PNG)
  const elements = await landmarks()
  const [vx, vy] = layout.viewBox
  const background: TramMapBackground = {
    image: {
      href: "/karta-tramvaja/basemap.png",
      x: vx,
      y: vy,
      width: grid.w,
      height: grid.h,
    },
    parks: landmarkPath(elements, PARKS, warp.forward),
    water: landmarkPath(elements, WATER, warp.forward),
    oldTown: landmarkPath(elements, OLD_TOWN, warp.forward),
  }
  writeFileSync(OUT_JSON, JSON.stringify(background, null, 1) + "\n")
  console.log(`wrote ${OUT_PNG} (${grid.w}x${grid.h}) and ${OUT_JSON}`)
}

await main()
