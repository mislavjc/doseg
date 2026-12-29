/** The city under the route: one SVG string per frame, rasterised by sharp. */
import type { Look } from "../../app/promjene/map-types"
import type { Frame, XY } from "./geometry"
import { simplify } from "./geometry"
import type { Area, AreaKind, Layers, LonLat, Way } from "./osm-layers"

export interface Palette {
  ground: string
  area: Record<Exclude<AreaKind, "building">, string>
  building: string
  /** Edge under the larger streets, so they separate from the ground. */
  edge: string
  street: string
  minor: string
  rail: string
  railGap: string
  tram: string
}

/** The line pages' figure-ground, taken down to a pale wash. */
const PLAN: Palette = {
  ground: "#f3f6fb",
  area: {
    water: "#b9d0f3",
    wood: "#e2ece6",
    park: "#e2ece6",
    grass: "#ebf1ef",
  },
  building: "#cbd8ef",
  edge: "#d9e1ee",
  street: "#ffffff",
  minor: "#ffffff",
  rail: "#aeb9ca",
  railGap: "#f3f6fb",
  tram: "#c3cddd",
}

/** The same city as a negative on Zagreb blue. */
const NEGATIVE: Palette = {
  ground: "#0e51c9",
  area: {
    water: "#0a3a96",
    wood: "#0d4abb",
    park: "#0d4abb",
    grass: "#0e51c9",
  },
  building: "#4a7edb",
  edge: "#0e51c9",
  street: "#2a65d1",
  minor: "#1c5acd",
  rail: "#6f99e4",
  railGap: "#0e51c9",
  tram: "#3a72d6",
}

export const PALETTES: Record<Look, Palette> = {
  plan: PLAN,
  negative: NEGATIVE,
}

/** Real width in metres and the narrowest it may be drawn, in pixels. */
const STREETS = {
  motorway: [26, 4],
  trunk: [22, 3.6],
  primary: [20, 3.4],
  secondary: [17, 3],
  tertiary: [13, 2.3],
  motorway_link: [9, 1.6],
  trunk_link: [9, 1.6],
  primary_link: [9, 1.6],
  secondary_link: [9, 1.5],
  tertiary_link: [8, 1.4],
  unclassified: [9, 1.4],
  residential: [8, 1.2],
  living_street: [7, 1.1],
  pedestrian: [6, 1],
  service: [4, 0.6],
} satisfies Record<string, [number, number]>
const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)/u
const ORDER = Object.entries(STREETS).toReversed()

const r1 = (n: number) => Math.round(n * 10) / 10

const fill = (d: string, color: string) =>
  d && `<path d="${d}" fill="${color}" fill-rule="evenodd"/>`
const stroke = (d: string, color: string, w: number, extra = "") =>
  d &&
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${r1(w * 10) / 10}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`

export function baseSvg(
  layers: Layers,
  f: Frame,
  c: Palette,
  scale: number
): string {
  const M = 24
  const visible = (pts: Array<XY>) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    return x1 > -M && y1 > -M && x0 < f.w + M && y0 < f.h + M
  }
  const line = (pts: Array<LonLat>, close: boolean, tol: number) => {
    const xy = pts.map((p) => f.xy(p))
    if (xy.length < 2 || !visible(xy)) {
      return ""
    }
    const s = close ? xy : simplify(xy, tol)
    return `M${s.map(([x, y]) => `${r1(x)} ${r1(y)}`).join("L")}${close ? "Z" : ""}`
  }
  const area = (kind: AreaKind) =>
    layers.areas
      .filter((a: Area) => a.kind === kind)
      .map((a) => a.rings.map((r) => line(r, true, 0)).join(""))
      .join("")
  const ways = (test: (w: Way) => boolean) =>
    layers.ways
      .filter((w) => test(w) && !w.tunnel)
      .map((w) => line(w.pts, false, 0.15))
      .join("")
  const roads = ORDER.map(([cls, [metres, min]]) => ({
    cls,
    w: Math.max(min, metres / f.mpp),
    d: ways((w) => w.kind === "road" && w.cls === cls),
  }))
  const major = roads.filter((r) => MAJOR.test(r.cls))
  const parts = [
    fill(area("grass"), c.area.grass),
    fill(area("wood"), c.area.wood),
    fill(area("park"), c.area.park),
    stroke(
      ways((w) => w.kind === "stream"),
      c.area.water,
      0.8
    ),
    fill(area("water"), c.area.water),
    ...roads
      .filter((r) => !MAJOR.test(r.cls))
      .map((r) => stroke(r.d, c.minor, r.w)),
    fill(area("building"), c.building),
    stroke(
      ways((w) => w.kind === "rail" && w.cls === "rail"),
      c.rail,
      2.2
    ),
    stroke(
      ways((w) => w.kind === "rail" && w.cls === "rail"),
      c.railGap,
      1,
      `stroke-dasharray="4 4" style="stroke-linecap:butt"`
    ),
    ...major.map((r) => stroke(r.d, c.edge, r.w + 1.6)),
    ...major.map((r) => stroke(r.d, c.street, r.w)),
    stroke(
      ways((w) => w.kind === "tram"),
      c.tram,
      0.8
    ),
  ]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f.w * scale}" height="${f.h * scale}" viewBox="0 0 ${f.w} ${f.h}"><rect width="100%" height="100%" fill="${c.ground}"/>${parts.join("")}</svg>`
}
