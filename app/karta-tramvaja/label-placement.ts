import { textWidth as herosWidth } from "@/lib/heros-metrics"
import type { TramMapData } from "@/lib/tram-map-data"

/**
 * Screen-space station labels, INAT's hierarchy: termini and interchanges in
 * 16px Heros Bold, other stops in 12px Geist Mono, true size at every zoom.
 * A label only ever sits right beside its own mark, in one of eight spots
 * one gap away, starting from the side the layout chose. Each zoom step
 * re-runs a greedy pass, termini first, then interchanges, then the rest,
 * and within each the stations with the fewest spots clear of marks first:
 * a label takes the first spot clear of other labels, station marks and
 * tram lines, and never as near another station's mark as its own (CLEAR).
 * Termini and interchanges may fall back to a spot that only crosses lines
 * or ordinary stops' ticks (their halo keeps them legible); a label with no
 * such spot is hidden.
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
/**
 * Screen pixels between two labels side by side on a line of text, so
 * neighbouring names never read as one: about three spaces where a stop's
 * mono name meets another name, two between bold names, whose weight
 * already sets them apart.
 */
const WORD_GAP = 20
const BOLD_GAP = 12
/**
 * Screen pixels an ordinary stop's name keeps from any tram line. Termini
 * and interchanges sit on bars the lines run through, so theirs may touch.
 */
const LINE_GAP = 3
const CELL = 40
const RANK = { terminal: 0, interchange: 1, tick: 2 }
const RETRIES = 4
/** Geist Mono advances are 0.6 em. */
const MONO_ADVANCE = 0.6
const DIAG = Math.SQRT1_2
/**
 * The spots: a unit direction from the mark (y down), and for the spots
 * straight above and below, whether the label is centred on the mark (0),
 * starts at it (1) or ends at it (-1). The eight compass spots run
 * counter-clockwise from east; the aligned ones follow.
 */
const SPOTS: Array<[number, number, number]> = [
  [1, 0, 0],
  [DIAG, -DIAG, 0],
  [0, -1, 0],
  [-DIAG, -DIAG, 0],
  [-1, 0, 0],
  [-DIAG, DIAG, 0],
  [0, 1, 0],
  [DIAG, DIAG, 0],
  [0, -1, 1],
  [0, -1, -1],
  [0, 1, 1],
  [0, 1, -1],
]
/** The aligned variants of the spots above (2) and below (6). */
const ALIGNED = new Map([
  [2, [8, 9]],
  [6, [10, 11]],
])

export interface Obstacles {
  cells: Map<string, Array<Seg>>
  /** Every station's mark outline, to keep labels unambiguous. */
  marks: Array<{ name: string; box: Box; tick: boolean }>
  lineWidth: number
  /** Stop names only on the side their tick points to. */
  tickSide?: boolean
}

/** Whether spot c lies on the side a stop's tick points to. */
const onTickSide = (s: Station, c: number) => {
  const { x1, y1, x2, y2 } = s.mark
  const [dx, dy] = SPOTS[c % WRAPPED]
  return dx * (x2 - x1) + dy * (y2 - y1) > 0
}

/**
 * Screen pixels every other station's mark keeps from where a label
 * attaches, beyond its own mark's distance, so a name never reads as its
 * neighbour's (misleads).
 */
export const CLEAR = 8
/**
 * How much nearer its own mark than any other big mark within SPAN screen
 * pixels of the label a label's middle sits.
 */
export const CENTRE_RATIO = 1.5
/** A big mark farther than a line of text from a label never competes for it. */
export const SPAN = 16

/** Spot indices from here on set the label on two lines. */
const WRAPPED = 12
/** Baseline to baseline of a two-line label, text-head's 22px. */
export const LEADING = 22

/** The lines a label is set in: the name whole, or split at its middle word. */
const halves = (words: Array<string>, cut: number) => [
  words.slice(0, cut).join(" "),
  words.slice(cut).join(" "),
]

/** The longer line when the words break before word cut. */
const longer = (words: Array<string>, cut: number) =>
  Math.max(...halves(words, cut).map((l) => l.length))

export function labelLines(s: Station, c: number): Array<string> {
  const words = s.name.split(" ")
  if (c < WRAPPED || words.length < 2) {
    return [s.name]
  }
  const cut = words
    .map((_, i) => i)
    .slice(1)
    .reduce((best, i) => (longer(words, i) < longer(words, best) ? i : best))
  return halves(words, cut)
}

/**
 * Screen width of one line of a station's label: Geist Mono advances are
 * 0.6 em; Heros Bold lines are measured from the font's advances.
 */
export function textWidth(s: Station, text: string) {
  return s.kind === "tick"
    ? text.normalize("NFC").length * 12 * MONO_ADVANCE
    : herosWidth(text.normalize("NFC"), true)
}

