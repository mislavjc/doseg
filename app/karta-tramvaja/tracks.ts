"use client"

import { useMemo } from "react"

import type { TramMapData } from "@/lib/tram-map-data"
import type { Lod } from "./lod"

export interface Track {
  pts: Array<[number, number]>
  cum: Array<number>
  /** Arc length of each of the line's stations along the strand. */
  stations: Array<number>
}

/** Longest step between samples along a strand, px. */
const STEP = 2

/**
 * A strand's d (M, L and circular A only, as the level builder writes them)
 * as points at most STEP apart. Sampling it in script stays linear, where
 * getPointAtLength walks the whole path on every call and froze the page for
 * seconds at each level change.
 */
export function flatten(d: string) {
  const pts: Array<[number, number]> = []
  const re = /([MLA])([^MLA]*)/gu
  for (const [, cmd, args] of d.matchAll(re)) {
    const n = args
      .trim()
      .split(/[\s,]+/u)
      .map(Number)
    const [x, y] = n.slice(-2)
    const from = pts.at(-1)
    if (cmd === "M" || !from) {
      pts.push([x, y])
      continue
    }
    const seg =
      cmd === "A" ? arc(from, n[0], n[3], n[4], x, y) : straight(from, x, y)
    pts.push(...seg)
  }
  return pts
}

function straight([x0, y0]: [number, number], x: number, y: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / STEP))
  return Array.from({ length: steps }, (_, i): [number, number] => [
    x0 + ((x - x0) * (i + 1)) / steps,
    y0 + ((y - y0) * (i + 1)) / steps,
  ])
}

/** SVG's endpoint arc (rx = ry, no rotation) through its centre. */
function arc(
  [x0, y0]: [number, number],
  radius: number,
  large: number,
  sweep: number,
  x: number,
  y: number
) {
  const [hx, hy] = [(x0 - x) / 2, (y0 - y) / 2]
  const h2 = hx * hx + hy * hy
  if (h2 === 0) {
    return []
  }
  const r = Math.max(radius, Math.sqrt(h2))
  const c =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (r * r - h2) / h2))
  const [cx, cy] = [c * hy + (x0 + x) / 2, -c * hx + (y0 + y) / 2]
  const a0 = Math.atan2(y0 - cy, x0 - cx)
  let da = Math.atan2(y - cy, x - cx) - a0
  if (sweep === 1 && da < 0) {
    da += 2 * Math.PI
  }
  if (sweep === 0 && da > 0) {
    da -= 2 * Math.PI
  }
  const steps = Math.max(1, Math.ceil((Math.abs(da) * r) / STEP))
  return Array.from({ length: steps }, (_, i): [number, number] =>
    i === steps - 1
      ? [x, y]
      : [
          cx + r * Math.cos(a0 + (da * (i + 1)) / steps),
          cy + r * Math.sin(a0 + (da * (i + 1)) / steps),
        ]
  )
}

/** Every COARSE-th sample is searched first, then its neighbourhood. */
const COARSE = 8

function nearest(
  pts: Array<[number, number]>,
  [x, y]: [number, number],
  from: number,
  to: number,
  step: number
) {
  let best = Math.max(0, from)
  let bd = Infinity
  for (let i = best; i < Math.min(to, pts.length); i += step) {
    const d = (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2
    if (d < bd) {
      bd = d
      best = i
    }
  }
  return best
}

/** Each line's strand at a level, sampled, with its stations' arc lengths. */
export function useTracks(data: TramMapData, lod: Lod | null) {
  return useMemo(() => {
    const tracks = new Map<string, Track>()
    if (!lod) {
      return tracks
    }
    const pos = new Map(data.stations.map((s) => [s.id, s]))
    for (const l of [...lod.strands, ...lod.night]) {
      const line = data.lines.find((q) => q.broj === l.broj)
      if (!line) {
        continue
      }
      const pts = flatten(l.d)
      const cum = pts.map(() => 0)
      for (let i = 1; i < pts.length; i++) {
        cum[i] =
          cum[i - 1] +
          Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      }
      const stations = line.stations.map((id) => {
        const s = pos.get(id)
        if (!s) {
          return 0
        }
        const at: [number, number] = [
          lod.ox + s.x * lod.k,
          lod.oy + s.y * lod.k,
        ]
        const rough = nearest(pts, at, 0, pts.length, COARSE)
        return cum[nearest(pts, at, rough - COARSE, rough + COARSE + 1, 1)]
      })
      tracks.set(l.broj, { pts, cum, stations })
    }
    return tracks
  }, [data, lod])
}

/** A tram's point and heading on its strand at station parameter u. */
export function pointAt(track: Track, u: number) {
  const i = Math.max(0, Math.min(track.stations.length - 2, Math.floor(u)))
  const t = u - i
  const s = track.stations[i] + t * (track.stations[i + 1] - track.stations[i])
  let lo = 0
  let hi = track.cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (track.cum[mid] < s) {
      lo = mid
    } else {
      hi = mid
    }
  }
  const [a, b] = [track.pts[lo], track.pts[hi]]
  const seg = track.cum[hi] - track.cum[lo] || 1
  const f = Math.max(0, Math.min(1, (s - track.cum[lo]) / seg))
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const forward = track.stations[i + 1] >= track.stations[i] ? 1 : -1
  return {
    x: a[0] + f * (b[0] - a[0]),
    y: a[1] + f * (b[1] - a[1]),
    ux: ((b[0] - a[0]) / len) * forward,
    uy: ((b[1] - a[1]) / len) * forward,
  }
}
