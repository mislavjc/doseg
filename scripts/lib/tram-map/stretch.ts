import type { Pt } from "./geometry"
import { chainWidths } from "./graph"
import type { Context } from "./layout"
import { GRID } from "./layout"

/**
 * Label-driven spacing, the way the Tube and the NYC diagram fit every
 * name: a chain is as long as the names of its stops need at true size
 * (1 map unit = 1 px), not as long as the geography makes it, and the map
 * grows where names are dense and shrinks where they are not.
 *
 * Each axis is remapped monotonically through its node coordinates: the
 * gaps between neighbouring columns (rows) change, their order never does,
 * so the west-east order, every horizontal and vertical chain, and which
 * side of every other node a node lies on all stay as they were.
 *
 * West to east the gaps first shrink to X_SHRINK of the geographic ones,
 * so the long tails come in, then grow until every chain's names fit.
 * North to south they only grow: first for the names, then through the core
 * until the network is no wider than ASPECT, so the growth goes into the
 * core and the north-south lines rather than into a flat band.
 */

/** Px per name stacked beside a vertical or diagonal run: 12px type, gaps. */
const ROW = 22
/** Px at each end of a vertical or diagonal chain for the node's bar. */
const END = 28
/** West-east gaps before the names claim room, against geography. */
const X_SHRINK = 0.45
const CENTRE = "Trg bana Josipa Jelačića"
/** The widest the network's node box may be, width over height (16:10). */
const ASPECT = 1.6

interface Need {
  /** Grid cells the chain needs along x, 0 when it runs vertically. */
  x: number
  /** Grid cells the chain needs along y, 0 when it runs horizontally. */
  y: number
}

/** The cells each chain needs along x and y for its stop names at 1x. */
function chainNeeds(ctx: Context, pos: Array<Pt>): Array<Need> {
  const at = (v: number) => pos[ctx.nodeIndex.get(v) ?? 0]
  return ctx.net.chains.map((c, ci) => {
    const [a, b] = [at(c.a), at(c.b)]
    const [dx, dy] = [Math.abs(b.x - a.x), Math.abs(b.y - a.y)]
    const horizontal = dy * 2 < dx
    const vertical = dx * 2 < dy
    const along = horizontal
      ? chainWidths(ctx.net, ci).reduce((sum, w) => sum + w, 0)
      : c.mids.length * ROW + 2 * END
    const need = along / GRID
    return { x: vertical ? 0 : need, y: horizontal ? 0 : need }
  })
}

/**
 * One axis of the positions as gaps between its distinct coordinates,
 * scaled by start and then grown until every chain's need fits.
 */
function axisGaps(
  ctx: Context,
  pos: Array<Pt>,
  key: "x" | "y",
  start: number,
  need: (ci: number) => number
) {
  const xs = [...new Set(pos.map((p) => p[key]))].toSorted((a, b) => a - b)
  const idx = new Map(xs.map((x, i) => [x, i]))
  const gap = xs.slice(1).map((x, i) => Math.max(1, (x - xs[i]) * start))
  const spans = ctx.net.chains.map((c) => {
    const [i, j] = [c.a, c.b].map(
      (v) => idx.get(pos[ctx.nodeIndex.get(v) ?? 0][key]) ?? 0
    )
    return [Math.min(i, j), Math.max(i, j)]
  })
  for (let round = 0; round < 200; round++) {
    let grew = false
    for (const [ci, [i, j]] of spans.entries()) {
      const want = need(ci)
      const cur = gap.slice(i, j).reduce((s, g) => s + g, 0)
      if (i === j || cur >= want - 1e-6) {
        continue
      }
      for (let g = i; g < j; g++) {
        gap[g] = (gap[g] * want) / cur
      }
      grew = true
    }
    if (!grew) {
      break
    }
  }
  return { xs, gap }
}

/**
 * The rows of the core, from the centre's row down to the southernmost
 * node on the north bank: Donji grad and Trnje, where the network is
 * densest.
 */
function coreRows(ctx: Context, pos: Array<Pt>): [number, number] {
  const hub = ctx.net.nodes.findIndex(
    (v) => ctx.net.stations[v].name === CENTRE
  )
  const north = pos.filter((_, i) => !ctx.south[ctx.net.nodes[i]])
  return [pos[Math.max(0, hub)].y, Math.max(...north.map((p) => p.y))]
}

const sum = (g: Array<number>) => g.reduce((s, v) => s + v, 0)

/** Coordinates from gaps, whole cells, each at least a cell past the last. */
function toCells(xs: Array<number>, gap: Array<number>) {
  const out = new Map([[xs[0], xs[0]]])
  let at = xs[0]
  for (const [i, g] of gap.entries()) {
    at += g
    out.set(xs[i + 1], Math.max((out.get(xs[i]) ?? 0) + 1, Math.ceil(at)))
  }
  return out
}

/** Node positions respaced so every chain holds its stops' names. */
export function stretch(ctx: Context, pos: Array<Pt>): Array<Pt> {
  const needs = chainNeeds(ctx, pos)
  const x = axisGaps(ctx, pos, "x", X_SHRINK, (ci) => needs[ci].x)
  const y = axisGaps(ctx, pos, "y", 1, (ci) => needs[ci].y)
  const short = sum(x.gap) / ASPECT - sum(y.gap)
  const [top, bottom] = coreRows(ctx, pos)
  const core = y.xs.slice(1).map((r, i) => y.xs[i] >= top && r <= bottom)
  const coreSum = sum(y.gap.filter((_, i) => core[i]))
  if (short > 0 && coreSum > 0) {
    const grow = 1 + short / coreSum
    y.gap.forEach((g, i) => {
      y.gap[i] = core[i] ? g * grow : g
    })
  }
  const xs = toCells(x.xs, x.gap)
  const ys = toCells(y.xs, y.gap)
  return pos.map((p) => ({ x: xs.get(p.x) ?? p.x, y: ys.get(p.y) ?? p.y }))
}
