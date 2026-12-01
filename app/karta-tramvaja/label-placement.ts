import type { TramMapData } from "@/lib/tram-map-data"

/**
 * Screen-space station labels, INAT's hierarchy: termini and interchanges in
 * 16px Heros Bold, other stops in 12px Geist Mono, true size at every zoom.
 * A label only ever sits right beside its own mark, in one of eight spots
 * one gap away, starting from the side the layout chose. Each zoom step
 * re-runs a greedy pass, termini first, then interchanges, then the rest,
 * and within each the stations with the fewest spots clear of marks first:
 * a label takes the first spot clear of other labels, station marks and
 * tram lines. Termini and interchanges may fall back to a spot that only
 * crosses lines or ordinary stops' ticks (their halo keeps them legible);
 * an ordinary stop with no clear spot is hidden.
 */

type Station = TramMapData["stations"][number]
export type Box = [number, number, number, number]
/** x1, y1, x2, y2, clearance in map units, and what it is (see Piece). */
type Seg = [number, number, number, number, number, Piece]
/** A tram line, an ordinary stop's tick, or a terminus or interchange mark. */
const Piece = { Line: 0, Tick: 1, Mark: 2 } as const
type Piece = (typeof Piece)[keyof typeof Piece]

/** Screen pixels between a label and its mark, or another label. */
export const GAP = 4
const CELL = 40
const RANK = { terminal: 0, interchange: 1, tick: 2 }
const RETRIES = 4
/** Geist Mono advances are 0.6 em. */
const MONO_ADVANCE = 0.6
const DIAG = Math.SQRT1_2
/** Unit directions of the eight spots, counter-clockwise from east (y down). */
const DIRS: Array<[number, number]> = [
  [1, 0],
  [DIAG, -DIAG],
  [0, -1],
  [-DIAG, -DIAG],
  [-1, 0],
  [-DIAG, DIAG],
  [0, 1],
  [DIAG, DIAG],
]

export interface Obstacles {
  cells: Map<string, Array<Seg>>
  lineWidth: number
}

/** The type a station's label is set in: size, cap height, descender, width. */
export function labelFont(s: Station) {
  return s.kind === "tick"
    ? {
        size: 12,
        ascent: 9,
        descent: 3,
        width: s.name.normalize("NFC").length * 12 * MONO_ADVANCE,
      }
    : { size: 16, ascent: 12, descent: 4, width: s.label.w }
}

/** Path vertices of M, L and A commands; arcs are short enough to chord. */
export function vertexRuns(d: string): Array<Array<[number, number]>> {
  const tokens = d.match(/[MLA]|-?\d*\.?\d+(?:e-?\d+)?/gu) ?? []
  const runs: Array<Array<[number, number]>> = []
  for (let i = 0; i < tokens.length;) {
    const cmd = tokens[i]
    const skip = cmd === "A" ? 5 : 0
    if (cmd === "M") {
      runs.push([])
    }
    runs
      .at(-1)
      ?.push([Number(tokens[i + 1 + skip]), Number(tokens[i + 2 + skip])])
    i += 3 + skip
  }
  return runs
}

function add(cells: Obstacles["cells"], s: Seg) {
  const [x0, x1] = [Math.min(s[0], s[2]) - s[4], Math.max(s[0], s[2]) + s[4]]
  const [y0, y1] = [Math.min(s[1], s[3]) - s[4], Math.max(s[1], s[3]) + s[4]]
  for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
    for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      const key = `${cx},${cy}`
      cells.set(key, [...(cells.get(key) ?? []), s])
    }
  }
}

/** Half the drawn size of a station's mark beyond its centre line. */
const markPad = (s: Station, lw: number) =>
  s.kind === "interchange" ? lw * 1.7 : lw / 2

export function obstacles(data: TramMapData): Obstacles {
  const cells: Obstacles["cells"] = new Map()
  const lw = data.lineWidth
  for (const line of data.lines.filter((l) => !l.isNight)) {
    for (const run of vertexRuns(line.d)) {
      run.slice(1).forEach(([x, y], i) => {
        add(cells, [run[i][0], run[i][1], x, y, lw / 2, Piece.Line])
      })
    }
  }
  for (const s of data.stations) {
    const { x1, y1, x2, y2 } = s.mark
    add(cells, [
      x1,
      y1,
      x2,
      y2,
      markPad(s, lw),
      s.kind === "tick" ? Piece.Tick : Piece.Mark,
    ])
  }
  return { cells, lineWidth: lw }
}

/** Liang-Barsky: does the segment, grown by its clearance, touch the box? */
function touches(s: Seg, b: Box): boolean {
  const [x0, y0, x1, y1] = [b[0] - s[4], b[1] - s[4], b[2] + s[4], b[3] + s[4]]
  const [dx, dy] = [s[2] - s[0], s[3] - s[1]]
  let [t0, t1] = [0, 1]
  for (const [p, q] of [
    [-dx, s[0] - x0],
    [dx, x1 - s[0]],
    [-dy, s[1] - y0],
    [dy, y1 - s[1]],
  ]) {
    if (p === 0) {
      if (q < 0) {
        return false
      }
      continue
    }
    const t = q / p
    if (p < 0) {
      t0 = Math.max(t0, t)
    } else {
      t1 = Math.min(t1, t)
    }
    if (t0 > t1) {
      return false
    }
  }
  return true
}

