import type { Pt } from "./geometry"
import type { Context, Drawn } from "./layout"
import { dirOf } from "./layout"

/**
 * Line order in bundles, chosen for the whole network at once after LOOM
 * (Bast, Brosi and Storandt, TSAS 2019) and Transit's maps. Every chain
 * carries an order of its lines at each of its two ends, so two lines may
 * swap in open track between two stations instead of at a station. The
 * penalties are LOOM's: a crossing between lines that continue together
 * costs 4, a fork taken the wrong way round 1, a separation (two lines side
 * by side parted by a third) 3, and every one of them costs three times as
 * much at a station. Every skeleton node is a station, so swaps settle in
 * the track between stations. A line ending at a node is held to the outer
 * lane there, and lines that run together everywhere ("partners") are
 * ordered as one. HiGHS solves the whole network to optimality.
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

const CROSS_SAME = 4
const CROSS_DIFF = 1
const SEPARATION = 3
const STATION = 3
const PERIPHERY = SEPARATION * STATION

/**
 * Orders per chain end: slot 2c is chain c's order at its end a, slot
 * 2c + 1 at its end b, both read walking from a to b.
 */
export type Orders = Array<Array<string>>

const slot = (chain: number, atB: boolean) => 2 * chain + (atB ? 1 : 0)

/** Lines a and b run from slot e onto slot f together (pass) or part (split). */
type Term =
  | {
      kind: "pass"
      a: string
      b: string
      e: number
      de: number
      f: number
      df: number
      station: boolean
    }
  | { kind: "split"; a: string; b: string; e: number; de: number; want: number }
  | { kind: "end"; line: string; e: number }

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

/** The slot a line leaves chain c by, walking it in direction dir. */
const exitSlot = (c: number, dir: number) => slot(c, dir === 1)
const entrySlot = (c: number, dir: number) => slot(c, dir !== 1)

function nodeTerms(ctx: Context, d: Drawn): Array<Term> {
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
            e: exitSlot(p.e, p.de),
            de: p.de,
            f: entrySlot(p.f, p.df),
            df: p.df,
            station: true,
          })
        } else if (p.f !== q.f && Math.abs(p.turn - q.turn) > 1e-6) {
          out.push({
            kind: "split",
            a: p.line,
            b: q.line,
            e: exitSlot(p.e, p.de),
            de: p.de,
            want: Math.sign(p.turn - q.turn),
          })
        }
      }
    })
  }
  return out
}

/** Pairs on one chain from end a to end b, and lines ending at a chain end. */
function trackTerms(ctx: Context): Array<Term> {
  const out: Array<Term> = []
  ctx.net.chains.forEach((c, ci) => {
    c.lines.forEach((a, i) => {
      for (const b of c.lines.slice(i + 1)) {
        out.push({
          kind: "pass",
          a,
          b,
          e: slot(ci, false),
          de: 1,
          f: slot(ci, true),
          df: 1,
          station: false,
        })
      }
    })
  })
  for (const r of ctx.net.routes) {
    const steps = ctx.net.lineChains.get(r.broj) ?? []
    const [first, last] = [steps[0], steps.at(-1)]
    if (r.isNight || first === undefined || last === undefined) {
      continue
    }
    out.push(
      { kind: "end", line: r.broj, e: slot(first.chain, !first.forward) },
      { kind: "end", line: r.broj, e: slot(last.chain, last.forward) }
    )
  }
  return out
}

const terms = (ctx: Context, d: Drawn) => [
  ...nodeTerms(ctx, d),
  ...trackTerms(ctx),
]

/** Sign of how far right a runs of b in slot c, walking in direction dir. */
function side(orders: Orders, c: number, dir: number, a: string, b: string) {
  const o = orders[c]
  return Math.sign(dir * (o.indexOf(b) - o.indexOf(a)))
}

const adjacent = (orders: Orders, c: number, a: string, b: string) =>
  Math.abs(orders[c].indexOf(a) - orders[c].indexOf(b)) === 1

const outer = (orders: Orders, c: number, l: string) =>
  orders[c].length < 3 ||
  [0, orders[c].length - 1].includes(orders[c].indexOf(l))

/**
 * Counts, each event once: strands swapping sides at a station and in the
 * track between stations, forks taken the wrong way round, separations at
 * stations and in track, and ending lines not on the outer lane.
 */
