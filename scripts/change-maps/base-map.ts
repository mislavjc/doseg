/** The city under the route, as one flat image per frame. */
import sharp from "sharp"

import type { Frame, XY } from "./geometry"
import { simplify } from "./geometry"
import type { Rect as Box } from "./labels"
import type { AreaKind, Layers, LonLat, Way } from "./osm-layers"
import { reliefPng } from "./relief"
import type { ReliefStyle } from "./relief"

type Rect = Box & { angle?: number }

const INK = {
  land: "#f3f6f4",
  built: "#e4eaf5",
  building: "#b6c5e3",
  wood: "#cde1d1",
  park: "#d5e7d7",
  grass: "#e6efe6",
  water: "#a6c5f4",
  shore: "#8bb1ea",
  street: "#ffffff",
  edge: "#bdc9de",
  rail: "#8f9cb3",
  tram: "#aebbd2",
}

/** Slopes in cool grey-blue, as on Swiss sheets; contours stay a whisper. */
const RELIEF: ReliefStyle = {
  lift: 3.6,
  soft: 2.2,
  shade: [44, 78, 110],
  strength: 0.62,
  contour: { every: 10, color: [74, 112, 116], alpha: 0.2 },
}

/** Zoomed out further than this, only streets that lead somewhere are drawn. */
const CLOSE = 4.5
/** A footprint smaller than this, in square pixels, stays part of its block. */
const LEGIBLE = 16

function footprint(ring: Array<XY>): number {
  return Math.abs(
    ring.reduce((sum, [x, y], i) => {
      const [nx, ny] = ring[(i + 1) % ring.length]
      return sum + (x * ny - nx * y) / 2
    }, 0)
  )
}

/** Real width in metres; narrowest width in pixels, close and zoomed out. */
const STREETS = {
  motorway: [26, 5, 4.4],
  trunk: [22, 4.6, 4],
  primary: [20, 4.6, 3.8],
  secondary: [17, 4.2, 3.4],
  tertiary: [13, 3.6, 2.6],
  motorway_link: [9, 2.4, 1.8],
  trunk_link: [9, 2.4, 1.8],
  primary_link: [9, 2.4, 1.8],
  secondary_link: [9, 2.4, 1.6],
  tertiary_link: [8, 2.2, 1.4],
  unclassified: [9, 2.4, 1.3],
  residential: [8, 2.2, 1.1],
  living_street: [7, 2, 1],
  pedestrian: [6, 1.6, 0.8],
  service: [4, 1.1, 0],
} satisfies Record<string, [number, number, number]>
const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)/u
const ORDER = Object.entries(STREETS).toReversed()

const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100

function drawer(layers: Layers, f: Frame) {
  const M = 24
  const visible = (pts: Array<XY>) => {
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    return (
      Math.max(...xs) > -M &&
      Math.max(...ys) > -M &&
      Math.min(...xs) < f.w + M &&
      Math.min(...ys) < f.h + M
    )
  }
  const path = (pts: Array<LonLat>, close: boolean) => {
    const xy = pts.map((p) => f.xy(p))
    if (xy.length < 2 || !visible(xy)) {
      return ""
    }
    const s = close ? xy : simplify(xy, 0.12)
    return `M${s.map(([x, y]) => `${r2(x)} ${r2(y)}`).join("L")}${close ? "Z" : ""}`
  }
  return {
    area: (kind: AreaKind, least = 0) =>
      layers.areas
        .filter(
          (a) =>
            a.kind === kind &&
            (least === 0 || footprint(a.rings[0].map((p) => f.xy(p))) >= least)
        )
        .map((a) => a.rings.map((r) => path(r, true)).join(""))
        .map((d) => d && `<path d="${d}" fill-rule="evenodd"/>`)
        .join(""),
    ways: (test: (w: Way) => boolean) =>
      layers.ways
        .filter((w) => test(w) && !w.tunnel)
        .map((w) => path(w.pts, false))
        .join(""),
  }
}

const group = (d: string, color: string, extra = "") =>
  d && `<g fill="${color}" ${extra}>${d}</g>`
