import type { Pt } from "./geometry"
import type { Context, Drawn } from "./layout"
import { dirOf } from "./layout"

/**
 * Line order in bundles, chosen for the whole network at once in the spirit
 * of LOOM (Brosi and Bast, SIGSPATIAL 2018) and Transit's maps: every chain
 * gets a permutation of its lines that minimises, over all stations, the
 * crossings (two lines swap sides between consecutive chains, or split the
 * wrong way round, the line turning left not being leftmost) plus the
 * separations (two lines side by side on one chain parted by a third on the
 * next). The network is small, so a coordinate descent that tries every
 * permutation of one chain at a time, until no chain improves, settles it.
 */

export type Step = { chain: number; forward: boolean }

export const travelRoute = (d: Drawn, s: Step) =>
  s.forward ? d.routes[s.chain] : d.routes[s.chain].toReversed()

/** Positive for a right turn (y down). */
export function signedTurn(din: Pt, dout: Pt): number {
  return Math.atan2(
    din.x * dout.y - din.y * dout.x,
    din.x * dout.x + din.y * dout.y
  )
}

/** A strand swapping sides inside a bundle reads worst; a fork taken the
 * wrong way round is still a crossing; a separation is a blemish. */
const SWAP = 6
const FORK = 3
const SEPARATION = 1

/** Lines a and b run from chain e onto chain f together (pass) or part (split). */
type Term =
  | {
      kind: "pass"
      a: string
      b: string
      e: number
      de: number
      f: number
      df: number
    }
  | { kind: "split"; a: string; b: string; e: number; de: number; want: number }

interface Transition {
  line: string
  e: number
  /** +1 when walking along e from a to b, which makes offsets point right. */
  de: number
  f: number
  df: number
  turn: number
}

const neg = (p: Pt): Pt => ({ x: -p.x, y: -p.y })
const sense = (x: Step) => (x.forward ? 1 : -1)

/** Every line's moves from chain to chain, walked both ways. */
function transitions(ctx: Context, d: Drawn): Array<Transition> {
  return ctx.net.routes
    .filter((r) => !r.isNight)
    .flatMap((r) => {
      const steps = ctx.net.lineChains.get(r.broj) ?? []
      return steps.slice(1).flatMap((t, i) => {
        const s = steps[i]
        const din = dirOf(travelRoute(d, s), false)
        const dout = dirOf(travelRoute(d, t), true)
        return [
          {
            line: r.broj,
            e: s.chain,
            de: sense(s),
            f: t.chain,
            df: sense(t),
            turn: signedTurn(din, dout),
          },
          {
            line: r.broj,
            e: t.chain,
            de: -sense(t),
            f: s.chain,
            df: -sense(s),
            turn: signedTurn(neg(dout), neg(din)),
          },
        ]
      })
    })
}

