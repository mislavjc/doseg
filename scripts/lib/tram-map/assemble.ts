import type { Context, Drawn, State } from "./layout"
import { LINE_W, SPACING, chainKey, dirOf, draw } from "./layout"
import type { Breakdown } from "./score"
import { labelsFor } from "./score"
import type { Pt } from "./geometry"
import { dist } from "./geometry"
import type { ChainOffsets } from "./bundles"
import { CORNER_R, linePaths, lineOffsets, swapGap } from "./bundles"
import { fullName } from "./names"
import type { RiverResult } from "./river"
import type {
  TramMapLayout,
  TramMapMark,
  TramMapStationLayout,
} from "@/lib/tram-map-layout"
import type { TramMapNetwork } from "@/lib/generated/TramMapNetwork"

const TICK = 5
const r1 = (n: number) => Math.round(n * 10) / 10

/** Direction of the drawn route at a chain's k-th mid station. */
function midDirection(d: Drawn, ci: number, at: Pt): Pt {
  const r = d.routes[ci]
  let best = { dd: Infinity, a: r[0], b: r[1] }
  for (let i = 1; i < r.length; i++) {
    const mid = { x: (r[i - 1].x + r[i].x) / 2, y: (r[i - 1].y + r[i].y) / 2 }
    const len = dist(r[i - 1], r[i])
    const dd = Math.max(0, dist(mid, at) - len / 2)
    if (dd < best.dd) {
      best = { dd, a: r[i - 1], b: r[i] }
    }
  }
  const l = dist(best.a, best.b) || 1
  return { x: (best.b.x - best.a.x) / l, y: (best.b.y - best.a.y) / l }
}

function tickMark(
  p: Pt,
  u: Pt,
  lines: Map<string, number>,
  toward: Pt,
  pitch: number
): TramMapMark {
  const n = { x: -u.y, y: u.x }
  const side = (toward.x - p.x) * n.x + (toward.y - p.y) * n.y >= 0 ? 1 : -1
  const half = (Math.max(1, lines.size) * pitch) / 2
  const entries = [...lines.entries()].toSorted((a, b) => (b[1] - a[1]) * side)
  return {
    x1: r1(p.x + n.x * side * (half - 0.5)),
    y1: r1(p.y + n.y * side * (half - 0.5)),
    x2: r1(p.x + n.x * side * (half + TICK)),
    y2: r1(p.y + n.y * side * (half + TICK)),
    broj: entries[0]?.[0] ?? null,
  }
}

interface NodeMark {
  kind: TramMapStationLayout["kind"]
  mark: TramMapMark
}

function nodeMark(ctx: Context, d: Drawn, v: number, pitch: number): NodeMark {
  const p = d.pos[v]
  const incident = ctx.net.chains
    .map((c, ci) => ({ c, ci }))
    .filter(({ c }) => c.a === v || c.b === v)
    .toSorted((x, y) => y.c.lines.length - x.c.lines.length)
  const main = incident[0]
  const u =
    main.c.a === v
      ? dirOf(d.routes[main.ci], true)
      : dirOf(d.routes[main.ci], false)
  const n = { x: -u.y, y: u.x }
  const lines = main.c.lines
  const terminal = incident.length === 1 && lines.length === 1
  const half = terminal
    ? pitch / 2 + TICK
    : Math.max(0, ((lines.length - 1) * pitch) / 2)
  return {
    kind: terminal ? "terminal" : "interchange",
    mark: {
      x1: r1(p.x - n.x * half),
      y1: r1(p.y - n.y * half),
      x2: r1(p.x + n.x * half),
      y2: r1(p.y + n.y * half),
      broj: terminal ? lines[0] : null,
    },
  }
}

