import type { Corridor, NameSide, Skeleton } from "./skeleton"

/**
 * Turns the hand-made skeleton (data/tramvaji-u-pokretu/kostur.json) into
 * tracks. x grows east, y grows south. A corridor is a street: a straight axis
 * that every line on it shares, so a line is nothing but the corridors it
 * takes, with a round turn from each into the next.
 */

export interface Point {
  x: number
  y: number
}

/** A point of a track: place, unit normal (to its right-hand side when y
 *  points down) and distance from the start of the line. */
export interface Sample extends Point {
  nx: number
  ny: number
  s: number
}

/** The part of a track that lies on one street. */
interface Leg {
  corridor: string
  /** Ends in the middle of the turn into the next street. */
  to: number
}

export interface Track {
  broj: string
  samples: Array<Sample>
  legs: Array<Leg>
  length: number
}

/** A stop on one street. */
export interface Mark extends Sample {
  stop: string
  corridor: string
  hub: boolean
  name: NameSide
  lines: Array<{ broj: string; s: number }>
}

export interface TramMap {
  tracks: Record<string, Track>
  marks: Array<Mark>
}

interface Axis extends Point {
  dx: number
  dy: number
}

const ARC_STEP = Math.PI / 24
const RADIUS = 3.4
/** The turns into Avenija Dubrovnik close the loop south of the Sava. */
const WIDE = new Map([["dubrovnik", 6.8]])

function axisOf({ x, y, diag }: Corridor): Axis {
  if (diag) {
    return { x: diag[0], y: diag[1], dx: Math.SQRT1_2, dy: Math.SQRT1_2 }
  }
  return y === undefined
    ? { x: x ?? 0, y: 0, dx: 0, dy: 1 }
    : { x: 0, y, dx: 1, dy: 0 }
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

/** Samples a polyline with rounded corners, and says how far along the middle
 *  of each corner is. */
function round(corners: Array<Point>, radii: Array<number>) {
  const samples: Array<Sample> = []
  const turns: Array<number> = []
  const push = (x: number, y: number, d: Point) => {
    const last = samples.at(-1)
    const step = last ? Math.hypot(x - last.x, y - last.y) : 0
    samples.push({ x, y, nx: -d.y, ny: d.x, s: (last?.s ?? 0) + step })
  }
  push(corners[0].x, corners[0].y, towards(corners[0], corners[1]))
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, p, b] = [corners[i - 1], corners[i], corners[i + 1]]
    const [u, v] = [towards(a, p), towards(p, b)]
    const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)
    const r = radii[i - 1]
    const cut = r * Math.tan(Math.abs(turn) / 2)
    const side = Math.sign(turn)
    const from = { x: p.x - u.x * cut, y: p.y - u.y * cut }
    const middle = { x: from.x - u.y * r * side, y: from.y + u.x * r * side }
    const steps = Math.ceil(Math.abs(turn) / ARC_STEP)
    const start = samples.length
    for (let k = 0; k <= steps; k++) {
      const angle = (turn * k) / steps
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      const d = { x: u.x * cos - u.y * sin, y: u.x * sin + u.y * cos }
      push(middle.x + d.y * r * side, middle.y - d.x * r * side, d)
    }
    turns.push((samples[start].s + samples[samples.length - 1].s) / 2)
  }
  const end = corners[corners.length - 1]
  push(end.x, end.y, towards(corners[corners.length - 2], end))
  return { samples, turns }
}

function buildTrack(skeleton: Skeleton, broj: string): Track {
  const { start, end, path } = skeleton.lines[broj]
  const axes = path.map((name) => axisOf(skeleton.corridors[name]))
  const corners = [
    pointAt(axes[0], start),
    ...axes.slice(1).map((axis, i) => meet(axes[i], axis)),
    pointAt(axes[axes.length - 1], end),
  ]
  const { samples, turns } = round(
    corners,
    path
      .slice(1)
      .map((to, i) => Math.max(WIDE.get(to) ?? 0, WIDE.get(path[i]) ?? RADIUS))
  )
  const { s: length } = samples[samples.length - 1]
  const legs = path.map((corridor, i) => ({ corridor, to: turns[i] ?? length }))
  return { broj, samples, legs, length }
}

/** Place and normal at distance `s`, for anything that rides on the track. */
export function sampleAt({ samples }: Track, s: number): Sample {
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

/** Nearest point of a straight piece: how far off, and how far along it. */
export function nearestOn(p: Point, a: Point, b: Point) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const long = dx * dx + dy * dy
  const t =
    long === 0
      ? 0
      : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long))
  return { t, d: Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) }
}

function distanceAlong({ broj, samples }: Track, p: Point, stop: string) {
  let best = { d: Infinity, s: 0 }
  for (let i = 1; i < samples.length; i++) {
    const [a, b] = [samples[i - 1], samples[i]]
    const { t, d } = nearestOn(p, a, b)
    if (d < best.d) {
      best = { d, s: a.s + (b.s - a.s) * t }
    }
  }
  if (best.d > 0.02) {
    throw new Error(`${stop} is ${best.d} off line ${broj}`)
  }
  return best.s
}

export function buildTramMap(skeleton: Skeleton): TramMap {
  const tracks = Object.fromEntries(
    Object.keys(skeleton.lines).map((broj) => [
      broj,
      buildTrack(skeleton, broj),
    ])
  )
  const marks = Object.entries(skeleton.corridors).flatMap(
    ([corridor, street]) => {
      const axis = axisOf(street)
      return street.stops.map(({ stop, at, lines, hub, name }): Mark => {
        const p = pointAt(axis, at)
        return {
          ...p,
          nx: -axis.dy,
          ny: axis.dx,
          s: at,
          stop,
          corridor,
          hub: hub ?? false,
          name: name ?? "none",
          lines: lines.map((broj) => ({
            broj,
            s: distanceAlong(tracks[broj], p, stop),
          })),
        }
      })
    }
  )
  return { tracks, marks }
}

/** Every line that calls at a stop, by number. */
export function linesAt({ marks }: TramMap, stop: string): Array<string> {
  const lines = marks.flatMap((mark) =>
    mark.stop === stop ? mark.lines.map(({ broj }) => broj) : []
  )
  return [...new Set(lines)].toSorted((a, b) => Number(a) - Number(b))
}
