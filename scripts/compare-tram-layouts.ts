/**
 * Side-by-side comparison of tram map layouts (DOSE-16 pass 8): the
 * committed annealer layout, a grid-router layout (build-tram-map.ts
 * --router) and LOOM's octi-fisheye-ilp render, at one scale (median stop
 * gap 48 px), with the numbers that decide between them.
 *
 *   bun scripts/compare-tram-layouts.ts --router PATH --octi DIR --out DIR
 *
 * --octi is the folder holding octi-fisheye-ilp.svg and
 * octi-fisheye-grid.csv (renders/research/loom in the Captain drive).
 * Writes <out>/comparison.png and <out>/metrics.json, and prints a table.
 *
 * bends: direction changes along the network, at deg-2 stations included,
 * at junctions and termini not. length: total bundle centreline length at
 * the shared scale. displacement: skeleton nodes against anchors.ts after
 * the best uniform scale and shift, in anchor cells. label conflicts:
 * labels overlapping a bundle, a marker or another label. crossings: two
 * bundles crossing away from any shared node (real: the tracks cross too).
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import sharp from "sharp"

import { readJson } from "./lib/json"
import { ANCHORS } from "./lib/tram-map/anchors"
import type { Pt } from "./lib/tram-map/geometry"
import { dist, pointSegDist, segmentsTouch } from "./lib/tram-map/geometry"
import { loadNetwork } from "./lib/tram-map/graph"
import type { Context, Drawn } from "./lib/tram-map/layout"
import {
  SPACING,
  bundleWidth,
  draw,
  makeContext,
  stateFromLayout,
} from "./lib/tram-map/layout"
import { loadSava, southBank } from "./lib/tram-map/river"
import { layoutSvg } from "./lib/tram-map/svg"
import type { TramMapLayout } from "@/lib/tram-map-layout"

const argv = process.argv.slice(2)
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback
}

interface Metrics {
  bends: number
  length: number
  displacementMean: number
  displacementMax: number
  labelConflicts: string
  crossings: string
}

const r1 = (n: number) => Math.round(n * 10) / 10
const median = (v: Array<number>) =>
  v.toSorted((a, b) => a - b)[Math.floor(v.length / 2)]

/** Mean and max residual of pts against ref after uniform scale and shift. */
function displacement(pts: Array<Pt>, ref: Array<Pt>) {
  const n = pts.length
  const mean = (v: Array<Pt>) => ({
    x: v.reduce((s, p) => s + p.x, 0) / n,
    y: v.reduce((s, p) => s + p.y, 0) / n,
  })
  const [mp, mr] = [mean(pts), mean(ref)]
  let [num, den] = [0, 0]
  pts.forEach((p, i) => {
    num += (p.x - mp.x) * (ref[i].x - mr.x) + (p.y - mp.y) * (ref[i].y - mr.y)
    den += (p.x - mp.x) ** 2 + (p.y - mp.y) ** 2
  })
  const k = num / (den || 1)
  const res = pts.map((p, i) =>
    Math.hypot(
      mr.x + k * (p.x - mp.x) - ref[i].x,
      mr.y + k * (p.y - mp.y) - ref[i].y
    )
  )
  return {
    mean: r1(res.reduce((a, b) => a + b, 0) / n),
    max: r1(Math.max(...res)),
  }
}

const turned = (a: Pt, b: Pt, c: Pt) => {
  const [u, w] = [
    Math.atan2(b.y - a.y, b.x - a.x),
    Math.atan2(c.y - b.y, c.x - b.x),
  ]
  return Math.abs(Math.atan2(Math.sin(w - u), Math.cos(w - u))) > 0.1
}

/** Bends of our layouts: chain corners plus turns at degree-2 skeleton nodes. */
function ourBends(ctx: Context, d: Drawn) {
  let bends = d.routes.reduce((s, r) => s + r.length - 2, 0)
  for (const v of ctx.net.nodes) {
    const ends = ctx.net.chains.flatMap((c, ci) =>
      c.a === v
        ? [d.routes[ci][1]]
        : c.b === v
          ? [d.routes[ci].at(-2) ?? d.pos[v]]
          : []
    )
    if (ends.length === 2 && turned(ends[0], d.pos[v], ends[1])) {
      bends++
    }
  }
  return bends
}

