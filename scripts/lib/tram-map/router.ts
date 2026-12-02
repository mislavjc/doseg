import type { Pt } from "./geometry"
import { segmentsTouch } from "./geometry"
import type { Context, State } from "./layout"
import { GRID, SPACING, bundleWidth, fitRiver } from "./layout"
import { stopWarps } from "./warp"
import { AXIS_FIRST, DIAGONAL_FIRST } from "./anchors"
import { stretch } from "./stretch"

/**
 * An octilinear grid router after LOOM's octi (Bast, Brosi and Storandt,
 * EuroVis 2020), as an alternative to the one-bend chains and annealing.
 *
 * 1. The anchor structure (anchors.ts) is warped radially around
 *    Jelačić, r' = R (r / R)^k, so the centre opens up, and snapped to
 *    the grid keeping every horizontal and vertical chain of the anchor
 *    structure straight. Those are the settled node positions.
 * 2. Every chain is a shortest path on the grid, routed in octi's order
 *    (densest node first, growing outward), so it bends as often as its
 *    costs allow: hop 1 per station slot (diagonal 1.5), 135-degree bend
 *    1, 90-degree bend 1.5, each plus 1 so two cheap bends never stand in
 *    for one sharp one, and no 45-degree hairpins. A bend keeps MIN_RUN
 *    straight cells either side so its rounded corner fits.
 * 3. A routed chain claims its cells: later chains pay a large finite cost
 *    to cross it or its crossing diagonal, a smaller one to run within a
 *    bundle's width of it, and a small one to run where a horizontal
 *    chain's labels go (a label height above and below it). The Sava is a
 *    wall except for the chains that cross it.
 * 4. A deterministic local search moves one node at a time to a neighbouring
 *    cell, at most maxMove cells from its settled position, re-routes, and
 *    keeps the best move, until no move helps. Its objective is the path
 *    costs, a density spring per chain too short for its stations, the move
 *    penalty, the turns lines take at nodes and a large cost per chain the
 *    grid could not route.
 */

const DIRS: Array<[number, number]> = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
]
/** One grid cell in station slots, octi's unit of cost. */
const HOP = GRID / SPACING
const DIAGONAL = 1.5 * HOP
/** Bend cost by turn in 45-degree steps; 3 and 4 would be hairpins. */
const BEND = [0, 2, 2.5]
/** Straight cells needed before and after a bend for its corner arc. */
const MIN_RUN = 1
const RUNS = 2 * MIN_RUN + 2
const CROSS = 50
const NEAR = 2
const LABEL = 0.5
const MOVE = 0.5
const SPRING = 10
/** Station slot on a mostly vertical chain, whose labels stack beside it. */
const SLOT_VERTICAL = 28
/** Turns lines take at a node, by 45-degree steps. */
const NODE_TURN = [0, 1, 1.5, 20, 50]
const FAILED = 1000
/** A run beside a bend shorter than this many cells reads as a jog. */
const SHORT_RUN = 2
const JOG = 8
/** A terminus this close to the node before it crowds that node's bar. */
const TERMINAL_RUN = 3
/** Per bend in a chain the anchor structure draws as one straight leg. */
const STRAIGHT = 15
const PAD = 10

export interface RouterOptions {
  /** Radial warp exponent; 1 leaves the anchors as they are. */
  warp: number
  /** Cells a node may leave its settled position by. */
  maxMove: number
  /**
   * Settled positions to refine instead of the warped anchors, parallel to
   * net.nodes: a finished layout's nodes, so a new cost only nudges it.
   */
  start?: Array<Pt>
  /** Stretch the settled nodes so every chain holds its stop names at 1x. */
  labelFit?: boolean
  log?: (line: string) => void
}

interface Grid {
  x0: number
  y0: number
  w: number
  h: number
  /** Per directed hop (cell * 8 + dir), whether the Sava lies across it. */
  river: Uint8Array
}

interface Claims {
  /** Cells inside a routed path, or holding a skeleton node. */
  taken: Uint8Array
  /** Soft cost per cell: near another bundle, or in its label space. */
  soft: Float32Array
  /** Diagonal hops in use, cell * 8 + dir, both ways. */
  diagonal: Uint8Array
}

