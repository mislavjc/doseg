import type { TramMapData } from "@/lib/tram-map-data"
import type { Lod } from "./lod"
import type { View } from "./use-pan-zoom"

/**
 * Map units to the container's pixels: the SVG fits the view box (meet)
 * and the pan/zoom view transforms it from the top-left corner.
 */
export function screenOf(
  data: TramMapData,
  view: View,
  width: number,
  height: number
) {
  const [vx, vy, vw, vh] = data.viewBox
  const k0 = Math.min(width / vw, height / vh)
  const k = k0 * view.s
  const ox = view.x + view.s * ((width - vw * k0) / 2) - k * vx
  const oy = view.y + view.s * ((height - vh * k0) / 2) - k * vy
  return { k, ox, oy }
}

export type Screen = ReturnType<typeof screenOf>

/** A level's pixel position on screen. */
export const lodToScreen = (lod: Lod, s: Screen, px: number, py: number) => [
  s.ox + ((px - lod.ox) / lod.k) * s.k,
  s.oy + ((py - lod.oy) / lod.k) * s.k,
]

export type Rect = [number, number, number, number]

export const hits = (a: Rect, b: Rect) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
