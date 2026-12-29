/**
 * Draw the maps for ZET changes.
 *
 *   bun scripts/change-maps/build.ts [--only 128-kliziste]
 *
 * In:  scripts/change-maps/notices/<id>.json   what changed, in stop and street names
 *      data/linije/<broj>.json                 ZET's route shapes and stops
 *      data/promjene/geom/<id>-<broj>.json     the same for a line that is gone
 *      data/osm/croatia.osm.pbf                the city
 * Out: public/promjene/<id>-<phone|desktop>@<2|3>x.<avif|webp>
 *      data/promjene/maps/<id>.json            lines, stops and placed labels
 *
 * It stops with a message when a stop, street or junction is not found, so a
 * path is never guessed. The images fade under each name, so an image and its
 * JSON always go together.
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import sharp from "sharp"

import type { ChangeMapData, StopKind } from "../../app/promjene/map-types"
import { argValue } from "../lib/args"
import { readJson } from "../lib/json"
import { baseImage } from "./base-map"
import { fitFrame, locate, roundedPath, simplify } from "./geometry"
import type { Frame, XY } from "./geometry"
import { densify, LabelBoard } from "./labels"
import { geoLines, inWords, lengthOf, resolver } from "./notice"
import type { FrameSize, Notice } from "./notice"
import { loadLayers } from "./osm-layers"
import type { Layers } from "./osm-layers"
import { joinRuns } from "./runs"

const NOTICES = join("scripts", "change-maps", "notices")
const IMAGES = join("public", "promjene")
const DATA = join("data", "promjene", "maps")
/** Image width, and the part of it every screen in that range can see: a
 *  column is 288 px on a 320 px phone and 448 px in a 512 px window. */
const SIZES: Record<FrameSize, { w: number; safe: number }> = {
  phone: { w: 480, safe: 288 },
  desktop: { w: 620, safe: 448 },
}
/** AVIF for every current browser, one WebP for older ones. */
const FILES = [
  [2, "avif"],
  [3, "avif"],
  [2, "webp"],
] as const
/** Two marks closer than this read as one. */
const APART = 13

const round = (v: number) => Math.round(v * 10) / 10
const gap = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])

type Stop = Notice["stops"][number] & { xy: XY }
type Line = ReturnType<typeof geoLines>[number] & { xy: Array<XY> }

/**
 * Slide a closed stop along its own closed line until it clears the stop where
 * buses still turn. At 8 m a pixel that moves it by some 30 m, for legibility.
 */
function spread(stops: Array<Stop>, lines: Array<Line>): Array<Stop> {
  const closed = lines
    .filter((l) => l.kind === "closed")
    .flatMap((l) => densify(l.xy, 1))
  return stops.map((s) => {
    const others = stops.filter((x) => x !== s)
    const clear = (p: XY) => others.every((o) => gap(p, o.xy) >= APART)
    if (s.kind !== "closed" || clear(s.xy)) {
      return s
    }
    const spot = closed
      .filter((p) => clear(p))
      .toSorted((a, b) => gap(a, s.xy) - gap(b, s.xy))
      .at(0)
    return spot && gap(spot, s.xy) < APART ? { ...s, xy: spot } : s
  })
}

/** Drop the parts of a long line far outside the picture. */
function clip(pts: Array<XY>, { w, h }: Frame): Array<XY> {
  const near = ([x, y]: XY) => x > -40 && y > -40 && x < w + 40 && y < h + 40
  const first = pts.findIndex((p) => near(p))
  const last = pts.findLastIndex((p) => near(p))
  return first === -1
    ? pts.slice(0, 2)
    : pts.slice(Math.max(0, first - 1), last + 2)
}

const labelKind = (s: Stop) => {
  if (s.box) {
    return `box-${s.box}` as const
  }
  const kinds: Partial<Record<StopKind, "stop-closed" | "stop-new">> = {
    closed: "stop-closed",
    new: "stop-new",
    end: "stop-new",
  }
  return kinds[s.kind] ?? "stop"
}

/** Names of stops, then of lines, then of the city where room is left. Returns
 *  the names that found none. */