function ourCrossings(ctx: Context, d: Drawn) {
  let [all, real] = [0, 0]
  const { chains } = ctx.net
  for (let i = 0; i < chains.length; i++) {
    for (let j = i + 1; j < chains.length; j++) {
      const [p, q] = [chains[i], chains[j]]
      if ([p.a, p.b].some((v) => v === q.a || v === q.b)) {
        continue
      }
      const hit = d.routes[i].some(
        (a, k) =>
          k > 0 &&
          d.routes[j].some(
            (b, m) =>
              m > 0 &&
              segmentsTouch(d.routes[i][k - 1], a, d.routes[j][m - 1], b)
          )
      )
      if (hit) {
        all++
        real += ctx.realCrossings.has(`${i}|${j}`) ? 1 : 0
      }
    }
  }
  return `${all} (${real} real)`
}

/** Labels that overlap a bundle, another station's marker or another label. */
function labelConflicts(ctx: Context, d: Drawn, layout: TramMapLayout) {
  const boxes = layout.stations.map((s) => ({
    x0: s.label.x + 1,
    y0: s.label.y - 11,
    x1: s.label.x + s.label.w - 1,
    y1: s.label.y + 3,
  }))
  const index = new Map(ctx.net.stations.map((s, i) => [s.id, i]))
  const inBox = (p: Pt, b: (typeof boxes)[number], pad: number) =>
    p.x > b.x0 - pad && p.x < b.x1 + pad && p.y > b.y0 - pad && p.y < b.y1 + pad
  const hitsRoute = (b: (typeof boxes)[number]) =>
    d.routes.some((r, ci) => {
      const half = bundleWidth(ctx.net.chains[ci].lines.length) / 2
      const c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }
      const reach = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + half
      return r.some((p, k) => {
        if (k === 0 || pointSegDist(c, r[k - 1], p) > reach) {
          return false
        }
        const steps = Math.ceil(dist(r[k - 1], p) / 2)
        return Array.from({ length: steps + 1 }, (_, t) => ({
          x: r[k - 1].x + ((p.x - r[k - 1].x) * t) / steps,
          y: r[k - 1].y + ((p.y - r[k - 1].y) * t) / steps,
        })).some((q) => inBox(q, b, half))
      })
    })
  let bad = 0
  boxes.forEach((b, i) => {
    const own = index.get(layout.stations[i].id) ?? -1
    const clash =
      hitsRoute(b) ||
      d.pos.some((p, v) => v !== own && inBox(p, b, 4)) ||
      boxes.some(
        (o, j) =>
          j !== i && o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1
      )
    bad += clash ? 1 : 0
  })
  return `${bad} of ${boxes.length}`
}

function ourMetrics(ctx: Context, layout: TramMapLayout) {
  const s = stateFromLayout(ctx, layout)
  const d = draw(ctx, s)
  const gaps = d.placed.flatMap((p) => p.gaps)
  const k = SPACING / median(gaps)
  const pts = ctx.net.nodes.map((_, i) => ({ x: s.x[i], y: s.y[i] }))
  const disp = displacement(pts, ctx.anchor)
  const m: Metrics = {
    bends: ourBends(ctx, d),
    length: Math.round(gaps.reduce((a, b) => a + b, 0) * k),
    displacementMean: disp.mean,
    displacementMax: disp.max,
    labelConflicts: labelConflicts(ctx, d, layout),
    crossings: ourCrossings(ctx, d),
  }
  return { m, k }
}

interface Edge {
  pts: Array<Pt>
  ends: [number, number]
}

const parsePts = (s: string): Array<Pt> =>
  s
    .trim()
    .split(/\s+/u)
    .map((t) => {
      const [x, y] = t.split(",").map(Number)
      return { x, y }
    })

const lengthOf = (pts: Array<Pt>) =>
  pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0)