/** The type a station's label is set in at spot c: size, extents, width. */
export function labelFont(s: Station, c = 0) {
  const lines = labelLines(s, c)
  const width = Math.max(...lines.map((l) => textWidth(s, l)))
  const extra = (lines.length - 1) * LEADING
  return s.kind === "tick"
    ? { size: 12, ascent: 9, descent: 3 + extra, width }
    : { size: 16, ascent: 12, descent: 4 + extra, width }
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
  return {
    cells,
    marks: data.stations.map((s) => ({
      name: s.name,
      box: markBox(s, lw),
      tick: s.kind === "tick",
    })),
    lineWidth: lw,
  }
}

/**
 * The obstacles with a band added that names keep clear of, such as the
 * drawn Sava: a path whose runs reach pad either side of their centreline.
 */
export function withBand(obs: Obstacles, d: string, pad: number): Obstacles {
  const cells: Obstacles["cells"] = new Map(obs.cells)
  for (const run of vertexRuns(d)) {
    run.slice(1).forEach(([x, y], i) => {
      add(cells, [run[i][0], run[i][1], x, y, pad, Piece.Line])
    })
  }
  return { ...obs, cells }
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

/** Shortest line a name may break into: "trg" alone reads as a stray word. */
const MIN_LINE = 4

/** Whether a name may break onto two lines without stranding a short word. */
const wraps = (name: string) => {
  const words = name.split(" ")
  if (words.length < 2) {
    return false
  }
  const cut = words
    .map((_, i) => i)
    .slice(1)
    .reduce((best, i) => (longer(words, i) < longer(words, best) ? i : best))
  return Math.min(...halves(words, cut).map((l) => l.length)) >= MIN_LINE
}

/** The spots, nearest first to the side the layout put the label on. */
function spotOrder(s: Station): Array<number> {
  const f = labelFont(s)
  const cx = s.label.x + s.label.w / 2 - s.x
  const cy = s.label.y - f.ascent / 2 - s.y
  const first = (Math.round(Math.atan2(-cy, cx) / (Math.PI / 4)) + 8) % 8
  const whole = [0, 1, -1, 2, -2, 3, -3, 4]
    .map((o) => (first + o + 8) % 8)
    .flatMap((c) => [c].concat(ALIGNED.get(c) ?? []))
  return s.kind === "tick" || !wraps(s.name)
    ? whole
    : [...whole, ...whole.map((c) => c + WRAPPED)]
}

/** Where a label's baseline starts, and its box, in spot c at zoom k. */
export function labelAt(s: Station, c: number, k: number, lw: number) {
  const f = labelFont(s, c)
  const [w, h] = [f.width / k, (f.ascent + f.descent) / k]
  const [m0, n0, m1, n1] = markBox(s, lw)
  const [dx, dy, align] = SPOTS[c % WRAPPED]
  const g = GAP / k
  const ax =
    dx > 0
      ? m1 + g * dx
      : dx < 0
        ? m0 + g * dx - w
        : align > 0
          ? m0
          : align < 0
            ? m1 - w
            : (m0 + m1) / 2 - w / 2
  const ay =
    dy > 0 ? n1 + g * dy : dy < 0 ? n0 + g * dy - h : (n0 + n1) / 2 - h / 2
  return { x: ax, y: ay + f.ascent / k, box: [ax, ay, ax + w, ay + h] as Box }
}

/** Gap between two boxes, 0 when they touch or overlap. */
export function gapBetween(a: Box, b: Box) {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2])
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3])
  return Math.hypot(dx, dy)
}

/** A box's centre, as a box with no size. */
export function centre(b: Box): Box {
  const [x, y] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
  return [x, y, x, y]
}

/**
 * Where a label attaches to its mark: the point of the label's box nearest
 * the mark's centre, as a box with no size.
 */
export function attachment(label: Box, mark: Box): Box {
  const x = Math.min(Math.max((mark[0] + mark[2]) / 2, label[0]), label[2])
  const y = Math.min(Math.max((mark[1] + mark[3]) / 2, label[1]), label[3])
  return [x, y, x, y]
}

/**
 * Whether a label at box b reads as another station's: another mark lies
 * nearly as near the point where it attaches as its own, or the label comes
 * within two gaps of another terminus or interchange along its length, or
 * its middle sits not clearly nearer its own mark than such a one, the
 * way a long name set beside one stop ends up spanning its neighbour.
 */
function misleads(
  marks: Obstacles["marks"],
  name: string,
  own: Box,
  b: Box,
  k: number
) {
  const at = attachment(b, own)
  const reach = gapBetween(at, own) * k + CLEAR
  const mid = centre(b)
  const pull = gapBetween(mid, own) * CENTRE_RATIO
  return marks.some(
    (m) =>
      m.name !== name &&
      (gapBetween(at, m.box) * k < reach ||
        (!m.tick &&
          (gapBetween(b, m.box) * k < 2 * GAP ||
            (gapBetween(b, m.box) * k < SPAN &&
              gapBetween(mid, m.box) < pull))))
  )
}