interface Routed {
  path: Array<Pt>
  cells: Array<number>
  cost: number
  failed: boolean
}

interface Job {
  from: Pt
  to: Pt
  river: boolean
  margin: number
  /**
   * How the route leaves from: on a diagonal (DIAGONAL_FIRST), along an
   * axis (AXIS_FIRST), or either way.
   */
  lead: "diagonal" | "axis" | null
}

const cheb = (a: Pt, b: Pt) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
const dirOf = (dx: number, dy: number) =>
  DIRS.findIndex(([x, y]) => x === Math.sign(dx) && y === Math.sign(dy))
const turnSteps = (a: number, b: number) =>
  Math.min((a - b + 8) % 8, (b - a + 8) % 8)

const CENTRE = "Trg bana Josipa Jelačića"

/** Union-find roots of nodes joined wherever same(a, b) holds on a chain. */
function classes(ctx: Context, same: (a: Pt, b: Pt) => boolean) {
  const root = ctx.anchor.map((_, i) => i)
  const find = (i: number): number =>
    root[i] === i ? i : (root[i] = find(root[i]))
  for (const c of ctx.net.chains) {
    const [a, b] = [ctx.nodeIndex.get(c.a) ?? 0, ctx.nodeIndex.get(c.b) ?? 0]
    if (same(ctx.anchor[a], ctx.anchor[b])) {
      root[find(a)] = find(b)
    }
  }
  return ctx.anchor.map((_, i) => find(i))
}

/**
 * The anchors warped radially around Jelačić, r' = R (r / R)^k with R the
 * furthest anchor, then snapped to the grid so that every chain the anchor
 * structure draws horizontal or vertical stays so: nodes joined by such
 * chains share one rounded row or column.
 */
function warpAnchors(ctx: Context, k: number): Array<Pt> {
  const hub = ctx.net.nodes.findIndex(
    (v) => ctx.net.stations[v].name === CENTRE
  )
  const c = ctx.anchor[Math.max(0, hub)]
  const far = Math.max(
    ...ctx.anchor.map((p) => Math.hypot(p.x - c.x, p.y - c.y))
  )
  const warped = ctx.anchor.map((p) => {
    const r = Math.hypot(p.x - c.x, p.y - c.y)
    const s = r === 0 ? 1 : (far * (r / far) ** k) / r
    return { x: c.x + (p.x - c.x) * s, y: c.y + (p.y - c.y) * s }
  })
  const snap = (cls: Array<number>, axis: "x" | "y") =>
    cls.map((root) => {
      const members = warped.filter((_, j) => cls[j] === root)
      return Math.round(
        members.reduce((sum, p) => sum + p[axis], 0) / members.length
      )
    })
  const xs = snap(
    classes(ctx, (a, b) => a.x === b.x),
    "x"
  )
  const ys = snap(
    classes(ctx, (a, b) => a.y === b.y),
    "y"
  )
  const out: Array<Pt> = []
  warped.forEach((_, i) => {
    const q = { x: xs[i], y: ys[i] }
    while (out.some((o) => o.x === q.x && o.y === q.y)) {
      q.x += Math.sign(ctx.anchor[i].x - c.x) || 1
    }
    out.push(q)
  })
  return out
}

/** The grid over the settled nodes, with the projected Sava as hop walls. */
function makeGrid(settled: Array<Pt>, sava: Array<Pt>): Grid {
  const xs = settled.map((p) => p.x)
  const ys = settled.map((p) => p.y)
  const x0 = Math.min(...xs) - PAD
  const y0 = Math.min(...ys) - PAD
  const w = Math.max(...xs) + PAD - x0 + 1
  const h = Math.max(...ys) + PAD - y0 + 1
  const river = new Uint8Array(w * h * 8)
  for (let i = 1; i < sava.length; i++) {
    const [a, b] = [sava[i - 1], sava[i]]
    for (
      let y = Math.floor(Math.min(a.y, b.y)) - 1;
      y <= Math.max(a.y, b.y) + 1;
      y++
    ) {
      for (
        let x = Math.floor(Math.min(a.x, b.x)) - 1;
        x <= Math.max(a.x, b.x) + 1;
        x++
      ) {
        if (x < x0 || y < y0 || x >= x0 + w || y >= y0 + h) {
          continue
        }
        DIRS.forEach(([dx, dy], d) => {
          if (segmentsTouch(a, b, { x, y }, { x: x + dx, y: y + dy })) {
            river[((y - y0) * w + (x - x0)) * 8 + d] = 1
          }
        })
      }
    }
  }
  return { x0, y0, w, h, river }
}