/** Station centres, bundle edges and label count from a LOOM transitmap SVG. */
function parseOcti(svg: string) {
  const polys = [
    ...svg.matchAll(
      /<polyline class="transit-edge line-[^"]+" points="([^"]+)"/gu
    ),
  ].map((m) => parsePts(m[1]))
  const stations = [
    ...svg.matchAll(/<polygon class="station-poly"[^>]*points="([^"]+)"/gu),
  ].map((m) => {
    const p = parsePts(m[1])
    return {
      x: p.reduce((s, q) => s + q.x, 0) / p.length,
      y: p.reduce((s, q) => s + q.y, 0) / p.length,
    }
  })
  const bundles: Array<Array<Array<Pt>>> = []
  for (const p of polys) {
    const near = (q: Array<Pt>) =>
      q.length === p.length && q.every((v, i) => dist(v, p[i]) < 35)
    const hit = bundles.find((b) => near(b[0]) || near(b[0].toReversed()))
    if (hit === undefined) {
      bundles.push([p])
    } else {
      hit.push(near(hit[0]) ? p : p.toReversed())
    }
  }
  const reps = bundles.map((b) =>
    b[0].map((_, i) => ({
      x: b.reduce((s, q) => s + q[i].x, 0) / b.length,
      y: b.reduce((s, q) => s + q[i].y, 0) / b.length,
    }))
  )
  const labels = (svg.match(/class="station-label"/gu) ?? []).length
  const width = Number(/viewBox="0 0 ([0-9.]+)/u.exec(svg)?.[1] ?? 0)
  return { stations, reps, labels, width }
}

/** Snap every bundle end to a node: the nearest station, or a shared junction. */
function octiGraph(stations: Array<Pt>, reps: Array<Array<Pt>>) {
  const nodes = [...stations]
  const nodeOf = (p: Pt) => {
    let best = nodes.findIndex((n) => dist(n, p) < 45)
    if (best < 0) {
      nodes.push(p)
      best = nodes.length - 1
    }
    return best
  }
  const edges: Array<Edge> = reps.map((r) => {
    const ends: [number, number] = [nodeOf(r[0]), nodeOf(r.at(-1) ?? r[0])]
    return { pts: [nodes[ends[0]], ...r, nodes[ends[1]]], ends }
  })
  return { nodes, edges }
}

function octiMetrics(dir: string) {
  const svg = readFileSync(join(dir, "octi-fisheye-ilp.svg"), "utf8")
  const { stations, reps, labels, width } = parseOcti(svg)
  const { nodes, edges } = octiGraph(stations, reps)
  const k = SPACING / median(edges.map((e) => lengthOf(e.pts)))
  let bends = edges.reduce(
    (s, e) =>
      s +
      e.pts.slice(2, -2).filter((p, i) => turned(e.pts[i + 1], p, e.pts[i + 3]))
        .length,
    0
  )
  nodes.forEach((n, v) => {
    const at = edges.flatMap((e) =>
      e.ends[0] === v
        ? [e.pts[2] ?? n]
        : e.ends[1] === v
          ? [e.pts.at(-3) ?? n]
          : []
    )
    if (at.length === 2 && turned(at[0], n, at[1])) {
      bends++
    }
  })
  let crossings = 0
  edges.forEach((e, i) => {
    for (const f of edges.slice(i + 1)) {
      if (e.ends.some((v) => f.ends.includes(v))) {
        continue
      }
      const hit = e.pts.some(
        (a, m) =>
          m > 0 &&
          f.pts.some(
            (b, q) => q > 0 && segmentsTouch(e.pts[m - 1], a, f.pts[q - 1], b)
          )
      )
      crossings += hit ? 1 : 0
    }
  })
  return {
    m: {
      bends,
      length: Math.round(edges.reduce((s, e) => s + lengthOf(e.pts), 0) * k),
      crossings: String(crossings),
      labelConflicts: `not measured (${labels} of ${stations.length} labelled, LOOM rejects any overlap)`,
    },
    k,
    width,
    edges: edges.length,
  }
}

/** octi's junction grid (octi-fisheye-grid.csv) against anchors.ts. */
const OCTI_NAMES = new Map([
  ["St. dom S. Radić", "Studentski dom Stjepan Radić"],
  ["Trg žrt. fašizma", "Trg žrtava fašizma"],
  ["Trg dr. F. Tuđmana", "Trg dr. Franje Tuđmana"],
])

function octiDisplacement(dir: string) {
  const rows = readFileSync(join(dir, "octi-fisheye-grid.csv"), "utf8")
    .split("\n")
    .slice(1)
    .filter((l) => l.includes(","))
  const pairs: Array<[Pt, Pt]> = [
    [
      { x: 0, y: 0 },
      { x: 11, y: 0 },
    ],
  ]
  const anchors = new Map<string, readonly [number, number]>(
    Object.entries(ANCHORS)
  )
  for (const row of rows) {
    const [name, gx, gy] = row.split(",")
    const a = anchors.get(OCTI_NAMES.get(name) ?? name)
    if (a !== undefined) {
      pairs.push([
        { x: Number(gx), y: Number(gy) },
        { x: a[0], y: a[1] },
      ])
    }
  }
  return {
    ...displacement(
      pairs.map((p) => p[0]),
      pairs.map((p) => p[1])
    ),
    matched: pairs.length,
  }
}

/** Our layout at scale k (map units to px), as a PNG buffer. */
function ourPanel(layout: TramMapLayout, title: string, k: number) {
  return sharp(Buffer.from(layoutSvg(layout, { title, scale: k })))
    .png()
    .toBuffer()
}

/**
 * LOOM's own PNG (Chromium, so its text-path labels survive), resized from
 * the SVG's units to scale k.
 */
async function octiPanel(dir: string, svgWidth: number, k: number) {
  const img = await sharp(join(dir, "octi-fisheye-ilp.png"))
    .resize({ width: Math.round(svgWidth * k) })
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer()
  const meta = await sharp(img).metadata()
  const title = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="40"><text x="16" y="24" font-family="Geist Mono" font-size="12">octi-fisheye-ilp (LOOM)</text></svg>`
  return sharp(img)
    .composite([{ input: Buffer.from(title), top: 0, left: 0 }])
    .png()
    .toBuffer()
}

function table(rows: Record<string, Record<string, string | number>>) {
  const keys = [
    "bends",
    "length",
    "displacementMean",
    "displacementMax",
    "labelConflicts",
    "crossings",
  ]
  return [
    `| | ${keys.join(" | ")} |`,
    `|---|${keys.map(() => "---").join("|")}|`,
    ...Object.entries(rows).map(
      ([name, m]) =>
        `| ${name} | ${keys.map((key) => String(m[key] ?? "-")).join(" | ")} |`
    ),
  ].join("\n")
}

async function main() {
  const out = opt("--out", ".cache/tram-map/compare")
  const octiDir = opt("--octi", "")
  const net = loadNetwork(
    "data/karta-tramvaja/network.json",
    new Set(Object.keys(ANCHORS))
  )
  const sava = await loadSava(".cache/tram-map/sava.json")
  const ctx = makeContext(net, southBank(net.stations, sava))
  const annealer = readJson<TramMapLayout>(
    opt("--annealer", "data/karta-tramvaja/layout.json")
  )
  const router = readJson<TramMapLayout>(
    opt("--router", ".cache/tram-map/router/layout.json")
  )
  const a = ourMetrics(ctx, annealer)
  const r = ourMetrics(ctx, router)
  const o = octiMetrics(octiDir)
  const od = octiDisplacement(octiDir)
  const rows = {
    annealer: a.m,
    router: r.m,
    "octi-fisheye-ilp": {
      ...o.m,
      displacementMean: od.mean,
      displacementMax: od.max,
      matched: od.matched,
    },
  }
  const scale = Number(opt("--scale", "0.7"))
  const panels = await Promise.all([
    ourPanel(annealer, "annealer (committed layout.json)", a.k * scale),
    ourPanel(router, "grid router", r.k * scale),
    octiPanel(octiDir, o.width, o.k * scale),
  ])
  const sizes = await Promise.all(panels.map((p) => sharp(p).metadata()))
  const height = Math.max(...sizes.map((m) => m.height))
  let left = 0
  const placed = panels.map((input, i) => {
    const at = { input, top: 0, left }
    left += sizes[i].width + 24
    return at
  })
  mkdirSync(out, { recursive: true })
  await sharp({
    create: { width: left - 24, height, channels: 3, background: "#ffffff" },
  })
    .composite(placed)
    .png()
    .toFile(join(out, "comparison.png"))
  writeFileSync(join(out, "metrics.json"), JSON.stringify(rows, null, 1) + "\n")
  console.log(table(rows))
  console.log(
    `octi displacement over ${od.matched} matched junctions; all panels at median stop gap ${r1(SPACING * scale)} px`
  )
}

await main()