const overlaps = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** Termini and interchanges a pass left without a label. */
const unnamed = (order: Array<Station>, out: Map<string, number>) =>
  order.filter((s) => s.kind !== "tick" && !out.has(s.id))

/**
 * Label placement at one zoom: each station's spots clear of marks and
 * never misleading, and the boxes of the labels placed so far.
 */
class Placement {
  out = new Map<string, number>()
  private boxes = new Map<string, { box: Box; tick: boolean }>()
  private spots = new Map<string, Array<number>>()

  constructor(
    private obs: Obstacles,
    private k: number,
    private span: number
  ) {}

  box(s: Station, c: number) {
    return labelAt(s, c, this.k, this.obs.lineWidth).box
  }

  /** Spots clear of marks that read as this station at every zoom in span. */
  options(s: Station) {
    const known = this.spots.get(s.id)
    if (known) {
      return known
    }
    const { obs, k, span } = this
    const marks = s.kind === "tick" ? Piece.Tick : Piece.Mark
    const own = markBox(s, obs.lineWidth)
    const found = spotOrder(s).filter(
      (c) =>
        (obs.tickSide !== true || s.kind !== "tick" || onTickSide(s, c)) &&
        !blocked(obs, this.box(s, c), marks) &&
        [k / span, k * span].every(
          (z) =>
            !misleads(
              obs.marks,
              s.name,
              own,
              labelAt(s, c, z, obs.lineWidth).box,
              z
            )
        )
    )
    this.spots.set(s.id, found)
    return found
  }

  /** Placed labels within a gap of station s's label at spot c. */
  conflicts(s: Station, c: number) {
    const g = GAP / this.k
    const b = this.box(s, c)
    return [...this.boxes].flatMap(([id, q]) => {
      const wg = (s.kind === "tick" || q.tick ? WORD_GAP : BOLD_GAP) / this.k
      const grown: Box = [b[0] - wg, b[1] - g, b[2] + wg, b[3] + g]
      return overlaps(grown, q.box) ? [id] : []
    })
  }

  /**
   * The first open spot clear of lines at every zoom in span. No label
   * ever crosses a line or a mark: a station with no such spot goes
   * unlabelled, and the layout's anchors keep room for termini and
   * interchanges.
   */
  choose(s: Station) {
    return this.options(s).find(
      (c) => this.conflicts(s, c).length === 0 && this.clear(s, c)
    )
  }

  clear(s: Station, c: number) {
    const { obs, k, span } = this
    return [k / span, k * span].every((z) => {
      const [x0, y0, x1, y1] = labelAt(s, c, z, obs.lineWidth).box
      const g = s.kind === "tick" ? LINE_GAP / z : 0
      return !blocked(obs, [x0 - g, y0 - g, x1 + g, y1 + g], Piece.Line)
    })
  }

  put(s: Station, c: number) {
    this.out.set(s.id, c)
    this.boxes.set(s.id, { box: this.box(s, c), tick: s.kind === "tick" })
  }

  remove(id: string) {
    this.out.delete(id)
    this.boxes.delete(id)
  }

  /**
   * Name a station left out by moving the one label in its way to another
   * of that label's own spots, when such a pair of spots exists.
   */
  repair(s: Station, byId: Map<string, Station>) {
    for (const c of this.options(s).filter((o) => this.clear(s, o))) {
      const hit = this.conflicts(s, c)
      const q = byId.get(hit[0])
      if (hit.length !== 1 || q === undefined || q.kind === "terminal") {
        continue
      }
      const was = this.out.get(q.id) ?? 0
      this.remove(q.id)
      this.put(s, c)
      const moved = this.choose(q)
      if (moved !== undefined) {
        this.put(q, moved)
        return
      }
      this.remove(s.id)
      this.put(q, was)
    }
  }
}

/**
 * The spot each shown label takes at zoom k; hidden labels are absent.
 * Termini and interchanges a pass leaves out go first in every later one,
 * the latest missed first, and any still out are named by moving the one
 * label in their way. A placement reused for zooms from k / span to
 * k * span keeps every label unambiguous across that range.
 */
export function placeLabels(
  stations: Array<Station>,
  obs: Obstacles,
  k: number,
  span = 1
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
  const pass = () => {
    const p = new Placement(obs, k, span)
    for (const s of order) {
      const c = p.choose(s)
      if (c !== undefined) {
        p.put(s, c)
      }
    }
    return p
  }
  let p = pass()
  const urgent: Array<Station> = []
  for (let i = 0; i < RETRIES && unnamed(order, p.out).length > 0; i++) {
    const missed = unnamed(order, p.out)
    urgent.unshift(...missed.filter((s) => !urgent.includes(s)))
    order = [...urgent, ...order.filter((s) => !urgent.includes(s))]
    p = pass()
  }
  const byId = new Map(stations.map((s) => [s.id, s]))
  for (const s of unnamed(order, p.out)) {
    p.repair(s, byId)
  }
  return p.out
}
