import type { Context, Drawn } from "./layout"
import { LINE_W, dirOf } from "./layout"
import type { Pt } from "./geometry"
import { dist } from "./geometry"
import type { Orders, Step } from "./ordering"
import { optimiseOrders, orderCost, signedTurn, travelRoute } from "./ordering"

/**
 * Line bundling: per chain, the left-to-right order of its lines, started
 * from where each pair of lines eventually splits (the line that turns right
 * at the split runs on the right) and then optimised for the whole network
 * (ordering.ts), then each line drawn as one offset polyline with concentric
 * rounded corners.
 */

export const CORNER_R = 22

/** Positive when line l1 should run right of l2 on chain ci, walking a to b. */
function compareLines(
  ctx: Context,
  d: Drawn,
  ci: number,
  l1: string,
  l2: string
): number {
  const list1 = ctx.net.lineChains.get(l1) ?? []
  const list2 = ctx.net.lineChains.get(l2) ?? []
  const i1 = list1.findIndex((s) => s.chain === ci)
  const i2 = list2.findIndex((s) => s.chain === ci)
  for (const ahead of [true, false]) {
    const step1 = (k: number) => (list1[i1].forward === ahead ? k + 1 : k - 1)
    const step2 = (k: number) => (list2[i2].forward === ahead ? k + 1 : k - 1)
    const flip1 = list1[i1].forward === ahead
    const flip2 = list2[i2].forward === ahead
    let [k1, k2] = [step1(i1), step2(i2)]
    let prev: Step = { chain: ci, forward: ahead }
    while (k1 >= 0 && k1 < list1.length && k2 >= 0 && k2 < list2.length) {
      const s1 = flip1
        ? list1[k1]
        : { ...list1[k1], forward: !list1[k1].forward }
      const s2 = flip2
        ? list2[k2]
        : { ...list2[k2], forward: !list2[k2].forward }
      if (s1.chain !== s2.chain || s1.forward !== s2.forward) {
        const din = dirOf(travelRoute(d, prev), false)
        const t1 = signedTurn(din, dirOf(travelRoute(d, s1), true))
        const t2 = signedTurn(din, dirOf(travelRoute(d, s2), true))
        const sign = Math.sign(t1 - t2)
        return ahead ? sign : -sign
      }
      prev = s1
      k1 = step1(k1)
      k2 = step2(k2)
    }
  }
  return Number(l2) - Number(l1) > 0 ? 1 : -1
}

/** A chain's line offsets at its end a and at its end b. */
export interface ChainOffsets {
  a: Map<string, number>
  b: Map<string, number>
}

/**
 * The gap a chain's lines change order in, counted from end a (gap 0 runs
 * from a to the first station): the one beside the busier end, so a swap
 * reads as part of the junction it serves but never sits on a station.
 */
export function swapGap(ctx: Context, ci: number) {
  const c = ctx.net.chains[ci]
  const degree = (v: number) =>
    ctx.net.chains.filter((o) => o.a === v || o.b === v).length
  return degree(c.a) >= degree(c.b) ? 0 : c.mids.length
}

/**
 * Offset of each line at each end of each chain, along the chain's
 * right-hand normal, with the crossings and separations of the local split
 * rule (before) and of the optimised order (after).
 */
export function lineOffsets(ctx: Context, d: Drawn, pitch = LINE_W) {
  const local = ctx.net.chains.map((c, ci) =>
    c.lines.toSorted((p, q) => -compareLines(ctx, d, ci, p, q))
  )
  const orders = optimiseOrders(ctx, d, local)
  const offsetsOf = (order: Array<string>) => {
    const n = order.length
    return new Map(order.map((l, i) => [l, ((n - 1) / 2 - i) * pitch]))
  }
  return {
    offsets: ctx.net.chains.map((_, ci): ChainOffsets => ({
      a: offsetsOf(orders[2 * ci]),
      b: offsetsOf(orders[2 * ci + 1]),
    })),
    before: orderCost(
      ctx,
      d,
      local.flatMap((o): Orders => [o, o])
    ),
    after: orderCost(ctx, d, orders),
  }
}

interface Vertex {
  p: Pt
  off: number
}

