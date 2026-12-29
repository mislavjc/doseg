import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import type { Stat } from "@/app/promjene/lib"
import type { ChangeMapData, MapFrame } from "@/app/promjene/map-types"

import { parseJson } from "./json"
import { CHANGES } from "./suspensions"

const root = join(import.meta.dirname, "..")
const text = (...path: Array<string>) =>
  readFileSync(join(root, ...path), "utf8")
const MAPS = ["data", "promjene", "maps"]

const maps = readdirSync(join(root, ...MAPS)).map((file) => ({
  file,
  map: parseJson<ChangeMapData>(text(...MAPS, file)),
}))
const index = parseJson<Record<string, Record<string, Stat>>>(
  text("data/promjene/geom/index.json")
)
const archived = Object.entries(index).flatMap(([id, lines]) =>
  Object.keys(lines).map((line) => `${id}-${line}`)
)

/** Labels that a column of this width would cut. */
function cut({ w, h, labels }: MapFrame, column: number): Array<string> {
  const [left, right] = [(w - column) / 2, (w + column) / 2]
  return labels.flatMap((l) => {
    const boxed = /^(?:box|tag)/u.test(l.kind)
    const [x, y] = boxed ? [l.x + l.w / 2, l.y + l.h / 2] : [l.x, l.y]
    const turn = ((l.angle ?? 0) * Math.PI) / 180
    const [sin, cos] = [Math.abs(Math.sin(turn)), Math.abs(Math.cos(turn))]
    const halfW = (l.w * cos + l.h * sin) / 2
    const halfH = (l.w * sin + l.h * cos) / 2
    return x - halfW < left ||
      x + halfW > right ||
      y - halfH < 0 ||
      y + halfH > h
      ? [l.text]
      : []
  })
}

describe("maps of changes", () => {
  it("exist for every archived change with a route, and for nothing unknown", () => {
    const ids = maps.map(({ map }) => map.id)
    const known = new Set([...archived, ...CHANGES.map(({ id }) => id)])
    expect(archived.filter((id) => !ids.includes(id))).toEqual([])
    expect(ids.filter((id) => !known.has(id))).toEqual([])
  })

  it("share one look and have their images", () => {
    expect(new Set(maps.map(({ map }) => map.look)).size).toBe(1)
    const images = maps.flatMap(({ map: { id, look } }) =>
      ["phone", "desktop"].flatMap((size) =>
        ["2x.avif", "3x.avif", "2x.webp"].map(
          (end) => `${id}-${look}-${size}@${end}`
        )
      )
    )
    expect(readdirSync(join(root, "public/promjene")).toSorted()).toEqual(
      images.toSorted()
    )
  })

  it.each(maps)("$file cuts no name on the narrowest screens", ({ map }) => {
    // A 320 px phone and a 512 px window, less the page's margins.
    expect(cut(map.phone, 288)).toEqual([])
    expect(cut(map.desktop, 448)).toEqual([])
  })
})
