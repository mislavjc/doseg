import type { Corridor, Skeleton, SkeletonStop } from "./skeleton"

/**
 * Turns the hand-made skeleton (data/tramvaji-u-pokretu/kostur.json) into
 * ribbons. One unit is the pitch of two neighbouring ribbons; x grows east,
 * y grows south. A corridor is a straight axis whose lanes lie one unit
 * apart, so ribbons in a bundle are parallel by construction and a line is
 * nothing but the corridors it takes and the radius of each turn.
 */

export interface Point {
  x: number
  y: number
}

/** A sample of a ribbon's middle: place, unit normal (to its right-hand side
 *  when y points down) and distance from the start of the line. */
export interface Sample extends Point {
  nx: number
  ny: number
  s: number
}

export interface Ribbon {
  broj: string
  samples: Array<Sample>
  length: number
}

export interface Mark {
  stop: string
  corridor: string
  hub: boolean
  name: NonNullable<SkeletonStop["name"]>
  dots: Array<Point & { broj: string; s: number }>
}

interface Crossing extends Point {
  /** The line on top and the distance along it, then the one below. */
  over: string
  overS: number
  under: string
  underS: number
}

/** A stretch of one ribbon that is painted in one go. */
export interface Piece {
  broj: string
  from: number
  to: number
}

export interface TramMap {
  river: Array<Sample>
  ribbons: Record<string, Ribbon>
  marks: Array<Mark>
  crossings: Array<Crossing>
  /** Bottom to top. */
  pieces: Array<Piece>
}

interface Axis extends Point {
  dx: number
  dy: number
}

const SQRT_HALF = Math.SQRT1_2
const ARC_STEP = Math.PI / 60

function laneAxis(corridor: Corridor, broj: string): Axis {
  const lane = corridor.lanes[broj]
  if (lane === undefined) {
    throw new Error(`Line ${broj} has no lane here`)
  }
  if (corridor.diag) {
    const [x, y] = corridor.diag
    // The next lane lies to the south-west.
    return {
      x: x - lane * SQRT_HALF,
      y: y + lane * SQRT_HALF,
      dx: SQRT_HALF,
      dy: SQRT_HALF,
    }
  }
  return corridor.y === undefined
    ? { x: (corridor.x ?? 0) + lane, y: 0, dx: 0, dy: 1 }
    : { x: 0, y: corridor.y + lane, dx: 1, dy: 0 }
}

function pointAt(axis: Axis, at: number): Point {
  if (axis.dy === 0) {
    return { x: at, y: axis.y }
  }
  return axis.dx === 0
    ? { x: axis.x, y: at }
    : { x: at, y: axis.y + (at - axis.x) }
}

function meet(a: Axis, b: Axis): Point {
  const det = a.dx * b.dy - a.dy * b.dx
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det
  return { x: a.x + a.dx * t, y: a.y + a.dy * t }
}

function towards(a: Point, b: Point): Point {
  const d = Math.hypot(b.x - a.x, b.y - a.y)
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d }
}

/** Samples a polyline whose corners are rounded with the given radii. */
function round(corners: Array<Point>, radii: Array<number>): Array<Sample> {
  const out: Array<Sample> = []
  const push = (x: number, y: number, d: Point) => {
    const last = out.at(-1)
    const step = last ? Math.hypot(x - last.x, y - last.y) : 0
    if (last && step < 1e-6) {
      return
    }
    out.push({ x, y, nx: -d.y, ny: d.x, s: (last?.s ?? 0) + step })
  }
  const first = towards(corners[0], corners[1])
  push(corners[0].x, corners[0].y, first)
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, p, b] = [corners[i - 1], corners[i], corners[i + 1]]
    const [u, v] = [towards(a, p), towards(p, b)]
    const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)
    const r = radii[i - 1]
    const cut = r * Math.tan(Math.abs(turn) / 2)
    const room = Math.min(
      Math.hypot(p.x - a.x, p.y - a.y),
      Math.hypot(b.x - p.x, b.y - p.y)
    )
    if (cut > room + 1e-6) {
      throw new Error(`No room for radius ${r} at ${p.x}, ${p.y}`)
    }
    const side = Math.sign(turn)
    const from = { x: p.x - u.x * cut, y: p.y - u.y * cut }
    const middle = { x: from.x - u.y * r * side, y: from.y + u.x * r * side }
    const steps = Math.ceil(Math.abs(turn) / ARC_STEP)
    for (let k = 0; k <= steps; k++) {
      const angle = (turn * k) / steps
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      const d = { x: u.x * cos - u.y * sin, y: u.x * sin + u.y * cos }
      push(middle.x + d.y * r * side, middle.y - d.x * r * side, d)
    }
  }
  const end = corners[corners.length - 1]
  push(end.x, end.y, towards(corners[corners.length - 2], end))
  return out
}