/** A binary min-heap of states keyed by cost. */
class Heap {
  keys: Array<number> = []
  vals: Array<number> = []

  push(k: number, v: number) {
    let i = this.keys.length
    this.keys.push(k)
    this.vals.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.keys[p] <= k) {
        break
      }
      this.keys[i] = this.keys[p]
      this.vals[i] = this.vals[p]
      i = p
    }
    this.keys[i] = k
    this.vals[i] = v
  }

  pop(): number {
    const top = this.vals[0]
    const k = this.keys.pop() ?? 0
    const v = this.vals.pop() ?? 0
    const n = this.keys.length
    if (n === 0) {
      return top
    }
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= n) {
        break
      }
      if (c + 1 < n && this.keys[c + 1] < this.keys[c]) {
        c++
      }
      if (this.keys[c] >= k) {
        break
      }
      this.keys[i] = this.keys[c]
      this.vals[i] = this.vals[c]
      i = c
    }
    this.keys[i] = k
    this.vals[i] = v
    return top
  }
}

const canBend = (run: number) => run === MIN_RUN || run === RUNS - 1
const nextRun = (run: number, bent: boolean) =>
  bent
    ? 1
    : run <= MIN_RUN
      ? Math.min(run + 1, MIN_RUN)
      : Math.min(run + 1, RUNS - 1)