function stationsLayout(
  ctx: Context,
  d: Drawn,
  raw: TramMapNetwork,
  offsets: Array<ChainOffsets>,
  s: State,
  pitch: number
) {
  const labels = new Map(labelsFor(ctx, s).labels.map((l) => [l.station, l]))
  const chainOf = new Map<number, number>()
  ctx.net.chains.forEach((c, ci) => {
    for (const m of c.mids) {
      chainOf.set(m, ci)
    }
  })
  return ctx.net.stations.map((st, v): TramMapStationLayout => {
    const p = d.pos[v]
    const label = labels.get(v)
    const box = label?.box ?? { x0: p.x, y0: p.y, x1: p.x, y1: p.y }
    const ci = chainOf.get(v)
    const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }
    const { kind, mark } =
      ci === undefined
        ? nodeMark(ctx, d, v, pitch)
        : {
            kind: "tick" as const,
            mark: tickMark(
              p,
              midDirection(d, ci, p),
              ctx.net.chains[ci].mids.indexOf(v) < swapGap(ctx, ci)
                ? offsets[ci].a
                : offsets[ci].b,
              centre,
              pitch
            ),
          }
    const oneWay = raw.lines.flatMap((l) =>
      l.oneWay
        .filter((o) => o.station === st.id)
        .map((o) => ({ broj: l.broj, towards: o.towards }))
    )
    return {
      id: st.id,
      name: st.name,
      x: r1(p.x),
      y: r1(p.y),
      kind,
      lines: st.lines,
      mark,
      label: { x: r1(box.x0), y: r1(box.y1 - 4), w: r1(label?.w ?? 0) },
      oneWay,
    }
  })
}

function viewBoxOf(
  d: Drawn,
  stations: Array<TramMapStationLayout>,
  river: RiverResult["bounds"]
): [number, number, number, number] {
  const pad = SPACING
  const x0 = Math.min(
    river.x0,
    ...d.pos.map((p) => p.x - pad),
    ...stations.map((s) => s.label.x - pad)
  )
  const y0 = Math.min(
    river.y0,
    ...d.pos.map((p) => p.y - pad),
    ...stations.map((s) => s.label.y - 16 - pad)
  )
  const x1 = Math.max(
    river.x1,
    ...d.pos.map((p) => p.x + pad),
    ...stations.map((s) => s.label.x + s.label.w + pad)
  )
  const y1 = Math.max(
    river.y1,
    ...d.pos.map((p) => p.y + pad),
    ...stations.map((s) => s.label.y + pad)
  )
  return [
    Math.floor(x0),
    Math.floor(y0),
    Math.ceil(x1 - Math.floor(x0)),
    Math.ceil(y1 - Math.floor(y0)),
  ]
}

/** Strand pitch and centreline corner radius, in map units (0 mitres). */
export interface Strands {
  pitch: number
  radius: number
}

const APP_STRANDS: Strands = { pitch: LINE_W, radius: CORNER_R }

/**
 * The layout as drawn. Strands default to the app's pitch (LINE_W) and
 * corner radius; the variant renders pass their own.
 */
export function assemble(
  ctx: Context,
  s: State,
  raw: TramMapNetwork,
  sc: Breakdown,
  river: (d: Drawn) => RiverResult,
  strands: Strands = APP_STRANDS
): TramMapLayout {
  const d = draw(ctx, s)
  const { offsets, before, after } = lineOffsets(ctx, d, strands.pitch)
  const stations = stationsLayout(ctx, d, raw, offsets, s, strands.pitch)
  const paths = linePaths(ctx, d, offsets, strands.radius)
  const rv = river(d)
  const nodes: Record<string, [number, number]> = {}
  ctx.net.nodes.forEach((v, i) => {
    nodes[ctx.net.stations[v].id] = [s.x[i], s.y[i]]
  })
  const bends: Record<string, 0 | 1> = {}
  const routed: Record<string, Array<[number, number]>> = {}
  ctx.net.chains.forEach((c, ci) => {
    bends[chainKey(ctx, c)] = s.bend[ci]
    const path = s.paths?.[ci]
    if (path !== undefined) {
      routed[chainKey(ctx, c)] = path.map((p) => [p.x, p.y])
    }
  })
  const skeleton: TramMapLayout["skeleton"] = { nodes, bends, river: s.river }
  if (s.paths !== undefined) {
    skeleton.paths = routed
  }
  return {
    viewBox: viewBoxOf(d, stations, rv.bounds),
    lineWidth: strands.pitch,
    lines: paths.map(({ broj, isNight, d: path }) => {
      const ids = raw.lines.find((l) => l.broj === broj)?.stations ?? []
      const name = (id: string | undefined) =>
        fullName(raw.stations.find((st) => st.id === id)?.name ?? "")
      const terminals: [string, string] = [name(ids[0]), name(ids.at(-1))]
      return { broj, isNight, terminals, d: path }
    }),
    stations,
    river: { d: rv.d, width: rv.width },
    skeleton,
    score: {
      ...Object.fromEntries(
        Object.entries(sc).map(([k, v]) => [k, Math.round(v * 10) / 10])
      ),
      riverSideErrors: rv.sideErrors,
      ...Object.fromEntries(
        Object.entries(before).map(([k, v]) => [`${k}Local`, v])
      ),
      ...after,
    },
  }
}