function buildRibbon(skeleton: Skeleton, broj: string): Ribbon {
  const { start, end, path } = skeleton.lines[broj]
  const legs = path.map((leg) =>
    typeof leg === "string" ? { to: leg, r: 0 } : leg
  )
  const axes = legs.map(({ to }) => laneAxis(skeleton.corridors[to], broj))
  const corners = [
    pointAt(axes[0], start),
    ...axes.slice(1).map((axis, i) => meet(axes[i], axis)),
    pointAt(axes[axes.length - 1], end),
  ]
  const samples = round(
    corners,
    legs.slice(1).map(({ r }) => r)
  )
  return { broj, samples, length: samples[samples.length - 1].s }
}

/** Place and normal at distance `s`, for anything that rides on the ribbon. */
export function sampleAt({ samples }: Ribbon, s: number): Sample {
  let lo = 0
  let hi = samples.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (samples[mid].s <= s) {
      lo = mid
    } else {
      hi = mid
    }
  }
  const [a, b] = [samples[lo], samples[hi]]
  const t = Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s)))
  const nx = a.nx + (b.nx - a.nx) * t
  const ny = a.ny + (b.ny - a.ny) * t
  const n = Math.hypot(nx, ny)
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: nx / n,
    ny: ny / n,
    s,
  }
}

function nearestS({ broj, samples }: Ribbon, p: Point, stop: string): number {
  let best = Infinity
  let at = 0
  for (let i = 1; i < samples.length; i++) {
    const [a, b] = [samples[i - 1], samples[i]]
    const len = b.s - a.s
    const t = Math.min(
      1,
      Math.max(
        0,
        ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len ** 2
      )
    )
    const d = Math.hypot(
      a.x + (b.x - a.x) * t - p.x,
      a.y + (b.y - a.y) * t - p.y
    )
    if (d < best) {
      best = d
      at = a.s + len * t
    }
  }
  if (best > 0.02) {
    throw new Error(`${stop} is ${best} off line ${broj}`)
  }
  return at
}

function buildMarks(
  skeleton: Skeleton,
  ribbons: Record<string, Ribbon>
): Array<Mark> {
  return Object.entries(skeleton.corridors).flatMap(([corridor, whole]) =>
    whole.stops.map(({ stop, at, lines, hub, name, lanes }) => {
      const c: Corridor = lanes
        ? { ...whole, lanes: Object.assign({}, whole.lanes, lanes) }
        : whole
      const first = pointAt(laneAxis(c, lines[0]), at)
      return {
        stop,
        corridor,
        hub: hub ?? false,
        name: name ?? "none",
        dots: lines.map((broj) => {
          const axis = laneAxis(c, broj)
          // Across a diagonal bundle the dots step at a right angle.
          const across = c.diag ? c.lanes[broj] - c.lanes[lines[0]] : 0
          const p = c.diag
            ? {
                x: first.x - across * SQRT_HALF,
                y: first.y + across * SQRT_HALF,
              }
            : pointAt(axis, at)
          return { x: p.x, y: p.y, broj, s: nearestS(ribbons[broj], p, stop) }
        }),
      }
    })
  )
}

function crossingsOf(a: Ribbon, b: Ribbon) {
  const found: Array<Point & { a: number; b: number; ta: Point; tb: Point }> =
    []
  for (let i = 1; i < a.samples.length; i++) {
    const [p, q] = [a.samples[i - 1], a.samples[i]]
    for (let j = 1; j < b.samples.length; j++) {
      const [m, n] = [b.samples[j - 1], b.samples[j]]
      const [ux, uy, vx, vy] = [q.x - p.x, q.y - p.y, n.x - m.x, n.y - m.y]
      const det = ux * vy - uy * vx
      if (Math.abs(det) < 1e-9) {
        continue
      }
      const t = ((m.x - p.x) * vy - (m.y - p.y) * vx) / det
      const w = ((m.x - p.x) * uy - (m.y - p.y) * ux) / det
      if (t >= 0 && t < 1 && w >= 0 && w < 1) {
        found.push({
          x: p.x + ux * t,
          y: p.y + uy * t,
          a: p.s + (q.s - p.s) * t,
          b: m.s + (n.s - m.s) * w,
          ta: { x: ux / (q.s - p.s), y: uy / (q.s - p.s) },
          tb: { x: vx / (n.s - m.s), y: vy / (n.s - m.s) },
        })
      }
    }
  }
  return found
}