/** A search window of the grid around a job's two ends. */
function windowOf(g: Grid, job: Job) {
  const x0 = Math.max(g.x0, Math.min(job.from.x, job.to.x) - job.margin)
  const y0 = Math.max(g.y0, Math.min(job.from.y, job.to.y) - job.margin)
  const x1 = Math.min(
    g.x0 + g.w - 1,
    Math.max(job.from.x, job.to.x) + job.margin
  )
  const y1 = Math.min(
    g.y0 + g.h - 1,
    Math.max(job.from.y, job.to.y) + job.margin
  )
  return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Cost of entering cell (x, y) by hop d from (px, py), or Infinity. */
function hopCost(
  g: Grid,
  cl: Claims,
  job: Job,
  px: number,
  py: number,
  d: number
) {
  const [dx, dy] = DIRS[d]
  const [x, y] = [px + dx, py + dy]
  const from = (py - g.y0) * g.w + (px - g.x0)
  const cell = (y - g.y0) * g.w + (x - g.x0)
  if (!job.river && g.river[from * 8 + d] === 1) {
    return Infinity
  }
  if (x === job.from.x && y === job.from.y) {
    return Infinity
  }
  let cost = dx !== 0 && dy !== 0 ? DIAGONAL : HOP
  if (dx !== 0 && dy !== 0) {
    const side = (py - g.y0) * g.w + (x - g.x0)
    if (cl.diagonal[side * 8 + dirOf(-dx, dy)] === 1) {
      cost += CROSS
    }
  }
  if (x === job.to.x && y === job.to.y) {
    return cost
  }
  if (cl.taken[cell] === 1) {
    cost += CROSS
  }
  const p = { x, y }
  if (cheb(p, job.from) > 2 && cheb(p, job.to) > 2) {
    cost += cl.soft[cell]
  }
  return cost
}

/** Octilinear lower bound on the cost from p to q. */
const remaining = (p: Pt, q: Pt) => {
  const [dx, dy] = [Math.abs(p.x - q.x), Math.abs(p.y - q.y)]
  return (
    HOP * (Math.max(dx, dy) - Math.min(dx, dy)) + DIAGONAL * Math.min(dx, dy)
  )
}

/** Cheapest octilinear path for a job, A* over (cell, direction, run). */
function search(g: Grid, cl: Claims, job: Job): Routed | null {
  const win = windowOf(g, job)
  const states = win.w * win.h * 8 * RUNS
  const best = new Float64Array(states).fill(Infinity)
  const prev = new Int32Array(states).fill(-1)
  const heap = new Heap()
  const state = (x: number, y: number, d: number, run: number) =>
    (((y - win.y0) * win.w + (x - win.x0)) * 8 + d) * RUNS + run
  const inside = (x: number, y: number) =>
    x >= win.x0 && y >= win.y0 && x < win.x0 + win.w && y < win.y0 + win.h
  const relax = (
    s: number,
    cost: number,
    x: number,
    y: number,
    from: number
  ) => {
    if (cost < best[s]) {
      best[s] = cost
      prev[s] = from
      heap.push(cost + remaining({ x, y }, job.to), s)
    }
  }
  DIRS.forEach(([dx, dy], d) => {
    const [x, y] = [job.from.x + dx, job.from.y + dy]
    const diagonal = dx !== 0 && dy !== 0
    if (
      inside(x, y) &&
      (job.lead === null || (job.lead === "diagonal") === diagonal)
    ) {
      const c = hopCost(g, cl, job, job.from.x, job.from.y, d)
      relax(state(x, y, d, MIN_RUN + 2), c, x, y, -2)
    }
  })
  while (heap.keys.length > 0) {
    const s = heap.pop()
    const run = s % RUNS
    const d = Math.floor(s / RUNS) % 8
    const cell = Math.floor(s / RUNS / 8)
    const [x, y] = [win.x0 + (cell % win.w), win.y0 + Math.floor(cell / win.w)]
    if (x === job.to.x && y === job.to.y) {
      return trace(win, prev, s, best[s], job)
    }
    for (const nd of [d, (d + 1) % 8, (d + 7) % 8, (d + 2) % 8, (d + 6) % 8]) {
      const bent = nd !== d
      if (bent && !canBend(run)) {
        continue
      }
      const [nx, ny] = [x + DIRS[nd][0], y + DIRS[nd][1]]
      if (!inside(nx, ny)) {
        continue
      }
      const nrun = nextRun(run, bent)
      if (nx === job.to.x && ny === job.to.y && nrun < MIN_RUN) {
        continue
      }
      const c = hopCost(g, cl, job, x, y, nd) + BEND[turnSteps(d, nd)]
      if (Number.isFinite(c)) {
        relax(state(nx, ny, nd, nrun), best[s] + c, nx, ny, s)
      }
    }
  }
  return null
}

/** The path a search found, as grid cells and as its corner vertices. */
function trace(
  win: { x0: number; y0: number; w: number },
  prev: Int32Array,
  end: number,
  cost: number,
  job: Job
): Routed {
  const cells: Array<Pt> = []
  for (let s = end; s >= 0; s = prev[s]) {
    const cell = Math.floor(s / RUNS / 8)
    cells.push({
      x: win.x0 + (cell % win.w),
      y: win.y0 + Math.floor(cell / win.w),
    })
  }
  cells.push(job.from)
  cells.reverse()
  const path = cells.filter((p, i) => {
    if (i === 0 || i === cells.length - 1) {
      return true
    }
    const [a, b] = [cells[i - 1], cells[i + 1]]
    return dirOf(p.x - a.x, p.y - a.y) !== dirOf(b.x - p.x, b.y - p.y)
  })
  return { path, cells, cost, failed: false }
}

function freshClaims(g: Grid, nodes: Array<Pt>): Claims {
  const taken = new Uint8Array(g.w * g.h)
  for (const p of nodes) {
    taken[(p.y - g.y0) * g.w + (p.x - g.x0)] = 1
  }
  return {
    taken,
    soft: new Float32Array(g.w * g.h),
    diagonal: new Uint8Array(g.w * g.h * 8),
  }
}

/** Mark a routed chain's cells, crossing diagonals, bundle and label space. */
function claim(
  g: Grid,
  cl: Claims,
  r: Routed,
  lines: number,
  labelled: boolean
) {
  const at = (x: number, y: number) =>
    x < g.x0 || y < g.y0 || x >= g.x0 + g.w || y >= g.y0 + g.h
      ? -1
      : (y - g.y0) * g.w + (x - g.x0)
  const reach = Math.ceil((bundleWidth(lines) / 2 + 12) / GRID)
  const near = new Set<number>()
  const cells: Array<Pt> = r.cells
  for (let i = 0; i < cells.length; i++) {
    const p = cells[i]
    const inner = i > 0 && i < cells.length - 1
    if (inner) {
      cl.taken[at(p.x, p.y)] = 1
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          near.add(at(p.x + dx, p.y + dy))
        }
      }
    }
    const q = cells.at(i + 1)
    if (q === undefined) {
      continue
    }
    const [dx, dy] = [q.x - p.x, q.y - p.y]
    if (dx !== 0 && dy !== 0) {
      cl.diagonal[at(q.x, p.y) * 8 + dirOf(-dx, dy)] = 1
      cl.diagonal[at(p.x, q.y) * 8 + dirOf(dx, -dy)] = 1
    }
    if (labelled && dy === 0 && inner) {
      for (const k of [at(p.x, p.y - 1), at(p.x, p.y + 1)]) {
        if (k >= 0) {
          cl.soft[k] += LABEL
        }
      }
    }
  }
  for (const k of near) {
    if (k >= 0) {
      cl.soft[k] += NEAR
    }
  }
}

