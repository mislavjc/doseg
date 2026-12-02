/**
 * Shared pieces of the OSM background scripts (build-tram-map-basemap.ts,
 * build-tram-map-fabric.ts): ring stitching, ring area, and the stop-fitted
 * warp from geography onto the committed layout.
 */

import { readJson } from "../json"
import type { Pt } from "./geometry"
import { loadNetwork } from "./graph"
import { toSeg } from "./schematic"
import { stopWarps } from "./warp"
import type { TramMapLayout } from "@/lib/tram-map-layout"

interface LatLon {
  lat: number
  lon: number
}

export const sameLatLon = (a: LatLon, b: LatLon) =>
  a.lat === b.lat && a.lon === b.lon

/** Join a relation's member ways of one role into rings. */
export function stitch<T extends LatLon>(
  parts: Array<Array<T>>
): Array<Array<T>> {
  const open = parts.filter((p) => p.length > 1)
  const rings: Array<Array<T>> = []
  while (open.length > 0) {
    const ring = [...(open.shift() ?? [])]
    for (;;) {
      const end = ring.at(-1) ?? ring[0]
      const i = sameLatLon(ring[0], end)
        ? -1
        : open.findIndex(
            (p) => sameLatLon(p[0], end) || sameLatLon(p.at(-1) ?? end, end)
          )
      if (i < 0) {
        break
      }
      const [p] = open.splice(i, 1)
      ring.push(...(sameLatLon(p[0], end) ? p : p.toReversed()).slice(1))
    }
    rings.push(ring)
  }
  return rings
}

/** Shoelace area. */
export const ringArea = (v: Array<Pt>) =>
  v.reduce((a, p, i) => {
    const q = v[(i + 1) % v.length]
    return a + (p.x * q.y - q.x * p.y) / 2
  }, 0)

const SAVA = "data/karta-tramvaja/sava.json"
/** Km from the Sava within which a stop pins the warp, to keep its bank. */
const NEAR_SAVA = 0.6
/**
 * A label-fit layout (build-tram-map.ts --label-fit, DOSE-16 pass 15) is
 * being drawn: its stops sit where their names fit, not where they are.
 */
const LABEL_FIT = process.env.TRAM_LABEL_FIT === "1"

/**
 * Stations' real and drawn positions and the warp between them, fitted on
 * every station; for a label-fit layout, only on the termini and
 * interchanges, whose places the layout keeps, and on the stops near the
 * Sava, so each keeps its bank. Its other stops would only crease the warp.
 */
export function layoutWarp(layoutPath: string, networkPath: string) {
  const layout = readJson<TramMapLayout>(layoutPath)
  const net = loadNetwork(networkPath)
  const drawnById = new Map(layout.stations.map((s) => [s.id, s]))
  const real = net.stations.map((s) => ({ x: s.gx, y: s.gy }))
  const drawn = net.stations.map((s) => {
    const d = drawnById.get(s.id)
    if (d === undefined) {
      throw new Error(`station ${s.id} missing from the layout`)
    }
    return { x: d.x, y: d.y }
  })
  const sava = readJson<Array<[number, number]>>(SAVA)
  const nearSava = (p: Pt) =>
    sava
      .slice(1)
      .some(
        ([x, y], i) =>
          toSeg(p, { x: sava[i][0], y: sava[i][1] }, { x, y }) < NEAR_SAVA
      )
  const pinned = net.stations.map(
    (s, i) =>
      !LABEL_FIT || drawnById.get(s.id)?.kind !== "tick" || nearSava(real[i])
  )
  const { forward } = stopWarps(
    real.filter((_, i) => pinned[i]),
    drawn.filter((_, i) => pinned[i])
  )
  return { layout, drawn, forward }
}
