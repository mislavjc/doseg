/**
 * Kvart boundaries drawn as hairlines (DOSE-16 pass 10, recipe G): the
 * snapped boundary arcs in screen pixels as one 1 px stroke, broken
 * wherever a boundary would run within a few pixels of a tram strand so a
 * boundary never reads as a line. Straight runs are kept as single
 * segments, so the path stays small enough for Paper's SVG import.
 */

type XY = [number, number]
type Seg = [number, number, number, number]

/** How far past a strand's edge a boundary must stay, px. */
const CLEAR = 5
/** Length of the pieces a boundary is tested in, px. */
const PIECE = 4

function toSeg(x: number, y: number, [x1, y1, x2, y2]: Seg) {
  const [dx, dy] = [x2 - x1, y2 - y1]
  const len = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len))
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy)
}

/** A run without the points that lie on the straight line through their neighbours. */
function straight(run: Array<XY>) {
  return run.filter((p, i) => {
    const [a, b] = [run[i - 1], run[i + 1]]
    if (a === undefined || b === undefined) {
      return true
    }
    return (
      Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) >
      0.01
    )
  })
}

/** The parts of one arc clear of every strand. */
function clearRuns(arc: Array<XY>, trams: Array<Seg>, clear: number) {
  const runs: Array<Array<XY>> = [[]]
  arc.slice(1).forEach(([x2, y2], i) => {
    const [x1, y1] = arc[i]
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / PIECE))
    for (let j = 0; j < n; j++) {
      const a: XY = [x1 + ((x2 - x1) * j) / n, y1 + ((y2 - y1) * j) / n]
      const b: XY = [
        x1 + ((x2 - x1) * (j + 1)) / n,
        y1 + ((y2 - y1) * (j + 1)) / n,
      ]
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const run = runs.at(-1) ?? []
      if (trams.some((s) => toSeg(mx, my, s) < clear)) {
        runs.push([])
        continue
      }
      if (run.length === 0) {
        run.push(a)
      }
      run.push(b)
    }
  })
  return runs.flatMap((run) => (run.length > 1 ? [straight(run)] : []))
}

const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * The boundary arcs (px) as one 1 px stroke in the given colour, under
 * nothing but the ground; strand is the tram strand width in px.
 */
export function kvartHairlines(
  arcs: Array<Array<XY>>,
  trams: Array<Seg>,
  strand: number,
  colour: string
) {
  const d = arcs
    .flatMap((arc) => clearRuns(arc, trams, strand / 2 + CLEAR))
    .map((run) =>
      run.map(([x, y], i) => `${i === 0 ? "M" : "L"}${r1(x)} ${r1(y)}`).join("")
    )
    .join("")
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="1" stroke-linecap="butt" stroke-linejoin="miter" vector-effect="non-scaling-stroke"/>`
}