/**
 * Chains in octi's order: from the node with the most lines outward,
 * each node's chains by line count, densest first.
 */
function routingOrder(ctx: Context): Array<number> {
  const { chains, nodes, stations } = ctx.net
  const start = nodes.reduce((b, v) =>
    stations[v].lines.length > stations[b].lines.length ? v : b
  )
  const order: Array<number> = []
  const seen = new Set([start])
  const queue = [start]
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi]
    const incident = chains
      .map((c, ci) => ({ c, ci }))
      .filter(({ c, ci }) => (c.a === v || c.b === v) && !order.includes(ci))
      .toSorted((p, q) => q.c.lines.length - p.c.lines.length)
    for (const { c, ci } of incident) {
      order.push(ci)
      const other = c.a === v ? c.b : c.a
      if (!seen.has(other)) {
        seen.add(other)
        queue.push(other)
      }
    }
  }
  return [
    ...order,
    ...chains.map((_, ci) => ci).filter((ci) => !order.includes(ci)),
  ]
}

interface Problem {
  ctx: Context
  grid: Grid
  settled: Array<Pt>
  maxMove: number
  order: Array<number>
  /** Per chain, whether it may cross the Sava. */
  bridge: Array<boolean>
}

interface Evaluation {
  total: number
  parts: Record<
    "paths" | "spring" | "move" | "turns" | "jogs" | "straight" | "failed",
    number
  >
  routes: Array<Routed>
}

function routeChain(
  pr: Problem,
  cl: Claims,
  pos: Array<Pt>,
  ci: number
): Routed {
  const c = pr.ctx.net.chains[ci]
  const [a, b] = [
    pos[pr.ctx.nodeIndex.get(c.a) ?? 0],
    pos[pr.ctx.nodeIndex.get(c.b) ?? 0],
  ]
  const name = (v: number) => pr.ctx.net.stations[v].name
  const [ab, ba] = [name(c.a) + ">" + name(c.b), name(c.b) + ">" + name(c.a)]
  const back =
    !DIAGONAL_FIRST.has(ab) &&
    !AXIS_FIRST.has(ab) &&
    (DIAGONAL_FIRST.has(ba) || AXIS_FIRST.has(ba))
  const key = back ? ba : ab
  const lead = DIAGONAL_FIRST.has(key)
    ? ("diagonal" as const)
    : AXIS_FIRST.has(key)
      ? ("axis" as const)
      : null
  const [from, to] = back ? [b, a] : [a, b]
  for (const margin of [6, 24]) {
    const job = { from, to, river: pr.bridge[ci], margin, lead }
    const r = search(pr.grid, cl, job)
    if (r !== null) {
      return back
        ? { ...r, path: r.path.toReversed(), cells: r.cells.toReversed() }
        : r
    }
  }
  return { path: [from, to], cells: [from, to], cost: FAILED, failed: true }
}