function placeLabels(
  board: LabelBoard,
  n: Notice,
  size: FrameSize,
  { stops, lines, f }: { stops: Array<Stop>; lines: Array<Line>; f: Frame },
  layers: Layers
): Array<string> {
  const missed: Array<string> = []
  const named = stops.filter((s) => s.quiet !== true && s.quiet !== size)
  const rank = (s: Stop) => (s.box ? 0 : 1)
  const first = named
    .filter((s) => labelKind(s) !== "stop")
    .toSorted((a, b) => rank(a) - rank(b))
  for (const s of first) {
    const spot = s.at?.[size]
    const text = s.text ?? s.name
    const extra = { badge: s.badge, note: s.note }
    if (spot) {
      board.fixed(labelKind(s), text, s.xy, spot, extra)
    } else if (!board.stop(labelKind(s), text, s.xy, s.side, true, extra)) {
      missed.push(`${s.name} (crowded)`)
    }
  }
  for (const l of lines) {
    const route = densify(l.xy, 5).filter((p) => inside(f, p))
    if (l.say !== undefined) {
      const say = l.say.replace("{length}", inWords(lengthOf(l.pts)))
      board.tag("say", say, route, l.side)
    }
    if (l.tag !== undefined) {
      const edge = route.filter(
        ([, y]) =>
          l.leaves === undefined ||
          (l.leaves === "top" ? y > 14 && y < 40 : y < f.h - 14 && y > f.h - 40)
      )
      const kind = l.kind === "same" ? "tag-same" : "tag"
      board.tag(kind, l.tag, edge, l.side, l.note)
    }
  }
  for (const s of named.filter((x) => labelKind(x) === "stop")) {
    if (!board.stop("stop", s.text ?? s.name, s.xy, s.side, false)) {
      missed.push(s.name)
    }
  }
  const along = (kind: "water" | "street", way: "river" | "road") => {
    for (const name of n[kind === "water" ? "water" : "streets"]) {
      if (!board.along(kind, name, joinRuns(layers, name, way, f))) {
        missed.push(name)
      }
    }
  }
  along("water", "river")
  for (const name of n.places) {
    const at = layers.places
      .filter((x) => x.name === name)
      .map((x) => f.xy(x.at))
      .find((p) => inside(f, p, 30))
    if (!at || !board.place("place", name, at)) {
      missed.push(name)
    }
  }
  along("street", "road")
  return missed
}

const inside = ({ w, h }: Frame, [x, y]: XY, margin = 0) =>
  x > -margin && y > -margin && x < w + margin && y < h + margin

function drawFrame(n: Notice, layers: Layers, size: FrameSize) {
  const at = resolver(n, layers)
  const { w, safe } = SIZES[size]
  const { h, pad, min = 2 } = n[size] ?? n.phone
  const f = fitFrame(
    n.fit.map((p) => at(p)),
    { w, h, safe, pad, minMpp: min }
  )
  const geo = geoLines(n, layers, at)
  const lines = geo.map((l) => ({
    ...l,
    xy: simplify(
      l.pts.map((p) => f.xy(p)),
      0.5
    ),
  }))
  const marks = n.stops
    .map((s) => {
      const p = at(s.name)
      const [near] = geo
        .map((l) => locate(l.pts, p))
        .toSorted((a, b) => a.d - b.d)
      return { ...s, xy: f.xy(near.d < 60 ? near.pt : p) }
    })
    .filter((s) => inside(f, s.xy))
  const stops = spread(marks, lines)
  const board = new LabelBoard(
    lines.flatMap((l) => densify(l.xy, 5).filter((p) => inside(f, p))),
    stops.map((s) => s.xy),
    { x: (w - safe) / 2 + 2, y: 6, w: safe - 4, h: h - 12 }
  )
  const missed = placeLabels(board, n, size, { stops, lines, f }, layers)
  console.log(
    `${n.id} ${size}: ${f.mpp.toFixed(1)} m/px${missed.length > 0 ? `, no room for ${missed.join(", ")}` : ""}`
  )
  return {
    frame: f,
    map: {
      w,
      h,
      lines: lines.map((l) => ({
        kind: l.kind,
        d: roundedPath(clip(l.xy, f), 6),
      })),
      stops: stops.map(({ kind, xy }) => ({
        kind,
        x: round(xy[0]),
        y: round(xy[1]),
      })),
      labels: board.labels,
    },
  }
}

async function drawCity(png: Buffer, path: string, type: "avif" | "webp") {
  const image = sharp(png)
  await (
    type === "avif"
      ? image.avif({ quality: 50, effort: 4, chromaSubsampling: "4:4:4" })
      : image.webp({ quality: 80, effort: 6 })
  ).toFile(path)
  console.log(`  ${path} ${(statSync(path).size / 1024).toFixed(0)} KB`)
}

async function build(n: Notice, layers: Layers) {
  const frames = {
    phone: drawFrame(n, layers, "phone"),
    desktop: drawFrame(n, layers, "desktop"),
  }
  const images = Object.entries(frames).flatMap(([size, { frame, map }]) =>
    FILES.map(async ([scale, type]) => {
      const relief = n.relief ?? false
      const png = await baseImage(layers, frame, scale, map.labels, relief)
      await drawCity(
        png,
        join(IMAGES, `${n.id}-${size}@${scale}x.${type}`),
        type
      )
    })
  )
  await Promise.all(images)
  const data: ChangeMapData = {
    id: n.id,
    alt: n.alt,
    phone: frames.phone.map,
    desktop: frames.desktop.map,
    legend: n.legend,
    relief: n.relief,
    note: n.note,
  }
  writeFileSync(join(DATA, `${n.id}.json`), JSON.stringify(data))
}

mkdirSync(IMAGES, { recursive: true })
const only = argValue("--only")
const layers = await loadLayers()
const notices = readdirSync(NOTICES)
  .map((file) => readJson<Notice>(join(NOTICES, file)))
  .filter(({ id }) => only === undefined || id === only)
for (const notice of notices) {
  // oxlint-disable-next-line no-await-in-loop -- one map's six images at a time is as much as sharp should hold
  await build(notice, layers)
}