const rightNormal = (u: Pt): Pt => ({ x: -u.y, y: u.x })
const unit = (a: Pt, b: Pt): Pt => {
  const l = dist(a, b) || 1
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

function joinAt(v: Pt, u: Pt, w: Pt, o1: number, o2: number): Array<Vertex> {
  const n1 = rightNormal(u)
  const n2 = rightNormal(w)
  const crossUW = u.x * w.y - u.y * w.x
  if (Math.abs(crossUW) < 1e-9) {
    if (Math.abs(o1 - o2) < 1e-6) {
      return [{ p: { x: v.x + n1.x * o1, y: v.y + n1.y * o1 }, off: o1 }]
    }
    const j = Math.abs(o1 - o2) / 2
    return [
      {
        p: { x: v.x + n1.x * o1 - u.x * j, y: v.y + n1.y * o1 - u.y * j },
        off: 0,
      },
      {
        p: { x: v.x + n2.x * o2 + u.x * j, y: v.y + n2.y * o2 + u.y * j },
        off: 0,
      },
    ]
  }
  const a = { x: v.x + n1.x * o1, y: v.y + n1.y * o1 }
  const b = { x: v.x + n2.x * o2, y: v.y + n2.y * o2 }
  const t = ((b.x - a.x) * w.y - (b.y - a.y) * w.x) / crossUW
  return [{ p: { x: a.x + u.x * t, y: a.y + u.y * t }, off: (o1 + o2) / 2 }]
}

/** Route r cut at arc length at into the part before and the part after. */
function cutAt(r: Array<Pt>, at: number): [Array<Pt>, Array<Pt>] {
  let left = at
  for (let i = 1; i < r.length; i++) {
    const len = dist(r[i - 1], r[i])
    if (left < len || i === r.length - 1) {
      const t = Math.min(1, left / (len || 1))
      const p = {
        x: r[i - 1].x + (r[i].x - r[i - 1].x) * t,
        y: r[i - 1].y + (r[i].y - r[i - 1].y) * t,
      }
      return [
        [...r.slice(0, i), p],
        [p, ...r.slice(i)],
      ]
    }
    left -= len
  }
  return [r, r]
}

/** Arc length from end a to the middle of the chain's swap gap. */
function swapAt(ctx: Context, d: Drawn, ci: number) {
  const gaps = d.placed[ci].gaps
  const g = swapGap(ctx, ci)
  return gaps.slice(0, g).reduce((a, b) => a + b, 0) + gaps[g] / 2
}

function lineVertices(
  ctx: Context,
  d: Drawn,
  steps: Array<Step>,
  offsets: Array<ChainOffsets>,
  broj: string
) {
  const segs: Array<{ a: Pt; b: Pt; off: number }> = []
  const push = (r: Array<Pt>, off: number) => {
    for (let i = 1; i < r.length; i++) {
      segs.push({ a: r[i - 1], b: r[i], off })
    }
  }
  for (const s of steps) {
    const r = travelRoute(d, s)
    const sign = s.forward ? 1 : -1
    const oa = (offsets[s.chain].a.get(broj) ?? 0) * sign
    const ob = (offsets[s.chain].b.get(broj) ?? 0) * sign
    if (oa === ob) {
      push(r, oa)
      continue
    }
    const at = swapAt(ctx, d, s.chain)
    const total = d.placed[s.chain].gaps.reduce((a, b) => a + b, 0)
    const [head, tail] = cutAt(r, s.forward ? at : total - at)
    push(head, s.forward ? oa : ob)
    push(tail, s.forward ? ob : oa)
  }
  if (segs.length === 0) {
    return []
  }
  const first = segs[0]
  const n0 = rightNormal(unit(first.a, first.b))
  const out: Array<Vertex> = [
    {
      p: { x: first.a.x + n0.x * first.off, y: first.a.y + n0.y * first.off },
      off: first.off,
    },
  ]
  for (let i = 1; i < segs.length; i++) {
    out.push(
      ...joinAt(
        segs[i].a,
        unit(segs[i - 1].a, segs[i - 1].b),
        unit(segs[i].a, segs[i].b),
        segs[i - 1].off,
        segs[i].off
      )
    )
  }
  const last = segs.at(-1) ?? first
  const nl = rightNormal(unit(last.a, last.b))
  out.push({
    p: { x: last.b.x + nl.x * last.off, y: last.b.y + nl.y * last.off },
    off: last.off,
  })
  return out
}

const f = (n: number) => Math.round(n * 10) / 10

/**
 * SVG path through the vertices with concentric arcs of centreline radius
 * radius at every corner, or mitred corners when radius is 0.
 */
function roundedPath(vs: Array<Vertex>, radius: number): string {
  if (vs.length === 0) {
    return ""
  }
  const parts = [`M${f(vs[0].p.x)} ${f(vs[0].p.y)}`]
  for (let i = 1; i < vs.length - 1; i++) {
    if (radius === 0) {
      parts.push(`L${f(vs[i].p.x)} ${f(vs[i].p.y)}`)
      continue
    }
    const [a, v, b] = [vs[i - 1].p, vs[i].p, vs[i + 1].p]
    const u = unit(a, v)
    const w = unit(v, b)
    const turn = signedTurn(u, w)
    if (Math.abs(turn) < 1e-3) {
      continue
    }
    const tanHalf = Math.tan(Math.abs(turn) / 2)
    let r = Math.max(3, radius - vs[i].off * Math.sign(turn))
    const t = Math.min(r * tanHalf, dist(a, v) / 2, dist(v, b) / 2)
    r = t / tanHalf
    parts.push(
      `L${f(v.x - u.x * t)} ${f(v.y - u.y * t)}`,
      `A${f(r)} ${f(r)} 0 0 ${turn > 0 ? 1 : 0} ${f(v.x + w.x * t)} ${f(v.y + w.y * t)}`
    )
  }
  const end = vs.at(-1)?.p ?? vs[0].p
  parts.push(`L${f(end.x)} ${f(end.y)}`)
  return parts.join("")
}

const NO_OFFSETS: ChainOffsets = { a: new Map(), b: new Map() }

export function linePaths(
  ctx: Context,
  d: Drawn,
  offsets: Array<ChainOffsets>,
  radius = CORNER_R
) {
  return ctx.net.routes.map((r) => {
    const steps = ctx.net.lineChains.get(r.broj) ?? []
    const offs = r.isNight ? offsets.map(() => NO_OFFSETS) : offsets
    return {
      broj: r.broj,
      isNight: r.isNight,
      d: roundedPath(lineVertices(ctx, d, steps, offs, r.broj), radius),
    }
  })
}

/**
 * The path along one chain at offset off from its centreline, with the
 * chain's corners: the seam between two strands, for a keyline.
 */
export function chainPath(
  ctx: Context,
  d: Drawn,
  ci: number,
  off: number,
  radius: number
) {
  const seam = new Map([["seam", off]])
  const offsets = d.routes.map((_, i) =>
    i === ci ? { a: seam, b: seam } : NO_OFFSETS
  )
  return roundedPath(
    lineVertices(ctx, d, [{ chain: ci, forward: true }], offsets, "seam"),
    radius
  )
}