/** Station slots a route's length holds, against the stations it carries. */
function springOf(r: Routed, mids: number) {
  let [len, vertical] = [0, 0]
  for (let i = 1; i < r.path.length; i++) {
    const l =
      Math.hypot(r.path[i].x - r.path[i - 1].x, r.path[i].y - r.path[i - 1].y) *
      GRID
    len += l
    vertical += r.path[i].x === r.path[i - 1].x ? l : 0
  }
  const slot = vertical > len / 2 ? SLOT_VERTICAL : SPACING
  const k = Math.max(1, mids)
  const short = mids + 1 - len / slot
  return short > 0 ? (SPRING / (2 * k)) * short * short : 0
}

/**
 * Runs shorter than SHORT_RUN beside a bend, and termini nearer than
 * TERMINAL_RUN to the node before them, over every routed chain.
 */
function jogsOf(pr: Problem, routes: Array<Routed>) {
  const { chains } = pr.ctx.net
  const degree = new Map<number, number>()
  for (const c of chains) {
    for (const v of [c.a, c.b]) {
      degree.set(v, (degree.get(v) ?? 0) + 1)
    }
  }
  let n = 0
  routes.forEach(({ path }, ci) => {
    const c = chains[ci]
    const stub = degree.get(c.a) === 1 || degree.get(c.b) === 1
    if (stub && cheb(path[0], path.at(-1) ?? path[0]) < TERMINAL_RUN) {
      n++
    }
    if (path.length < 3) {
      return
    }
    for (let i = 1; i < path.length; i++) {
      n += cheb(path[i - 1], path[i]) < SHORT_RUN ? 1 : 0
    }
  })
  return n * JOG
}

/** Turn steps of every chain-to-chain move a line makes, once per pair. */
function turnsOf(pr: Problem, routes: Array<Routed>) {
  const seen = new Set<string>()
  let cost = 0
  for (const steps of pr.ctx.net.lineChains.values()) {
    for (let i = 1; i < steps.length; i++) {
      const [s, t] = [steps[i - 1], steps[i]]
      const key = [s.chain, s.forward, t.chain, t.forward].join(":")
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      const ps = s.forward
        ? routes[s.chain].path
        : routes[s.chain].path.toReversed()
      const pt = t.forward
        ? routes[t.chain].path
        : routes[t.chain].path.toReversed()
      const [a, b] = [ps.at(-2) ?? ps[0], ps.at(-1) ?? ps[0]]
      const [c, d] = [pt[0], pt[1] ?? pt[0]]
      const din = dirOf(b.x - a.x, b.y - a.y)
      const dout = dirOf(d.x - c.x, d.y - c.y)
      cost += din < 0 || dout < 0 ? 0 : NODE_TURN[turnSteps(din, dout)]
    }
  }
  return cost
}

function evaluate(pr: Problem, pos: Array<Pt>): Evaluation {
  const cl = freshClaims(pr.grid, pos)
  const routes: Array<Routed> = []
  for (const ci of pr.order) {
    const r = routeChain(pr, cl, pos, ci)
    const c = pr.ctx.net.chains[ci]
    claim(pr.grid, cl, r, c.lines.length, c.mids.length > 0)
    routes[ci] = r
  }
  const parts = {
    paths: routes.reduce((s, r) => s + (r.failed ? 0 : r.cost), 0),
    spring: routes.reduce(
      (s, r, ci) => s + springOf(r, pr.ctx.net.chains[ci].mids.length),
      0
    ),
    move: pos.reduce((s, p, i) => s + MOVE * cheb(p, pr.settled[i]), 0),
    turns: turnsOf(pr, routes),
    jogs: jogsOf(pr, routes),
    straight: routes.reduce(
      (sum, r, ci) =>
        pr.ctx.anchorDirs[ci].length === 1
          ? sum + (r.path.length - 2) * STRAIGHT
          : sum,
      0
    ),
    failed: routes.filter((r) => r.failed).length * FAILED,
  }
  const total = Object.values(parts).reduce((a, b) => a + b, 0)
  return { total, parts, routes }
}

