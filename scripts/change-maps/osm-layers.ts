/**
 * Streets, water, parks, woods, rails and buildings around Zagreb from
 * data/osm/croatia.osm.pbf (scripts/setup-data.sh downloads it).
 *
 * The file lists nodes, then ways, then relations, so this reads it three
 * times: which nodes are in the box and which relations we want, then the
 * member ways of those relations, then the coordinates. The result is cached
 * under .cache/change-maps/, so only the first run pays for the reads.
 */
import {
  createReadStream,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import createParser from "osm-pbf-parser"
import through2 from "through2"

import { readJson } from "../lib/json"

const PBF = join(process.cwd(), "data", "osm", "croatia.osm.pbf")
const CACHE = join(process.cwd(), ".cache", "change-maps")
const VERSION = 5
/** Zagreb and the nearest ring of settlements ZET serves. */
const BOX = { w: 15.8, s: 45.68, e: 16.18, n: 45.9 }

export type LonLat = [number, number]
export type AreaKind = "building" | "water" | "wood" | "park" | "grass"
export interface Area {
  kind: AreaKind
  name?: string
  rings: Array<Array<LonLat>>
}
export interface Way {
  kind: "road" | "tram" | "rail" | "river" | "stream"
  cls: string
  name?: string
  tunnel?: boolean
  bridge?: boolean
  /** Node ids, so a named detour can be walked junction by junction. */
  refs: Array<number>
  pts: Array<LonLat>
}
interface Place {
  name: string
  cls: string
  at: LonLat
}
export interface Layers {
  /** Named settlements and neighbourhoods. */
  places: Array<Place>
  areas: Array<Area>
  ways: Array<Way>
}

type Tags = Record<string, string>
interface Item {
  type: "node" | "way" | "relation"
  id: number
  lat: number
  lon: number
  tags?: Tags
  refs?: Array<number>
  members?: Array<{ type: string; id: number; role: string }>
}

function read(onItem: (i: Item) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    createReadStream(PBF)
      .pipe(createParser())
      .pipe(
        through2.obj((items: Array<Item>, _e: string, next: () => void) => {
          items.forEach((i) => onItem(i))
          next()
        })
      )
      .on("finish", () => resolve())
      .on("error", reject)
  })
}

function areaKind(t: Tags): AreaKind | null {
  if (t.building && t.building !== "no") {
    return "building"
  }
  if (t.natural === "water" || t.waterway === "riverbank") {
    return "water"
  }
  if (t.natural === "wood" || t.landuse === "forest") {
    return "wood"
  }
  if (
    t.leisure === "park" ||
    t.leisure === "golf_course" ||
    t.landuse === "cemetery" ||
    t.landuse === "recreation_ground"
  ) {
    return "park"
  }
  if (
    t.landuse === "grass" ||
    t.landuse === "meadow" ||
    t.natural === "grassland" ||
    t.natural === "scrub"
  ) {
    return "grass"
  }
  return null
}

function wayKind(t: Tags): Pick<Way, "kind" | "cls"> | null {
  if (t.highway) {
    return { kind: "road", cls: t.highway }
  }
  if (t.railway === "tram") {
    return { kind: "tram", cls: "tram" }
  }
  if (t.railway === "rail") {
    return { kind: "rail", cls: t.service ? "siding" : "rail" }
  }
  if (t.waterway === "river" || t.waterway === "canal") {
    return { kind: "river", cls: t.waterway }
  }
  if (t.waterway === "stream") {
    return { kind: "stream", cls: "stream" }
  }
  return null
}

/** Join member ways end to end into closed rings. */
function joinRings(ways: Array<Array<number>>): Array<Array<number>> {
  const open = ways.filter((w) => w.length > 1)
  const rings: Array<Array<number>> = []
  while (open.length > 0) {
    const ring = [...(open.pop() ?? [])]
    for (;;) {
      const end = ring.at(-1)
      if (ring[0] === end) {
        rings.push(ring)
        break
      }
      const i = open.findIndex((w) => w[0] === end || w.at(-1) === end)
      if (i < 0) {
        break
      }
      const [next] = open.splice(i, 1)
      ring.push(...(next[0] === end ? next : next.toReversed()).slice(1))
    }
  }
  return rings
}

