import type { TramMapData } from "@/lib/tram-map-data"

/**
 * Screen-space station labels: every name is drawn at exactly 16px, so how
 * much map it covers depends on the zoom. Each zoom step re-runs a greedy
 * placement: termini, then interchanges, then the rest, each taking the
 * first of its candidate spots (the laid-out one, then the eight around its
 * mark) that clears the tram lines, the station marks and the labels
 * already placed. When no spot clears the lines, termini and
 * interchanges keep their laid-out spot (or else the one crossing the
 * fewest lines) as long as no label is there, and are drawn with a halo.
 */

type Station = TramMapData["stations"][number]
type Box = [number, number, number, number]
/** x1, y1, x2, y2 and the clearance it needs, in map units. */
type Seg = [number, number, number, number, number]

const ASCENT = 12
const DESCENT = 4
/** Screen pixels between a label and what it clears. */
const GAP = 3
const CELL = 40
const RANK = { terminal: 0, interchange: 1, tick: 2 }
const CANDIDATES = 9

export interface Obstacles {
  cells: Map<string, Array<Seg>>
  lineWidth: number
}

/** Path vertices of M, L and A commands; arcs are short enough to chord. */
function vertexRuns(d: string): Array<Array<[number, number]>> {
  const tokens = d.match(/[MLA]|-?\d*\.?\d+(?:e-?\d+)?/gu) ?? []
  const runs: Array<Array<[number, number]>> = []
  for (let i = 0; i < tokens.length;) {
    const cmd = tokens[i]
    const skip = cmd === "A" ? 5 : 0
    const x = Number(tokens[i + 1 + skip])
    const y = Number(tokens[i + 2 + skip])
    if (cmd === "M") {
      runs.push([])
    }
    runs.at(-1)?.push([x, y])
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

export function obstacles(data: TramMapData): Obstacles {
  const cells: Obstacles["cells"] = new Map()
  const lw = data.lineWidth
  for (const line of data.lines.filter((l) => !l.isNight)) {
    for (const run of vertexRuns(line.d)) {
      run.slice(1).forEach(([x, y], i) => {
        add(cells, [run[i][0], run[i][1], x, y, lw / 2])
      })
    }
  }
  for (const s of data.stations) {
    const { x1, y1, x2, y2 } = s.mark
    add(cells, [x1, y1, x2, y2, s.kind === "interchange" ? lw * 1.7 : lw / 2])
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

/** How many line and mark pieces the box touches. */
function hits(obs: Obstacles, b: Box): number {
  const seen = new Set<Seg>()
  for (let cx = Math.floor(b[0] / CELL); cx <= Math.floor(b[2] / CELL); cx++) {
    for (
      let cy = Math.floor(b[1] / CELL);
      cy <= Math.floor(b[3] / CELL);
      cy++
    ) {
      for (const seg of obs.cells.get(`${cx},${cy}`) ?? []) {
        if (touches(seg, b)) {
          seen.add(seg)
        }
      }
    }
  }
  return seen.size
}

/** Where a label's baseline starts, and its box, for candidate c at zoom k. */
export function labelAt(s: Station, c: number, k: number, lw: number) {
  const { x, y, w } = s.label
  const [lwk, hk] = [w / k, (ASCENT + DESCENT) / k]
  if (c === 0) {
    const from = {
      x: Math.max(x, Math.min(x + w, s.x)),
      y: Math.max(y - ASCENT, Math.min(y + DESCENT, s.y)),
    }
    const f = Math.max(1, 1 / k)
    const to = { x: s.x + (from.x - s.x) * f, y: s.y + (from.y - s.y) * f }
    const ox = to.x + (x - from.x) / k
    const oy = to.y + (y - from.y) / k
    return {
      x: ox,
      y: oy,
      box: [ox, oy - ASCENT / k, ox + lwk, oy + DESCENT / k] as Box,
    }
  }
  const m = s.kind === "interchange" ? lw * 1.7 : lw
  const g = GAP / k
  const { x1, y1, x2, y2 } = s.mark
  const [left, right] = [Math.min(x1, x2) - m - g, Math.max(x1, x2) + m + g]
  const [top, bottom] = [Math.min(y1, y2) - m - g, Math.max(y1, y2) + m + g]
  const col = [right, left - lwk, s.x - lwk / 2][
    [0, 1, 2, 2, 0, 0, 1, 1][c - 1]
  ]
  const row = [s.y - hk / 2, top - hk, bottom][[0, 0, 1, 2, 1, 2, 1, 2][c - 1]]
  return {
    x: col,
    y: row + ASCENT / k,
    box: [col, row, col + lwk, row + hk] as Box,
  }
}

const overlaps = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** The candidate each shown label takes at zoom k; hidden labels are absent. */
export function placeLabels(
  stations: Array<Station>,
  obs: Obstacles,
  k: number
): Map<string, number> {
  const shown: Array<Box> = []
  const out = new Map<string, number>()
  const g = GAP / k
  for (const s of stations.toSorted((a, b) => RANK[a.kind] - RANK[b.kind])) {
    let best: { c: number; n: number; box: Box } | null = null
    for (let c = 0; c < CANDIDATES && best?.n !== 0; c++) {
      const box = labelAt(s, c, k, obs.lineWidth).box
      const grown: Box = [box[0] - g, box[1] - g, box[2] + g, box[3] + g]
      if (shown.some((q) => overlaps(grown, q))) {
        continue
      }
      const n = hits(obs, box)
      if (best === null || n === 0 || (best.c !== 0 && n < best.n)) {
        best = { c, n, box }
      }
    }
    if (best && (best.n === 0 || s.kind !== "tick")) {
      out.set(s.id, best.c)
      shown.push(best.box)
    }
  }
  return out
}
