import { countries } from "@trip/core"
import { geoArea, geoCentroid, geoDistance, geoGraticule10, geoPath, type GeoProjection } from "d3-geo"
import { feature, mesh } from "topojson-client"
import { topology } from "topojson-server"
import { presimplify, simplify } from "topojson-simplify"
import type { GeometryCollection, Topology } from "topojson-specification"

/** Natural Earth splits a few of the 195 into pieces the UN does not. */
const merges: Record<string, string> = { SOL: "SO", CYN: "CY" }
const known = new Set(countries.map((c) => c.code))

function codeOf(props: Record<string, string>): string {
  const merged = merges[props.ADM0_A3 ?? ""]
  if (merged !== undefined) return merged
  if (props.ADM0_A3 === "ATA") return "AQ"
  const code = props.ISO_A2_EH ?? ""
  return known.has(code) ? code : "other"
}

export type World = { topo: Topology; object: GeometryCollection }

export function buildWorld(ne: GeoJSON.FeatureCollection): World {
  const features = ne.features.map((f) => ({
    ...f,
    properties: { code: codeOf(f.properties as Record<string, string>) },
  }))
  /** Planar weight in square degrees: about half a pt at Europe's zoom, the closest view. */
  const topo = simplify(presimplify(topology({ land: { type: "FeatureCollection", features } })), 4e-4)
  return { topo, object: topo.objects.land as GeometryCollection }
}

type Shape = { code: string; geometry: GeoJSON.Geometry }

/** One shape per code: the features that share a code are drawn as one country. */
export function shapes(world: World): Shape[] {
  const fc = feature(world.topo, world.object) as GeoJSON.FeatureCollection
  const byCode = new Map<string, GeoJSON.Geometry[]>()
  for (const f of fc.features) {
    const code = (f.properties as { code: string }).code
    byCode.set(code, [...(byCode.get(code) ?? []), f.geometry])
  }
  return [...byCode].map(([code, parts]) => ({
    code,
    geometry: { type: "GeometryCollection", geometries: parts },
  }))
}

const round = (d: string | null) => (d ?? "").replaceAll(/(\d+\.\d)\d+/g, "$1")

function polygons(geometry: GeoJSON.Geometry): GeoJSON.Polygon[] {
  if (geometry.type === "Polygon") return [geometry]
  if (geometry.type === "MultiPolygon") return geometry.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }))
  if (geometry.type === "GeometryCollection") return geometry.geometries.flatMap(polygons)
  return []
}

/** The largest polygon's centroid, so France's label sits on France and not in the Atlantic. */
function mainCentroid(parts: GeoJSON.Polygon[]): [number, number] {
  const largest = parts.toSorted((a, b) => geoArea(b) - geoArea(a))[0]
  return largest ? geoCentroid(largest) : [Number.NaN, Number.NaN]
}

export type ViewPaths = {
  countries: Record<string, { d: string; anchor: [number, number] | null; area: number }>
  other: string
  borders: string
  graticule: string
}

const codeOfGeometry = (g: { properties?: unknown }) => (g.properties as { code: string }).code

type Box = { width: number; height: number }
type Visible = (point: GeoJSON.Position) => boolean

/** A point counts when it projects inside the view (plus a margin) on the visible side of the globe. */
function visibility(projection: GeoProjection, box: Box): Visible {
  const pad = 40
  const centre = projection.invert?.([box.width / 2, box.height / 2]) ?? [0, 0]
  const hemisphere = projection.clipAngle() > 0
  return ([lon = 0, lat = 0]) => {
    if (hemisphere && geoDistance([lon, lat], centre) > Math.PI / 2) return false
    const xy = projection([lon, lat])
    return xy !== null && xy[0] > -pad && xy[1] > -pad && xy[0] < box.width + pad && xy[1] < box.height + pad
  }
}

export function viewPaths(world: World, projection: GeoProjection, box: Box): ViewPaths {
  const path = geoPath(projection)
  const visible = visibility(projection, box)
  const out: ViewPaths["countries"] = {}
  let other = ""
  for (const { code, geometry: full } of shapes(world)) {
    const parts = polygons(full).filter((p) => p.coordinates[0]?.some(visible))
    const geometry: GeoJSON.MultiPolygon = { type: "MultiPolygon", coordinates: parts.map((p) => p.coordinates) }
    const d = round(path(geometry))
    if (code === "other") {
      other += d
      continue
    }
    if (d === "") continue
    const anchor = projection(mainCentroid(parts))
    out[code] = {
      d,
      anchor: anchor && !Number.isNaN(anchor[0]) ? [Math.round(anchor[0] * 10) / 10, Math.round(anchor[1] * 10) / 10] : null,
      area: Math.round(path.area(geometry)),
    }
  }
  const shared = mesh(world.topo, world.object, (a, b) => codeOfGeometry(a) !== codeOfGeometry(b))
  const borders = round(path({ ...shared, coordinates: shared.coordinates.filter((line) => line.some(visible)) }))
  return { countries: out, other, borders, graticule: round(path(geoGraticule10())) }
}
