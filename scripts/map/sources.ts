import { existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"

export const CACHE = join(import.meta.dir, "../../.cache/map")

const NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"

/** NASA Blue Marble Next Generation (public domain) through the GIBS WMS, as 90° tiles. */
const gibs = (s: number, w: number) =>
  "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0" +
  "&LAYERS=BlueMarble_NextGeneration&CRS=EPSG:4326&FORMAT=image/jpeg&WIDTH=4096&HEIGHT=4096" +
  `&BBOX=${s},${w},${s + 90},${w + 90}`

async function download(url: string, path: string) {
  if (existsSync(path)) return
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  await Bun.write(path, res)
  console.log("fetched", path)
}

export async function naturalEarth(): Promise<GeoJSON.FeatureCollection> {
  mkdirSync(CACHE, { recursive: true })
  const path = join(CACHE, "ne_50m_admin_0_countries.geojson")
  await download(NE, path)
  return (await Bun.file(path).json()) as GeoJSON.FeatureCollection
}

export type Equirect = { data: Buffer; width: number; height: number }

/** The Blue Marble as one equirectangular RGB raster, 16384 × 8192. */
export async function blueMarble(): Promise<Equirect> {
  mkdirSync(CACHE, { recursive: true })
  const tiles: sharp.OverlayOptions[] = []
  for (const [row, south] of [0, -90].entries()) {
    for (let col = 0; col < 4; col += 1) {
      const path = join(CACHE, `bm_${row}_${col}.jpg`)
      await download(gibs(south, -180 + col * 90), path)
      tiles.push({ input: path, left: col * 4096, top: row * 4096 })
    }
  }
  const width = 16384
  const height = 8192
  const data = await sharp({ create: { width, height, channels: 3, background: "#000" }, limitInputPixels: false })
    .composite(tiles)
    .removeAlpha()
    .raw()
    .toBuffer()
  return { data, width, height }
}