export function orderCost(ctx: Context, d: Drawn, orders: Orders) {
  const sum = {
    swapsAtStations: 0,
    swapsInTrack: 0,
    forks: 0,
    separationsAtStations: 0,
    separationsInTrack: 0,
    innerEnds: 0,
  }
  for (const t of terms(ctx, d)) {
    if (t.kind === "end") {
      sum.innerEnds += outer(orders, t.e, t.line) ? 0 : 1
      continue
    }
    const here = side(orders, t.e, t.de, t.a, t.b)
    if (t.kind === "split") {
      sum.forks += here === t.want ? 0 : 1
      continue
    }
    const crossed = here === side(orders, t.f, t.df, t.a, t.b) ? 0 : 1
    const parted =
      adjacent(orders, t.e, t.a, t.b) === adjacent(orders, t.f, t.a, t.b)
        ? 0
        : 1
    if (t.station) {
      sum.swapsAtStations += crossed / 2
      sum.separationsAtStations += parted / 2
    } else {
      sum.swapsInTrack += crossed
      sum.separationsInTrack += parted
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

  /** 1 unless line l takes the first or last lane in slot c. */
  inner(c: number, l: string): Expr {
    const others = this.lines[c].filter((m) => m !== l)
    if (others.length < 2) {
      return new Map()
    }
    const [first, last] = [this.fresh(), this.fresh()]
    for (const m of others) {
      this.bound(this.sum([first, 1], [this.before(c, l, m), -1]), null, 0)
      this.bound(this.sum([last, 1], [this.before(c, m, l), -1]), null, 0)
    }
    return this.sum([new Map([["1", 1]]), 1], [first, -1], [last, -1])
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

interface Partners {
  members: Array<string>
  /** Whether the group walks each chain from a to b. */
  forward: Map<number, boolean>
}

/**
 * Lines that run the same chains in the same order (either way round),
 * keyed by their first member: LOOM's line partners, ordered as one.
 */
function partnerGroups(ctx: Context): Map<string, Partners> {
  const byKey = new Map<string, Array<{ line: string; steps: Array<Step> }>>()
  for (const r of ctx.net.routes) {
    const steps = ctx.net.lineChains.get(r.broj) ?? []
    if (r.isNight || steps.length === 0) {
      continue
    }
    const back = steps
      .toReversed()
      .map((s) => ({ chain: s.chain, forward: !s.forward }))
    const sig = (ss: Array<Step>) =>
      ss.map((s) => `${s.chain}${s.forward ? "+" : "-"}`).join(" ")
    const canon = sig(steps) <= sig(back) ? steps : back
    const key = sig(canon)
    byKey.set(key, [...(byKey.get(key) ?? []), { line: r.broj, steps: canon }])
  }
  const out = new Map<string, Partners>()
  for (const group of byKey.values()) {
    if (group.length > 1) {
      const members = group
        .map((g) => g.line)
        .toSorted((p, q) => Number(p) - Number(q))
      out.set(members[0], {
        members,
        forward: new Map(group[0].steps.map((s) => [s.chain, s.forward])),
      })
    }
  }
  return out
}

/**
 * Orders per chain end minimising LOOM's weighted crossings, separations
 * and inner line ends over the whole network, proven optimal by HiGHS.
 * start holds one order per chain, used at both of its ends.
 */
export function optimiseOrders(
  ctx: Context,
  d: Drawn,
  start: Array<Array<string>>
): Orders {
  const groups = partnerGroups(ctx)
  const repOf = new Map(
    [...groups].flatMap(([rep, g]) => g.members.map((m) => [m, rep] as const))
  )
  const rep = (l: string) => repOf.get(l) ?? l
  const slots = start.flatMap((ls) => {
    const tokens = [...new Set(ls.map((l) => rep(l)))]
    return [tokens, tokens]
  })
  const p = new Programme(slots)
  for (const t of terms(ctx, d)) {
    if (t.kind === "end") {
      p.cost(p.inner(t.e, rep(t.line)), PERIPHERY)
      continue
    }
    const [a, b] = [rep(t.a), rep(t.b)]
    if (a === b) {
      continue
    }
    const here = p.before(t.e, a, b)
    if (t.kind === "split") {
      const wrong = t.want * t.de === 1 ? p.sum([here, -1]) : here
      p.cost(wrong, CROSS_DIFF * STATION)
      continue
    }
    const there = p.before(t.f, a, b)
    const same =
      t.de * t.df === 1 ? there : p.sum([new Map([["1", 1]]), 1], [there, -1])
    const weight = t.station ? STATION / 2 : 1
    p.cost(p.differ(here, same), CROSS_SAME * weight)
    p.cost(
      p.differ(p.adjacent(t.e, a, b), p.adjacent(t.f, a, b)),
      SEPARATION * weight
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
  return slots.map((ls, c) => {
    const rank = (a: string) =>
      ls.filter((l) => l !== a && first(c, l, a)).length
    return ls
      .toSorted((a, b) => rank(a) - rank(b))
      .flatMap((l) => {
        const g = groups.get(l)
        if (g === undefined) {
          return [l]
        }
        return g.forward.get(Math.floor(c / 2)) === false
          ? g.members.toReversed()
          : g.members
      })
  })
}
