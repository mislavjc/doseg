/**
 * Hard schematisation for the map's ground (DOSE-16 pass 11): a free line
 * (a river, a railway, a kvart boundary) becomes a few long 0, 45 and 90
 * degree runs between fixed ends. The line is simplified hard, its kept
 * vertices snapped to the grid, and each pair joined Beck-style by one
 * straight and one diagonal run, whichever order follows the source more
 * closely. Collinear runs merge and short steps fold away, so no run is
 * shorter than minRun except where an end leaves no choice.
 */

import type { Pt } from "./geometry"
import { simplify } from "./octilinear"

export interface Schematic {
  /** Grid pitch, map units. */
  grid: number
  /** Douglas-Peucker tolerance to start from, map units. */
  tol: number
  /** At most this many kept vertices between the ends. */
  inner: number
  /** Shortest run worth keeping, map units. */
  minRun: number
}

const snapPt = (p: Pt, g: number): Pt => ({
  x: Math.round(p.x / g) * g,
  y: Math.round(p.y / g) * g,
})

/** Distance from p to the segment a-b. */
export function toSeg(p: Pt, a: Pt, b: Pt) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = dx * dx + dy * dy || 1
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)
  )
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

const offPath = (src: Array<Pt>, path: Array<Pt>) =>
  src.reduce(
    (sum, p) =>
      sum + Math.min(...path.slice(1).map((b, i) => toSeg(p, path[i], b))),
    0
  )

/** The two octilinear ways from p to q: straight then diagonal, or the reverse. */
function joins(p: Pt, q: Pt): Array<Array<Pt>> {
  const [dx, dy] = [q.x - p.x, q.y - p.y]
  const d = Math.min(Math.abs(dx), Math.abs(dy))
  const diag = { x: Math.sign(dx) * d, y: Math.sign(dy) * d }
  return [
    [p, { x: q.x - diag.x, y: q.y - diag.y }, q],
    [p, { x: p.x + diag.x, y: p.y + diag.y }, q],
  ]
}

const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)

/** Vertices without repeats and without points in the middle of a straight run. */
function tidy(v: Array<Pt>) {
  const out: Array<Pt> = []
  for (const p of v) {
    if (out.length > 0 && dist(out[out.length - 1], p) < 1e-6) {
      continue
    }
    const [a, b] = [out[out.length - 2], out[out.length - 1]]
    if (
      a !== undefined &&
      b !== undefined &&
      Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 1e-6
    ) {
      out[out.length - 1] = p
      continue
    }
    out.push(p)
  }
  return out
}

/** Join kept vertices, each pair the way that follows the source best. */
function joinAll(keep: Array<Pt>, src: Array<Pt>) {
  const v: Array<Pt> = [keep[0]]
  keep.slice(1).forEach((q, i) => {
    const p = keep[i]
    const pad = dist(p, q) / 4
    const near = src.filter(
      (s) =>
        s.x >= Math.min(p.x, q.x) - pad &&
        s.x <= Math.max(p.x, q.x) + pad &&
        s.y >= Math.min(p.y, q.y) - pad &&
        s.y <= Math.max(p.y, q.y) + pad
    )
    const [a, b] = joins(p, q)
    v.push(...(offPath(near, a) <= offPath(near, b) ? a : b).slice(1))
  })
  return tidy(v)
}

/** The interior vertex index of the shortest inner run under minRun, or -1. */
function shortest(v: Array<Pt>, minRun: number) {
  let at = -1
  let len = minRun
  for (let i = 1; i < v.length - 2; i++) {
    const l = dist(v[i], v[i + 1])
    if (l < len) {
      ;[at, len] = [i, l]
    }
  }
  return at
}

/**
 * A line from a to b (the ends kept exactly, on the grid) as few long
 * octilinear runs following src.
 */
export function schematise(src: Array<Pt>, o: Schematic): Array<Pt> {
  const [a, b] = [snapPt(src[0], o.grid), snapPt(src[src.length - 1], o.grid)]
  let tol = o.tol
  let inner = simplify(src, tol).slice(1, -1)
  while (inner.length > o.inner) {
    tol *= 1.5
    inner = simplify(src, tol).slice(1, -1)
  }
  let keep = [a, ...inner.map((p) => snapPt(p, o.grid)), b]
  let v = joinAll(keep, src)
  for (let round = 0; round < 20; round++) {
    const i = shortest(v, o.minRun)
    if (i < 0) {
      break
    }
    const [p, q] = [v[i], v[i + 1]]
    const last = keep.length - 1
    const drop = keep.findIndex(
      (k, j) => j > 0 && j < last && (dist(k, p) < 1e-6 || dist(k, q) < 1e-6)
    )
    if (drop < 0) {
      v = tidy([
        ...v.slice(0, i),
        ...joins(v[i - 1], v[i + 2])[0].slice(1, -1),
        ...v.slice(i + 2),
      ])
      break
    }
    keep = keep.filter((_, j) => j !== drop)
    v = joinAll(keep, src)
  }
  return v
}

const cls = (a: Pt, b: Pt) =>
  ((Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) % 4) + 4) % 4

/** Where two infinite lines through a-b and c-d meet, or null when parallel. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const [r, s] = [
    { x: b.x - a.x, y: b.y - a.y },
    { x: d.x - c.x, y: d.y - c.y },
  ]
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) < 1e-9) {
    return null
  }
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den
  return { x: a.x + t * r.x, y: a.y + t * r.y }
}

/**
 * Move each run that lies along a tram segment (parallel, overlapping, and
 * closer than gap) away from it, so the line only meets trams where it
 * crosses them. Neighbouring runs stretch to keep every corner octilinear.
 */
export function clearOf(
  line: Array<Pt>,
  trams: Array<[Pt, Pt]>,
  gap: number,
  grid: number
): Array<Pt> {
  const v = line.map((p) => ({ ...p }))
  for (let pass = 0; pass < 4; pass++) {
    let moved = false
    for (let i = 0; i < v.length - 1; i++) {
      const [a, b] = [v[i], v[i + 1]]
      const len = dist(a, b)
      if (len < 1e-6) {
        continue
      }
      const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
      const n = { x: -u.y, y: u.x }
      const c = cls(a, b)
      const sides = trams.flatMap(([p, q]) => {
        if (dist(p, q) < 1e-6 || cls(p, q) !== c) {
          return []
        }
        const along = [p, q].map((t) => (t.x - a.x) * u.x + (t.y - a.y) * u.y)
        const overlap =
          Math.min(len, Math.max(...along)) - Math.max(0, Math.min(...along))
        const off = (p.x - a.x) * n.x + (p.y - a.y) * n.y
        return overlap > grid && Math.abs(off) < 4 * gap ? [off] : []
      })
      if (!sides.some((o) => Math.abs(o) < gap)) {
        continue
      }
      const down = Math.min(...sides) - gap
      const up = Math.max(...sides) + gap
      const shift = Math.abs(down) <= Math.abs(up) ? down : up
      const step = Math.sign(shift) * Math.ceil(Math.abs(shift) / grid) * grid
      const [a2, b2] = [
        { x: a.x + n.x * step, y: a.y + n.y * step },
        { x: b.x + n.x * step, y: b.y + n.y * step },
      ]
      v[i] = i === 0 ? a2 : (meet(v[i - 1], a, a2, b2) ?? a2)
      v[i + 1] = i + 1 === v.length - 1 ? b2 : (meet(b2, a2, b, v[i + 2]) ?? b2)
      moved = true
    }
    if (!moved) {
      break
    }
  }
  return v
}