const stroke = (d: string, color: string, w: number, extra = "") =>
  d &&
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${r2(w)}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`

/** Land, woods and water: what the relief is laid over. */
function land(layers: Layers, f: Frame): string {
  const { area, ways } = drawer(layers, f)
  const close = f.mpp < CLOSE
  const houses = area("building")
  const spread = r1((close ? 30 : 26) / f.mpp)
  return [
    group(area("grass"), INK.grass),
    group(area("wood"), INK.wood),
    group(area("park"), INK.park),
    // Buildings grown until neighbours touch, then shrunk back: the built-up
    // area as it is, not as landuse polygons claim it.
    group(houses, INK.built, 'filter="url(#blocks)"'),
    stroke(
      ways((w) => w.kind === "stream"),
      INK.shore,
      close ? 1.2 : 0.9
    ),
    group(
      area("water"),
      INK.water,
      `stroke="${INK.shore}" stroke-width="1" paint-order="stroke"`
    ),
    `<defs><filter id="blocks" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse"><feMorphology operator="dilate" radius="${spread}"/><feGaussianBlur stdDeviation="${r1(spread * 0.6)}"/><feComponentTransfer><feFuncA type="linear" slope="14" intercept="-10"/></feComponentTransfer><feComposite in2="SourceAlpha" operator="over" result="shape"/><feFlood flood-color="${INK.built}"/><feComposite in2="shape" operator="in"/></filter></defs>`,
  ].join("")
}

/** Streets, rails and houses, fading out under every name. */
function city(layers: Layers, f: Frame, clear: Array<Rect>): string {
  const { area, ways } = drawer(layers, f)
  const close = f.mpp < CLOSE
  const roads = ORDER.map(([cls, [metres, near, far]]) => ({
    cls,
    w: Math.max(close ? near : far, metres / f.mpp),
    d: ways((w) => w.kind === "road" && w.cls === cls),
  })).filter((r) => close || r.cls !== "service")
  const major = roads.filter((r) => MAJOR.test(r.cls))
  const minor = roads.filter((r) => !MAJOR.test(r.cls))
  const rail = ways((w) => w.kind === "rail" && w.cls === "rail")
  const holes = clear
    .map(
      (r) =>
        `<rect x="${r1(r.x - 3)}" y="${r1(r.y - 1)}" width="${r1(r.w + 6)}" height="${r1(r.h + 2)}" ${r.angle === undefined ? "" : `transform="rotate(${r.angle} ${r1(r.x + r.w / 2)} ${r1(r.y + r.h / 2)})"`}/>`
    )
    .join("")
  return [
    `<defs><filter id="soft" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="3"/></filter><mask id="names" maskUnits="userSpaceOnUse" x="0" y="0" width="${f.w}" height="${f.h}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000" fill-opacity=".86" filter="url(#soft)">${holes}</g></mask></defs><g mask="url(#names)">`,
    ...(close
      ? minor.map((r) => stroke(r.d, INK.edge, r.w + 1, 'opacity=".55"'))
      : []),
    ...minor.map((r) => stroke(r.d, INK.street, r.w)),
    group(area("building", close ? 0 : LEGIBLE), INK.building),
    stroke(rail, INK.rail, close ? 2.4 : 1.6),
    stroke(
      rail,
      INK.street,
      close ? 1.2 : 0.8,
      'stroke-dasharray="5 5" style="stroke-linecap:butt"'
    ),
    ...major.map((r) => stroke(r.d, INK.edge, r.w + 1.6)),
    ...major.map((r) => stroke(r.d, INK.street, r.w)),
    stroke(
      ways((w) => w.kind === "tram"),
      INK.tram,
      0.8
    ),
    "</g>",
  ].join("")
}

export async function baseImage(
  layers: Layers,
  f: Frame,
  scale: number,
  clear: Array<Rect>,
  relief: boolean
): Promise<Buffer> {
  const svg = (body: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${f.w * scale}" height="${f.h * scale}" viewBox="0 0 ${f.w} ${f.h}">${body}</svg>`
    )
  const under = `<rect width="100%" height="100%" fill="${INK.land}"/>${land(layers, f)}`
  return sharp(svg(under), { unlimited: true })
    .composite([
      ...(relief ? [{ input: await reliefPng(f, scale, RELIEF) }] : []),
      {
        input: await sharp(svg(city(layers, f, clear)), { unlimited: true })
          .png()
          .toBuffer(),
      },
    ])
    .png()
    .toBuffer()
}