function terms(ctx: Context, d: Drawn): Array<Term> {
  const groups = new Map<string, Array<Transition>>()
  for (const t of transitions(ctx, d)) {
    const key = `${t.e}:${t.de}`
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  const out: Array<Term> = []
  for (const group of groups.values()) {
    group.forEach((p, i) => {
      for (const q of group.slice(i + 1)) {
        if (p.f === q.f && p.df === q.df) {
          out.push({
            kind: "pass",
            a: p.line,
            b: q.line,
            e: p.e,
            de: p.de,
            f: p.f,
            df: p.df,
          })
        } else if (p.f !== q.f && Math.abs(p.turn - q.turn) > 1e-6) {
          out.push({
            kind: "split",
            a: p.line,
            b: q.line,
            e: p.e,
            de: p.de,
            want: Math.sign(p.turn - q.turn),
          })
        }
      }
    })
  }
  return out
}

type Orders = Array<Array<string>>

/** Sign of how far right a runs of b on chain c, walking in direction dir. */
function side(orders: Orders, c: number, dir: number, a: string, b: string) {
  const o = orders[c]
  return Math.sign(dir * (o.indexOf(b) - o.indexOf(a)))
}

const adjacent = (orders: Orders, c: number, a: string, b: string) =>
  Math.abs(orders[c].indexOf(a) - orders[c].indexOf(b)) === 1

function termCost(t: Term, orders: Orders) {
  const here = side(orders, t.e, t.de, t.a, t.b)
  if (t.kind === "split") {
    return { crossings: here === t.want ? 0 : 1, separations: 0 }
  }
  return {
    crossings: here === side(orders, t.f, t.df, t.a, t.b) ? 0 : 1,
    separations:
      adjacent(orders, t.e, t.a, t.b) === adjacent(orders, t.f, t.a, t.b)
        ? 0
        : 1,
  }
}

/**
 * Strands swapping sides inside a bundle, forks taken the wrong way round,
 * and separations, each counted once.
 */
export function orderCost(ctx: Context, d: Drawn, orders: Orders) {
  const sum = { swaps: 0, forks: 0, separations: 0 }
  for (const t of terms(ctx, d)) {
    const c = termCost(t, orders)
    if (t.kind === "pass") {
      sum.swaps += c.crossings / 2
      sum.separations += c.separations / 2
    } else {
      sum.forks += c.crossings
    }
  }
  return sum
}

type Expr = Map<string, number>

const add = (e: Expr, v: string, k: number) => e.set(v, (e.get(v) ?? 0) + k)

const linear = (e: Expr) =>
  [...e]
    .flatMap(([v, k]) =>
      k === 0 ? [] : [`${k < 0 ? "-" : "+"} ${Math.abs(k)} ${v}`]
    )
    .join(" ")

/**
 * The orders as one integer programme, after LOOM's: a binary per pair of
 * lines on a chain saying which comes first, transitivity per triple, and a
 * cost per crossing or separation term. HiGHS solves it to optimality.
 */
class Programme {
  objective: Expr = new Map()
  rows: Array<string> = []
  binaries: Array<string> = []
  private count = 0
  private adjacency = new Map<string, Expr>()

  constructor(private lines: Orders) {
    lines.forEach((ls, c) => {
      ls.forEach((_, i) => {
        for (let j = i + 1; j < ls.length; j++) {
          this.binaries.push(`x${c}_${i}_${j}`)
          for (let k = j + 1; k < ls.length; k++) {
            const e = this.sum(
              [this.before(c, ls[i], ls[j]), 1],
              [this.before(c, ls[j], ls[k]), 1],
              [this.before(c, ls[i], ls[k]), -1]
            )
            this.bound(e, 0, 1)
          }
        }
      })
    })
  }

  /** a before b on chain c, as an expression in the pair's binary. */
  before(c: number, a: string, b: string): Expr {
    const i = this.lines[c].indexOf(a)
    const j = this.lines[c].indexOf(b)
    const v = `x${c}_${Math.min(i, j)}_${Math.max(i, j)}`
    return i < j
      ? new Map([[v, 1]])
      : new Map([
          ["1", 1],
          [v, -1],
        ])
  }

  sum(...parts: Array<[Expr, number]>): Expr {
    const e: Expr = new Map()
    for (const [p, k] of parts) {
      for (const [v, q] of p) {
        add(e, v, q * k)
      }
    }
    return e
  }

  fresh(): Expr {
    return new Map([[`v${this.count++}`, 1]])
  }

  bound(e: Expr, lo: number | null, hi: number | null) {
    const k = e.get("1") ?? 0
    const body = new Map([...e].filter(([v]) => v !== "1"))
    if (lo !== null) {
      this.rows.push(`${linear(body)} >= ${lo - k}`)
    }
    if (hi !== null) {
      this.rows.push(`${linear(body)} <= ${hi - k}`)
    }
  }

  /** A fresh variable at least |p - q|, which the objective holds to it. */
  differ(p: Expr, q: Expr): Expr {
    const y = this.fresh()
    this.bound(this.sum([y, 1], [p, -1], [q, 1]), 0, null)
    this.bound(this.sum([y, 1], [p, 1], [q, -1]), 0, null)
    return y
  }

  both(p: Expr, q: Expr): Expr {
    const w = this.fresh()
    this.bound(this.sum([w, 1], [p, -1]), null, 0)
    this.bound(this.sum([w, 1], [q, -1]), null, 0)
    this.bound(this.sum([w, 1], [p, -1], [q, -1]), -1, null)
    return w
  }

  /** 1 when a and b sit side by side on chain c. */
  adjacent(c: number, a: string, b: string): Expr {
    const key = [c, ...[a, b].toSorted()].join(":")
    const known = this.adjacency.get(key)
    if (known) {
      return known
    }
    const z = this.fresh()
    const between = this.lines[c]
      .filter((l) => l !== a && l !== b)
      .map((l) =>
        this.sum(
          [this.both(this.before(c, a, l), this.before(c, l, b)), 1],
          [this.both(this.before(c, b, l), this.before(c, l, a)), 1]
        )
      )
    for (const t of between) {
      this.bound(this.sum([z, 1], [t, 1]), null, 1)
    }
    this.bound(
      this.sum([z, 1], ...between.map((t): [Expr, number] => [t, 1])),
      1,
      null
    )
    this.adjacency.set(key, z)
    return z
  }

  cost(e: Expr, k: number) {
    for (const [v, q] of e) {
      if (v !== "1") {
        add(this.objective, v, q * k)
      }
    }
  }

  text() {
    return [
      "Minimize",
      ` obj: ${linear(this.objective)}`,
      "Subject To",
      ...this.rows.map((r, i) => ` r${i}: ${r}`),
      "Binary",
      ...this.binaries.map((b) => ` ${b}`),
      "End",
    ].join("\n")
  }
}

const solver = await (await import("highs")).default()

/**
 * Orders minimising, over the whole network, SWAP per strand swapping sides,
 * FORK per fork taken the wrong way round and SEPARATION per pair parted,
 * proven optimal by HiGHS.
 */
export function optimiseOrders(ctx: Context, d: Drawn, start: Orders): Orders {
  const p = new Programme(start)
  for (const t of terms(ctx, d)) {
    const here = p.before(t.e, t.a, t.b)
    if (t.kind === "split") {
      p.cost(t.want * t.de === 1 ? p.sum([here, -1]) : here, FORK)
      continue
    }
    const there = p.before(t.f, t.a, t.b)
    const same =
      t.de * t.df === 1 ? there : p.sum([new Map([["1", 1]]), 1], [there, -1])
    p.cost(p.differ(here, same), SWAP)
    p.cost(
      p.differ(p.adjacent(t.e, t.a, t.b), p.adjacent(t.f, t.a, t.b)),
      SEPARATION
    )
  }
  const result = solver.solve(p.text(), { time_limit: 120 })
  if (result.Status !== "Optimal") {
    throw new Error(`line ordering: HiGHS returned ${result.Status}`)
  }
  const value = (v: string) =>
    v === "1" ? 1 : Math.round(result.Columns[v]?.Primal ?? 0)
  const first = (c: number, a: string, b: string) =>
    [...p.before(c, a, b)].reduce((s, [v, k]) => s + k * value(v), 0) === 1
  return start.map((ls, c) => {
    const rank = (a: string) =>
      ls.filter((l) => l !== a && first(c, l, a)).length
    return ls.toSorted((a, b) => rank(a) - rank(b))
  })
}
