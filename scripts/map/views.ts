import { geoMercator, geoOrthographic, type GeoProjection } from "d3-geo"

/** Pixels per pt in the rendered textures: 3 matches an iPhone's @3x screen. */
export const DENSITY = 3

type MercatorView = {
  kind: "mercator"
  /** pt per radian of longitude. */
  k: number
  /** Centre of the pannable extent, [lon, lat]. */
  centre: [number, number]
  /** Pannable extent in pt; at least the screen so the map always fills it. */
  size: [number, number]
}

type OrthoView = {
  kind: "orthographic"
  /** Globe radius in pt. */
  r: number
  /** Centre of the visible hemisphere, [lon, lat]. */
  centre: [number, number]
  /** Clip to a smaller disk (pt) than the full hemisphere. */
  clip?: number
}

export type View = MercatorView | OrthoView

/** The screen the map views are drawn for (iPhone 17 Pro, pt). */
export const SCREEN = { width: 402, height: 874 } as const

/**
 * Europe reproduces the Paper frame M03: plain Mercator at 447.5 pt/rad with -19.58°E at the
 * left edge and 72.4°N at the top (measured from its 10° graticule), so its screen centre sits
 * at 6.15°E, 46.0°N. Other continents use the same projection, fitted to the screen.
 */
export const views = {
  globe: { kind: "orthographic", r: 178, centre: [-22, 38] },
  europe: { kind: "mercator", k: 447.5, centre: [12, 48], size: [800, 1150] },
  asia: { kind: "mercator", k: 220, centre: [88, 34], size: [640, 1000] },
  africa: { kind: "mercator", k: 340, centre: [18, 2], size: [640, 1050] },
  "north-america": { kind: "mercator", k: 230, centre: [-98, 42], size: [640, 1050] },
  "south-america": { kind: "mercator", k: 420, centre: [-62, -24], size: [640, 1100] },
  oceania: { kind: "mercator", k: 260, centre: [158, -18], size: [700, 1050] },
  antarctica: { kind: "orthographic", r: 380, centre: [0, -90], clip: 250 },
} satisfies Record<string, View>

/** Where each view opens: the screen centre, [lon, lat]. */
export const cameras: Record<string, [number, number]> = {
  europe: [6.15, 46.0],
}

export type ViewName = keyof typeof views

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))

/** The projection in pt, translated so the extent's top-left corner is the origin. */
export function project(view: View): { projection: GeoProjection; width: number; height: number } {
  if (view.kind === "orthographic") {
    const size = 2 * (view.clip ?? view.r)
    const projection = geoOrthographic()
      .rotate([-view.centre[0], -view.centre[1]])
      .scale(view.r)
      .translate([size / 2, size / 2])
      .clipAngle(90)
    return { projection, width: size, height: size }
  }
  const [width, height] = view.size
  const projection = geoMercator()
    .rotate([-view.centre[0], 0])
    .scale(view.k)
    .translate([width / 2, height / 2 + view.k * mercY(view.centre[1])])
  return { projection, width, height }
}
