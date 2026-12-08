"use client"

import { useEffect, useState } from "react"

import { responseJson } from "@/lib/json"

/**
 * The drawn map at fixed zooms (scripts/build-tram-map-variants.ts, LODS=):
 * K's ground, strands, keylines, marks and placed names, each in screen
 * pixels at its own zoom k, with px = ox + k * map unit. The page draws the
 * level nearest below its zoom and scales it the rest of the way, so strand
 * widths and name spacing stay within one zoom step of the design.
 */
const LOD_KS = [0.08, 0.1, 0.14, 0.19, 0.25, 0.33, 0.43, 0.56, 0.73, 0.95]

export interface LodLabel {
  lines: Array<string>
  x: number
  y: number
  size: number
  font: "heros" | "mono"
  id?: string
  weight?: number
  fill?: string
  lh?: number
  /** A name set away from its mark: the mark end, px, and the name end as an offset from the baseline start. */
  leader?: [number, number, number, number]
  box: [number, number, number, number]
}

export interface Lod {
  k: number
  ox: number
  oy: number
  /** The drawn frame: the network plus a margin, px. */
  width: number
  height: number
  strand: number
  ground: string
  strands: Array<{ broj: string; d: string }>
  night: Array<{ broj: string; d: string }>
  seams: string
  marks: string
  labels: Array<LodLabel>
}

const lodIndex = (k: number) => {
  let i = 0
  while (i + 1 < LOD_KS.length && LOD_KS[i + 1] <= k * 1.02) {
    i += 1
  }
  return i
}

const cache = new Map<number, Promise<Lod>>()

function load(i: number) {
  let p = cache.get(i)
  if (!p) {
    p = fetch(`/karta-tramvaja/lod-${i}.json`).then((r) => responseJson<Lod>(r))
    cache.set(i, p)
  }
  return p
}

/**
 * The level for zoom k; keeps the last level on screen while the next loads,
 * and fetches the levels either side so a zoom finds them ready.
 */
export function useLod(k: number) {
  const want = lodIndex(k)
  const [lod, setLod] = useState<Lod | null>(null)
  useEffect(() => {
    let live = true
    void load(want).then((l) => {
      if (live) {
        setLod(l)
      }
    })
    for (const i of [want - 1, want + 1]) {
      if (i >= 0 && i < LOD_KS.length) {
        void load(i)
      }
    }
    return () => {
      live = false
    }
  }, [want])
  return lod
}
