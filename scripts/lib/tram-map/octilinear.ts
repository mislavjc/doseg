import type { Pt } from "./geometry"

/**
 * Schematising free geometry (streets, water, parks) into the map's own
 * language: every edge snapped to one of the four octilinear directions on
 * the drawing grid, then drawn with rounded corners like the tram lines.
 */

/** a*x + b*y = o for each direction class: horizontal, falling, vertical, rising. */
const NORMAL: Array<[number, number]> = [
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
]

interface Line {
  c: number
  o: number
  /** Length of source geometry behind it, the weight when lines merge. */
  len: number
  /** The source direction, to catch runs the snapping turned around. */
  dx: number
  dy: number
}

const snap = (v: number, g: number) => Math.round(v / g) * g

function meet(a: Line, b: Line): Pt {
  const [a1, b1] = NORMAL[a.c]
  const [a2, b2] = NORMAL[b.c]
  const det = a1 * b2 - a2 * b1
  return {
    x: (a.o * b2 - b.o * b1) / det,
    y: (a1 * b.o - a2 * a.o) / det,
  }
}

function merge(a: Line, b: Line, g: number): Line {
  const len = a.len + b.len
  return {
    c: a.c,
    o: snap((a.o * a.len + b.o * b.len) / len, g),
    len,
    dx: a.dx + b.dx,
    dy: a.dy + b.dy,
  }
}

/** Fold neighbouring runs of one direction together, the ring seam included. */
function fold(lines: Array<Line>, closed: boolean, g: number): Array<Line> {
  const out: Array<Line> = []
  for (const l of lines) {
    const last = out.at(-1)
    if (last?.c === l.c) {
      out[out.length - 1] = merge(last, l, g)
    } else {
      out.push(l)
    }
  }
  const last = out.at(-1)
  if (closed && out.length > 1 && last && out[0].c === last.c) {
    out[0] = merge(last, out[0], g)
    out.pop()
  }
  return out
}

function linesOf(pts: Array<Pt>, closed: boolean, g: number): Array<Line> {
  const lines: Array<Line> = []
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const [a, b] = [pts[i], pts[(i + 1) % pts.length]]
    const [dx, dy] = [b.x - a.x, b.y - a.y]
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) {
      continue
    }
    const c = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 4) + 4) % 4
    const [na, nb] = NORMAL[c]
    const o = snap((na * (a.x + b.x)) / 2 + (nb * (a.y + b.y)) / 2, g)
    lines.push({ c, o, len, dx, dy })
  }
  return fold(lines, closed, g)
}

/** The point on a snapped line nearest p, moved onto the grid along it. */
function endOn(line: Line, p: Pt, g: number): Pt {
  const [a, b] = NORMAL[line.c]
  const k = (a * p.x + b * p.y - line.o) / (a * a + b * b)
  const q = { x: p.x - k * a, y: p.y - k * b }
  if (line.c === 0) {
    return { x: snap(q.x, g), y: line.o }
  }
  if (line.c === 2) {
    return { x: line.o, y: snap(q.y, g) }
  }
  const x = snap(q.x, g)
  return { x, y: line.c === 1 ? x - line.o : line.o - x }
}

function vertices(lines: Array<Line>, ends: [Pt, Pt] | null, g: number) {
  const n = lines.length
  const inner = (i: number) => meet(lines[i], lines[(i + 1) % n])
  if (ends === null) {
    return lines.map((_, i) => inner((i + n - 1) % n))
  }
  return [
    endOn(lines[0], ends[0], g),
    ...lines.slice(1).map((_, i) => inner(i)),
    endOn(lines[n - 1], ends[1], g),
  ]
}

/** Index of a run drawn against its source direction (or empty), or -1. */
function reversed(lines: Array<Line>, v: Array<Pt>, closed: boolean): number {
  return lines.findIndex((l, i) => {
    const [a, b] = [v[i], v[closed ? (i + 1) % v.length : i + 1]]
    return (b.x - a.x) * l.dx + (b.y - a.y) * l.dy <= 0
  })
}

/**
 * Snap a polyline or ring to octilinear runs on a grid of g. Each source
 * edge picks its nearest direction; consecutive edges of one direction merge
 * into one run at their length-weighted offset, snapped to the grid, and
 * runs meet at their intersections. A run the snapping turned backwards is
 * dropped and its neighbours meet instead. Returns null when too little is
 * left (a ring needs three runs).
 */