/** Whether the box touches a piece of kind at least least. */
function blocked(obs: Obstacles, b: Box, least: Piece): boolean {
  for (let cx = Math.floor(b[0] / CELL); cx <= Math.floor(b[2] / CELL); cx++) {
    for (
      let cy = Math.floor(b[1] / CELL);
      cy <= Math.floor(b[3] / CELL);
      cy++
    ) {
      for (const seg of obs.cells.get(`${cx},${cy}`) ?? []) {
        if (seg[5] >= least && touches(seg, b)) {
          return true
        }
      }
    }
  }
  return false
}

/** The mark's outline in map units: its centre line grown by its pad. */
export function markBox(s: Station, lw: number): Box {
  const { x1, y1, x2, y2 } = s.mark
  const m = markPad(s, lw)
  return [
    Math.min(x1, x2) - m,
    Math.min(y1, y2) - m,
    Math.max(x1, x2) + m,
    Math.max(y1, y2) + m,
  ]
}

/** The eight spots, nearest first to the side the layout put the label on. */
function spotOrder(s: Station): Array<number> {
  const f = labelFont(s)
  const cx = s.label.x + s.label.w / 2 - s.x
  const cy = s.label.y - f.ascent / 2 - s.y
  const first = (Math.round(Math.atan2(-cy, cx) / (Math.PI / 4)) + 8) % 8
  return [0, 1, -1, 2, -2, 3, -3, 4].map((o) => (first + o + 8) % 8)
}

/** Where a label's baseline starts, and its box, in spot c at zoom k. */
export function labelAt(s: Station, c: number, k: number, lw: number) {
  const f = labelFont(s)
  const [w, h] = [f.width / k, (f.ascent + f.descent) / k]
  const [m0, n0, m1, n1] = markBox(s, lw)
  const [dx, dy] = DIRS[c]
  const g = GAP / k
  const ax =
    dx > 0 ? m1 + g * dx : dx < 0 ? m0 + g * dx - w : (m0 + m1) / 2 - w / 2
  const ay =
    dy > 0 ? n1 + g * dy : dy < 0 ? n0 + g * dy - h : (n0 + n1) / 2 - h / 2
  return { x: ax, y: ay + f.ascent / k, box: [ax, ay, ax + w, ay + h] as Box }
}

const overlaps = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** Termini and interchanges a pass left without a label. */
const unnamed = (order: Array<Station>, out: Map<string, number>) =>
  new Set(order.filter((s) => s.kind !== "tick" && !out.has(s.id)))

/** One greedy pass in the given order. */
function greedy(order: Array<Station>, obs: Obstacles, k: number) {
  const shown: Array<Box> = []
  const out = new Map<string, number>()
  const g = GAP / k
  for (const s of order) {
    const marks = s.kind === "tick" ? Piece.Tick : Piece.Mark
    const open = spotOrder(s).filter((c) => {
      const b = labelAt(s, c, k, obs.lineWidth).box
      const grown: Box = [b[0] - g, b[1] - g, b[2] + g, b[3] + g]
      return !shown.some((q) => overlaps(grown, q)) && !blocked(obs, b, marks)
    })
    const clear = open.find(
      (c) => !blocked(obs, labelAt(s, c, k, obs.lineWidth).box, Piece.Line)
    )
    const c = clear ?? (s.kind === "tick" ? undefined : open[0])
    if (c !== undefined) {
      out.set(s.id, c)
      shown.push(labelAt(s, c, k, obs.lineWidth).box)
    }
  }
  return out
}

/**
 * The spot each shown label takes at zoom k; hidden labels are absent.
 * Termini and interchanges a pass leaves out go first in the next, a few
 * times over, so a crowded centre settles with all of them named.
 */
export function placeLabels(
  stations: Array<Station>,
  obs: Obstacles,
  k: number
): Map<string, number> {
  const room = new Map(
    stations.map((s) => [
      s.id,
      spotOrder(s).filter(
        (c) => !blocked(obs, labelAt(s, c, k, obs.lineWidth).box, Piece.Tick)
      ).length,
    ])
  )
  let order = stations.toSorted(
    (a, b) =>
      RANK[a.kind] - RANK[b.kind] ||
      (room.get(a.id) ?? 0) - (room.get(b.id) ?? 0)
  )
  let out = greedy(order, obs, k)
  for (let pass = 0; pass < RETRIES; pass++) {
    const missed = unnamed(order, out)
    if (missed.size === 0) {
      break
    }
    order = [...missed, ...order.filter((s) => !missed.has(s))]
    out = greedy(order, obs, k)
  }
  return out
}