/** Best single-node moves, sweep after sweep, until none improves. */
function localSearch(pr: Problem, log: (line: string) => void) {
  const pos = pr.settled.map((p) => ({ ...p }))
  let cur = evaluate(pr, pos)
  log(`settled: ${fmt(cur)}`)
  for (let sweep = 1; sweep <= 40; sweep++) {
    let moved = 0
    for (let i = 0; i < pos.length; i++) {
      let best: { p: Pt; e: Evaluation } | null = null
      for (const [dx, dy] of DIRS) {
        const p = { x: pos[i].x + dx, y: pos[i].y + dy }
        if (
          cheb(p, pr.settled[i]) > pr.maxMove ||
          pos.some((q) => q.x === p.x && q.y === p.y)
        ) {
          continue
        }
        const old = pos[i]
        pos[i] = p
        const e = evaluate(pr, pos)
        pos[i] = old
        if (e.total < (best?.e.total ?? cur.total) - 1e-6) {
          best = { p, e }
        }
      }
      if (best !== null) {
        pos[i] = best.p
        cur = best.e
        moved++
      }
    }
    log(`sweep ${sweep}: ${moved} moves, ${fmt(cur)}`)
    if (moved === 0) {
      break
    }
  }
  return { pos, cur }
}

const fmt = (e: Evaluation) =>
  `total=${e.total.toFixed(1)} ` +
  Object.entries(e.parts)
    .map(([k, v]) => `${k}=${v.toFixed(1)}`)
    .join(" ")

/** The Sava (km, west to east) carried into the warped grid by the nodes. */
function projectSava(ctx: Context, settled: Array<Pt>, sava: Array<Pt>) {
  const real = ctx.net.nodes.map((v) => ({
    x: ctx.net.stations[v].gx,
    y: ctx.net.stations[v].gy,
  }))
  const { forward } = stopWarps(real, settled)
  return sava.map((p) => forward(p))
}

/** The grid-routed layout: settled nodes, routed chains, local search. */
export function routeLayout(
  ctx: Context,
  sava: Array<Pt>,
  opts: RouterOptions
): State {
  const log = opts.log ?? (() => {})
  const placed = opts.start ?? warpAnchors(ctx, opts.warp)
  const settled = opts.labelFit === true ? stretch(ctx, placed) : placed
  const river = projectSava(ctx, settled, sava)
  const yAt = (x: number) => {
    const i = river.findIndex((p) => p.x >= x)
    const [a, b] = i <= 0 ? [river[0], river[0]] : [river[i - 1], river[i]]
    return a.y + ((x - a.x) / (b.x - a.x || 1)) * (b.y - a.y)
  }
  const wrongBank = ctx.net.nodes.map(
    (v, i) => ctx.south[v] !== settled[i].y > yAt(settled[i].x)
  )
  const node = (v: number) => ctx.nodeIndex.get(v) ?? 0
  const pr: Problem = {
    ctx,
    grid: makeGrid(settled, river),
    settled,
    maxMove: opts.maxMove,
    order: routingOrder(ctx),
    bridge: ctx.net.chains.map(
      (c) =>
        ctx.south[c.a] !== ctx.south[c.b] ||
        wrongBank[node(c.a)] ||
        wrongBank[node(c.b)]
    ),
  }
  log(
    `warp k=${opts.warp}, grid ${pr.grid.w}x${pr.grid.h}, ${wrongBank.filter(Boolean).length} nodes on the wrong bank of the projected Sava`
  )
  const { pos, cur } = localSearch(pr, log)
  const s: State = {
    x: Int32Array.from(pos, (p) => p.x),
    y: Int32Array.from(pos, (p) => p.y),
    bend: ctx.net.chains.map(() => 0),
    river: [0, 0, 0],
    paths: cur.routes.map((r) => r.path),
  }
  s.river = fitRiver(ctx, s)
  return s
}
