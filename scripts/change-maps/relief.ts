/**
 * Hillshade and contour lines from Copernicus GLO-30, a free 30 m elevation
 * model. The tile is public, needs no key, and is kept under .cache/.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import sharp from "sharp"

import type { Frame } from "./geometry"

const TILE = "Copernicus_DSM_COG_10_N45_00_E015_00_DEM"
const URL = `https://copernicus-dem-30m.s3.amazonaws.com/${TILE}/${TILE}.tif`
const CACHE = join(process.cwd(), ".cache", "change-maps")
/** The tile covers 15-16 E, 45-46 N at 3600 cells a degree. */
const CELLS = 3600

interface Grid {
  left: number
  top: number
  w: number
  h: number
  z: Float32Array
}

async function tile(): Promise<string> {
  const path = join(CACHE, `${TILE}.tif`)
  if (!existsSync(path)) {
    mkdirSync(CACHE, { recursive: true })
    const res = await fetch(URL)
    if (!res.ok) {
      throw new Error(`elevation tile: HTTP ${res.status}`)
    }
    writeFileSync(path, Buffer.from(await res.arrayBuffer()))
  }
  return path
}

/** The surface includes roofs and tree tops, so smooth it to read as ground. */
function smooth(g: Grid, sigma: number): Grid {
  const r = Math.ceil(sigma * 2.5)
  const kernel = Array.from({ length: r * 2 + 1 }, (_, i) =>
    Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))
  )
  const total = kernel.reduce((a, b) => a + b, 0)
  const pass = (src: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(src.length)
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        let sum = 0
        for (let k = -r; k <= r; k++) {
          const cx = Math.min(g.w - 1, Math.max(0, x + k * dx))
          const cy = Math.min(g.h - 1, Math.max(0, y + k * dy))
          sum += src[cy * g.w + cx] * kernel[k + r]
        }
        out[y * g.w + x] = sum / total
      }
    }
    return out
  }
  return { ...g, z: pass(pass(g.z, 1, 0), 0, 1) }
}

async function elevation(f: Frame): Promise<Grid> {
  const [w0, n0] = f.lonLat([0, 0])
  const [e0, s0] = f.lonLat([f.w, f.h])
  const M = 24
  const left = Math.floor((w0 - 15) * CELLS) - M
  const top = Math.floor((46 - n0) * CELLS) - M
  const w = Math.ceil((e0 - 15) * CELLS) + M - left
  const h = Math.ceil((46 - s0) * CELLS) + M - top
  if (left < 0 || top < 0 || left + w > CELLS || top + h > CELLS) {
    throw new Error("relief: the frame leaves the 15-16 E elevation tile")
  }
  const { data, info } = await sharp(await tile())
    .extract({ left, top, width: w, height: h })
    .raw({ depth: "float" })
    .toBuffer({ resolveWithObject: true })
  const all = new Float32Array(data.buffer, data.byteOffset, data.length / 4)
  const z = new Float32Array(w * h).map((_, i) => all[i * info.channels])
  return { left, top, w, h, z }
}

const cubic = (a: number, b: number, c: number, d: number, t: number) =>
  b +
  0.5 *
    t *
    (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))

/** Catmull-Rom between cells, so a 30 m grid leaves no facets. */
function sampler(g: Grid) {
  return (x: number, y: number) => {
    const [ix, iy] = [Math.floor(x), Math.floor(y)]
    const row = (j: number) => {
      const o = (iy + j) * g.w + ix
      return cubic(g.z[o - 1], g.z[o], g.z[o + 1], g.z[o + 2], x - ix)
    }
    return cubic(row(-1), row(0), row(1), row(2), y - iy)
  }
}

export interface ReliefStyle {
  /** Times the real height. */
  lift: number
  /** Smoothing in grid cells. */
  soft: number
  shade: [number, number, number]
  strength: number
  contour?: { every: number; color: [number, number, number]; alpha: number }
}

/** How much light a slope gets from one direction. */
const light = (dx: number, dy: number, az: number, alt: number) => {
  const n = Math.hypot(dx, dy, 1)
  const c = Math.cos(alt)
  return (-dx * Math.sin(az) * c + dy * Math.cos(az) * c + Math.sin(alt)) / n
}

/** A transparent PNG to lay over the land tints and under the streets. */
export async function reliefPng(
  f: Frame,
  scale: number,
  s: ReliefStyle
): Promise<Buffer> {
  const g = smooth(await elevation(f), s.soft)
  const at = sampler(g)
  const [w, h] = [f.w * scale, f.h * scale]
  const height = new Float32Array((w + 2) * (h + 2))
  for (let y = 0; y < h + 2; y++) {
    for (let x = 0; x < w + 2; x++) {
      const [lon, lat] = f.lonLat([(x - 0.5) / scale, (y - 0.5) / scale])
      height[y * (w + 2) + x] = at(
        (lon - 15) * CELLS - 0.5 - g.left,
        (46 - lat) * CELLS - 0.5 - g.top
      )
    }
  }
  const px = f.mpp / scale
  const out = Buffer.alloc(w * h * 4)
  const flat = Math.sin(0.785)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y + 1) * (w + 2) + x + 1
      const gx = (height[o + 1] - height[o - 1]) / 2 / px
      const gy = (height[o + w + 2] - height[o - w - 2]) / 2 / px
      const [dx, dy] = [gx * s.lift, gy * s.lift]
      const lit =
        light(dx, dy, -0.785, 0.785) * 0.7 +
        light(dx, dy, -1.57, 0.785) * 0.15 +
        light(dx, dy, 0, 0.785) * 0.15
      const d = lit - flat
      let [r, gr, b] = d < 0 ? s.shade : [255, 255, 255]
      let a = Math.min(0.8, Math.abs(d) * s.strength * (d < 0 ? 1 : 0.7))
      if (s.contour) {
        const step = s.contour.every
        const v = height[o] / step
        const off = Math.abs(v - Math.round(v)) * step
        const dist = off / Math.max(Math.hypot(gx, gy) * px, 1e-4) / scale
        const major = Math.round(v) % 5 === 0
        const line =
          Math.max(0, Math.min(1, (major ? 0.55 : 0.35) - dist + 0.3) / 0.6) *
          s.contour.alpha *
          (major ? 1.5 : 1)
        if (line > 0) {
          const t = line + a * (1 - line)
          const mix = (c: number, k: number) =>
            (c * line + k * a * (1 - line)) / t
          r = mix(s.contour.color[0], r)
          gr = mix(s.contour.color[1], gr)
          b = mix(s.contour.color[2], b)
          a = t
        }
      }
      out.set([r, gr, b, a * 255], (y * w + x) * 4)
    }
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer()
}