interface Relation {
  members: Array<number>
  tags: Tags
}

/** Ways and relations as lines and areas with coordinates. */
function shapes(
  ways: Map<number, { refs: Array<number>; tags: Tags }>,
  relations: Array<Relation>,
  members: Map<number, Array<number>>,
  at: Map<number, LonLat>
) {
  const coords = (refs: Array<number>) =>
    refs.flatMap((r) => {
      const p = at.get(r)
      return p ? [p] : []
    })

  const out: Pick<Layers, "areas" | "ways"> = { areas: [], ways: [] }
  for (const { refs, tags } of ways.values()) {
    const line = wayKind(tags)
    if (line) {
      const kept = refs.filter((r) => at.has(r))
      out.ways.push({
        ...line,
        name: tags.name,
        tunnel: !!tags.tunnel && tags.tunnel !== "no",
        bridge: !!tags.bridge && tags.bridge !== "no",
        refs: line.kind === "road" ? kept : [],
        pts: coords(kept),
      })
      continue
    }
    const kind = areaKind(tags)
    if (kind && refs[0] === refs.at(-1)) {
      out.areas.push({ kind, name: tags.name, rings: [coords(refs)] })
    }
  }
  for (const { members: m, tags } of relations) {
    const kind = areaKind(tags)
    const rings = joinRings(m.map((id) => members.get(id) ?? [])).map((r) =>
      coords(r)
    )
    if (kind && rings.length > 0) {
      out.areas.push({ kind, name: tags.name, rings })
    }
  }
  return out
}

async function parse(): Promise<Layers> {
  const inBox = new Set<number>()
  const places: Array<Place> = []
  const ways = new Map<number, { refs: Array<number>; tags: Tags }>()
  const relations: Array<Relation> = []
  await read((i) => {
    if (i.type === "node") {
      if (i.lon > BOX.w && i.lon < BOX.e && i.lat > BOX.s && i.lat < BOX.n) {
        inBox.add(i.id)
        if (i.tags?.place && i.tags.name) {
          places.push({
            name: i.tags.name,
            cls: i.tags.place,
            at: [i.lon, i.lat],
          })
        }
      }
    } else if (i.type === "way") {
      const t = i.tags ?? {}
      const refs = i.refs ?? []
      if ((areaKind(t) || wayKind(t)) && refs.some((r) => inBox.has(r))) {
        ways.set(i.id, { refs, tags: t })
      }
    } else if (i.tags?.type === "multipolygon" && areaKind(i.tags)) {
      relations.push({
        members: (i.members ?? [])
          .filter((m) => m.type === "way")
          .map((m) => m.id),
        tags: i.tags,
      })
    }
  })

  const wanted = new Set(relations.flatMap((r) => r.members))
  const members = new Map<number, Array<number>>()
  await read((i) => {
    if (i.type === "way" && wanted.has(i.id)) {
      members.set(i.id, i.refs ?? [])
    }
  })
  const near = relations.filter((r) =>
    r.members.some((m) => members.get(m)?.some((n) => inBox.has(n)))
  )

  const need = new Set<number>()
  for (const w of ways.values()) {
    for (const r of w.refs) {
      need.add(r)
    }
  }
  for (const r of near) {
    for (const n of r.members.flatMap((m) => members.get(m) ?? [])) {
      need.add(n)
    }
  }
  const at = new Map<number, LonLat>()
  await read((i) => {
    if (i.type === "node" && need.has(i.id)) {
      at.set(i.id, [+i.lon.toFixed(6), +i.lat.toFixed(6)])
    }
  })
  return { places, ...shapes(ways, near, members, at) }
}

export async function loadLayers(): Promise<Layers> {
  if (!existsSync(PBF)) {
    throw new Error(`${PBF} is missing - run scripts/setup-data.sh`)
  }
  const { size, mtimeMs } = statSync(PBF)
  const path = join(
    CACHE,
    `layers-${VERSION}-${size}-${Math.trunc(mtimeMs)}.json`
  )
  if (existsSync(path)) {
    return readJson<Layers>(path)
  }
  console.error("Reading OSM layers (about two minutes, cached afterwards)...")
  const layers = await parse()
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(path, JSON.stringify(layers))
  return layers
}