export function octilinear(
  pts: Array<Pt>,
  closed: boolean,
  g: number
): Array<Pt> | null {
  let lines = linesOf(pts, closed, g)
  const ends: [Pt, Pt] | null = closed ? null : [pts[0], pts.at(-1) ?? pts[0]]
  while (lines.length >= (closed ? 3 : 1)) {
    const v = vertices(lines, ends, g)
    const bad = reversed(lines, v, closed)
    if (bad < 0) {
      return v
    }
    lines = fold(
      lines.filter((_, i) => i !== bad),
      closed,
      g
    )
  }
  return null
}

export type Seg =
  | { kind: "L"; a: Pt; b: Pt }
  | { kind: "A"; a: Pt; b: Pt; r: number; sweep: 0 | 1 }

interface Corner {
  a: Pt
  b: Pt
  r: number
  sweep: 0 | 1
}

function corner(q: Pt, p: Pt, s: Pt, r: number): Corner | null {
  const [d1, d2] = [
    Math.hypot(p.x - q.x, p.y - q.y),
    Math.hypot(s.x - p.x, s.y - p.y),
  ]
  const u1 = { x: (p.x - q.x) / d1, y: (p.y - q.y) / d1 }
  const u2 = { x: (s.x - p.x) / d2, y: (s.y - p.y) / d2 }
  const turn = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y)))
  if (turn < 1e-3) {
    return null
  }
  const tan = Math.tan(turn / 2)
  const t = Math.min(r * tan, d1 / 2, d2 / 2)
  return {
    a: { x: p.x - u1.x * t, y: p.y - u1.y * t },
    b: { x: p.x + u2.x * t, y: p.y + u2.y * t },
    r: t / tan,
    sweep: u1.x * u2.y - u1.y * u2.x > 0 ? 1 : 0,
  }
}

/**
 * Straight runs and corner arcs of radius up to r through the vertices, each
 * corner cut back at most half of either neighbouring run.
 */
export function rounded(v: Array<Pt>, r: number, closed: boolean): Array<Seg> {
  const n = v.length
  const cuts = v.map((p, i) =>
    !closed && (i === 0 || i === n - 1)
      ? null
      : corner(v[(i + n - 1) % n], p, v[(i + 1) % n], r)
  )
  const segs: Array<Seg> = []
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n
    const c = cuts[j]
    segs.push({ kind: "L", a: cuts[i]?.b ?? v[i], b: c?.a ?? v[j] })
    if (c) {
      segs.push({ kind: "A", ...c })
    }
  }
  return segs
}

const num = (v: number) => String(Math.round(v * 10) / 10)

/** Segments as SVG path data; a gap between segments starts a new subpath. */
export function segPath(segs: Array<Seg>, close = false): string {
  let out = ""
  let at: Pt | null = null
  for (const s of segs) {
    if (at === null || Math.hypot(at.x - s.a.x, at.y - s.a.y) > 0.05) {
      out += `M${num(s.a.x)} ${num(s.a.y)}`
    }
    out +=
      s.kind === "L"
        ? `L${num(s.b.x)} ${num(s.b.y)}`
        : `A${num(s.r)} ${num(s.r)} 0 0 ${s.sweep} ${num(s.b.x)} ${num(s.b.y)}`
    at = s.b
  }
  return close && out !== "" ? `${out}Z` : out
}

function perp(p: Pt, a: Pt, b: Pt) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  return (
    Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / (Math.hypot(dx, dy) || 1)
  )
}

/** Douglas-Peucker. */
export function simplify(pts: Array<Pt>, tol: number): Array<Pt> {
  if (pts.length < 3) {
    return pts
  }
  let [idx, max] = [0, 0]
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perp(pts[i], pts[0], pts.at(-1) ?? pts[0])
    if (d > max) {
      ;[idx, max] = [i, d]
    }
  }
  return max <= tol
    ? [pts[0], pts.at(-1) ?? pts[0]]
    : [
        ...simplify(pts.slice(0, idx + 1), tol).slice(0, -1),
        ...simplify(pts.slice(idx), tol),
      ]
}
