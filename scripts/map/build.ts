/**
 * Builds the map assets for apps/mobile from Natural Earth 50m and NASA's Blue Marble:
 * per view, the country paths (pt) and two textures at 3x (base: sea + veiled land; sat: satellite).
 * bun scripts/map/build.ts [view...]
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"
import { buildWorld, viewPaths } from "./geometry"
import { rasterizeMask, renderTextures } from "./raster"
import { blueMarble, naturalEarth } from "./sources"
import { cameras, DENSITY, project, views, type ViewName } from "./views"

const OUT = join(import.meta.dir, "../../apps/mobile/assets/map")
mkdirSync(OUT, { recursive: true })

const wanted = (process.argv.slice(2) as ViewName[]).filter((v) => v in views)
const names = wanted.length > 0 ? wanted : (Object.keys(views) as ViewName[])

const world = buildWorld(await naturalEarth())
const src = await blueMarble()

for (const name of names) {
  const view = views[name]
  const { projection, width, height } = project(view)
  const paths = viewPaths(world, projection, { width, height })
  const px = { width: Math.round(width * DENSITY), height: Math.round(height * DENSITY), density: DENSITY }
  const land = Object.values(paths.countries).map((c) => c.d).join("") + paths.other
  const mask = await rasterizeMask(land, px.width, px.height, DENSITY)
  const { base, sat, alpha } = renderTextures(src, projection, px, mask)
  const raw = { raw: { width: px.width, height: px.height, channels: 3 as const } }
  await sharp(base, raw).joinChannel(alpha, { raw: { width: px.width, height: px.height, channels: 1 } })
    .webp({ quality: 82 })
    .toFile(join(OUT, `${name}-base.webp`))
  await sharp(sat, raw).jpeg({ quality: 80, mozjpeg: true }).toFile(join(OUT, `${name}-sat.jpg`))
  const camera = projection(cameras[name] ?? view.centre)?.map(Math.round) ?? [width / 2, height / 2]
  await Bun.write(join(OUT, `${name}.json`), JSON.stringify({ width, height, camera, ...paths }))
  console.log(name, `${width}×${height} pt`, Object.keys(paths.countries).length, "countries")
}
