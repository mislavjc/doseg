import type { GeoProjection } from "d3-geo"
import sharp from "sharp"
import type { Equirect } from "./sources"

/** Sea, as sampled from Marijana's Europe map: a mid blue with darker and lighter shoals. */
const SEA = { mid: [82, 108, 156], dark: [66, 89, 138], light: [94, 130, 170] } as const
/** Unexplored land: the satellite relief, desaturated under a cool grey veil. */
const LAND = { base: [119, 136, 164], relief: 0.1, pivot: 55 } as const

function hash(x: number, y: number): number {
  let h = Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263)
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177)
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * sx
  const b = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * sx
  return a + (b - a) * sy
}

function fbm(x: number, y: number): number {
  return valueNoise(x, y) * 0.55 + valueNoise(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + valueNoise(x * 4.3, y * 4.3) * 0.15
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Shoals live in lon/lat so every view shows the same sea; the streak is per pixel, like woven paper. */
function seaAt(lon: number, lat: number, px: number, py: number, out: number[]) {
  const y = (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI
  const n = fbm(lon / 2.2, y / 2.2)
  const dark = smooth(0.33, 0.30, n)
  const light = smooth(0.69, 0.72, n)
  const streak = (valueNoise(px / 7, py / 1.6) - 0.5) * 9
  for (let c = 0; c < 3; c += 1) {
    const mid = SEA.mid[c] ?? 0
    const v = mid + ((SEA.dark[c] ?? 0) - mid) * dark + ((SEA.light[c] ?? 0) - mid) * light
    out[c] = v + streak
  }
}

function sample(src: Equirect, lon: number, lat: number, out: number[]) {
  const x = ((lon + 180) / 360) * src.width - 0.5
  const y = ((90 - lat) / 180) * src.height - 0.5
  const x0 = Math.max(0, Math.min(src.width - 2, Math.floor(x)))
  const y0 = Math.max(0, Math.min(src.height - 2, Math.floor(y)))
  const fx = Math.min(1, Math.max(0, x - x0))
  const fy = Math.min(1, Math.max(0, y - y0))
  for (let c = 0; c < 3; c += 1) {
    const at = (xx: number, yy: number) => src.data[(yy * src.width + xx) * 3 + c] ?? 0
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx
    out[c] = top + (bottom - top) * fy
  }
}

/** Orthographic invert answers outside the disk too; a round trip tells the real hemisphere apart. */
function inside(projection: GeoProjection, ll: [number, number], px: number, py: number, density: number) {
  const back = projection(ll)
  return back !== null && Math.abs(back[0] * density - px - 0.5) < 1 && Math.abs(back[1] * density - py - 0.5) < 1
}

export type Textures = { base: Buffer; sat: Buffer; alpha: Buffer }

/** Renders the base (sea + veiled land) and satellite layers for one view, pixel by pixel. */
export function renderTextures(
  src: Equirect,
  projection: GeoProjection,
  size: { width: number; height: number; density: number },
  landMask: Buffer,
): Textures {
  const { width, height, density } = size
  const base = Buffer.alloc(width * height * 3)
  const sat = Buffer.alloc(width * height * 3)
  const alpha = Buffer.alloc(width * height)
  const rgb = [0, 0, 0]
  const sea = [0, 0, 0]
  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      const i = py * width + px
      const ll = projection.invert?.([(px + 0.5) / density, (py + 0.5) / density])
      if (!ll || Number.isNaN(ll[0]) || !inside(projection, ll, px, py, density)) continue
      alpha[i] = 255
      sample(src, ll[0], ll[1], rgb)
      seaAt(ll[0], ll[1], px, py, sea)
      const land = (landMask[i] ?? 0) / 255
      const grain = (valueNoise(px / 5, py / 2) - 0.5) * 6
      const lum = 0.3 * (rgb[0] ?? 0) + 0.59 * (rgb[1] ?? 0) + 0.11 * (rgb[2] ?? 0)
      for (let c = 0; c < 3; c += 1) {
        const veiled = (LAND.base[c] ?? 0) + (lum - LAND.pivot) * LAND.relief + grain
        base[i * 3 + c] = Math.round((sea[c] ?? 0) * (1 - land) + veiled * land)
        sat[i * 3 + c] = Math.round(rgb[c] ?? 0)
      }
    }
  }
  return { base, sat, alpha }
}

export async function rasterizeMask(svgPaths: string, width: number, height: number, density: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width / density} ${height / density}"><path d="${svgPaths}" fill="#fff"/></svg>`
  return sharp(Buffer.from(svg), { limitInputPixels: false }).flatten({ background: "#000" }).greyscale().raw().toBuffer()
}