/** Turning ribbons sweep over straight ones, and north-south over east-west. */
function height(t: Point, order: number): number {
  const slant = Math.min(Math.abs(t.x), Math.abs(t.y))
  return (slant > 0.05 ? 2 + slant : Math.abs(t.y)) + order / 1000
}

function buildCrossings(ribbons: Record<string, Ribbon>): Array<Crossing> {
  const all = Object.values(ribbons)
  return all.flatMap((a, i) =>
    all.slice(i + 1).flatMap((b, j) =>
      crossingsOf(a, b).map((c): Crossing => {
        const aOver = height(c.ta, i) > height(c.tb, i + 1 + j)
        const [over, overS, under, underS] = aOver
          ? [a.broj, c.a, b.broj, c.b]
          : [b.broj, c.b, a.broj, c.a]
        return { x: c.x, y: c.y, over, overS, under, underS }
      })
    )
  )
}

/** Cuts a ribbon only where it changes from passing over to passing under, and
 *  sorts the pieces so that each crossing is painted in its own order. */
function buildPieces(
  ribbons: Record<string, Ribbon>,
  crossings: Array<Crossing>
): Array<Piece> {
  const pieces: Array<Piece & { above: Array<number> }> = []
  const pieceOf = new Map<string, number>()
  for (const { broj, length } of Object.values(ribbons)) {
    const on = crossings
      .flatMap((c, i) =>
        c.over === broj
          ? [{ i, s: c.overS, over: true }]
          : c.under === broj
            ? [{ i, s: c.underS, over: false }]
            : []
      )
      .toSorted((a, b) => a.s - b.s)
    let piece = { broj, from: 0, to: length, above: [] }
    pieces.push(piece)
    on.forEach(({ i, s, over }, k) => {
      if (k > 0 && on[k - 1].over !== over) {
        const cut = (on[k - 1].s + s) / 2
        piece.to = cut
        piece = { broj, from: cut, to: length, above: [] }
        pieces.push(piece)
      }
      pieceOf.set(`${broj}:${i}`, pieces.length - 1)
    })
  }
  const below = pieces.map(() => 0)
  crossings.forEach((c, i) => {
    const over = pieceOf.get(`${c.over}:${i}`)
    const under = pieceOf.get(`${c.under}:${i}`)
    if (over !== undefined && under !== undefined) {
      pieces[under].above.push(over)
      below[over]++
    }
  })
  const ready = pieces.flatMap((_, i) => (below[i] === 0 ? [i] : []))
  const sorted: Array<Piece> = []
  for (let i = ready.shift(); i !== undefined; i = ready.shift()) {
    const { above, ...piece } = pieces[i]
    sorted.push(piece)
    for (const next of above) {
      if (--below[next] === 0) {
        ready.push(next)
      }
    }
  }
  if (sorted.length < pieces.length) {
    throw new Error("Ribbons pass over one another in a ring")
  }
  return sorted
}

/** The Sava as one smooth curve through its points (Catmull-Rom). */
function buildRiver(points: Array<[number, number]>): Array<Sample> {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))]
  const places = points.slice(1).flatMap((_, i) =>
    Array.from({ length: 24 }, (__, step): Point => {
      const t = step / 24
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
      const on = (axis: 0 | 1) =>
        (2 * b[axis] +
          (c[axis] - a[axis]) * t +
          (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
          (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3) /
        2
      return { x: on(0), y: on(1) }
    })
  )
  return places.slice(1).map((p, i) => {
    const d = towards(places[i], p)
    return { x: p.x, y: p.y, nx: -d.y, ny: d.x, s: i }
  })
}

export function buildTramMap(skeleton: Skeleton): TramMap {
  const ribbons = Object.fromEntries(
    Object.keys(skeleton.lines).map((broj) => [
      broj,
      buildRibbon(skeleton, broj),
    ])
  )
  const crossings = buildCrossings(ribbons)
  return {
    river: buildRiver(skeleton.sava),
    ribbons,
    marks: buildMarks(skeleton, ribbons),
    crossings,
    pieces: buildPieces(ribbons, crossings),
  }
}
