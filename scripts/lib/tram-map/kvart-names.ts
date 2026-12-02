/**
 * Kvart names for the tram map designs (DOSE-16 pass 9), INAT style: each
 * name sits in the open space inside its kvart, behind the network, never
 * touching a line, a stop mark, a stop name or another kvart's name. A name
 * shows only where its kvart is several times larger than the name on
 * screen, so the big kvarts read at the opening zoom and the small ones fill
 * in as the map zooms in. Works in screen pixels.
 */

import { textWidth as herosWidth } from "@/lib/heros-metrics"

type Box = [number, number, number, number]
type Seg = [number, number, number, number]

export interface KvartName {
  lines: Array<string>
  /** Left edge and first baseline, px. */
  x: number
  y: number
  size: number
  font: "heros" | "mono"
  weight: number
  fill: string
  /** Baseline to baseline, px. */
  lh: number
}

interface Input {
  /** Drawn outlines, and the real ones a name must also sit inside. */
  kvarts: Array<{
    name: string
    rings: Array<Array<[number, number]>>
    real?: Array<Array<[number, number]>>
  }>
  voice: "heros" | "mono"
  /** Strand centrelines and stop marks, px. */
  lines: Array<Seg>
  marks: Array<Seg>
  /** Stop name boxes, px. */
  taken: Array<Box>
  frame: [number, number]
  /** Strand width, px. */
  w: number
}

const STEP = 6
const EDGE = 12
/** Clearance from a strand centreline beyond its half width: arcs are chorded. */
const LINE_GAP = 24
const MARK_GAP = 12
const NAME_GAP = 32
const KVART_GAP = 24
/** A kvart must be this many times the name's area to carry it. */
const ROOM = 5
const QUIET = 60
const CELL = 64

const VOICES = {
  heros: { size: 16, lh: 24, baseline: 17, weight: 400 },
  mono: { size: 12, lh: 16, baseline: 12, weight: 400 },
}

function inside(rings: Array<Array<[number, number]>>, x: number, y: number) {
  let odd = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        odd = !odd
      }
    }
  }
  return odd
}

function area(rings: Array<Array<[number, number]>>) {
  return rings.reduce(
    (sum, ring) =>
      sum +
      Math.abs(
        ring.reduce((a, [x, y], i) => {
          const [nx, ny] = ring[(i + 1) % ring.length]
          return a + x * ny - nx * y
        }, 0)
      ) /
        2,
    0
  )
}

function pointSeg(px: number, py: number, [x1, y1, x2, y2]: Seg) {
  const [dx, dy] = [x2 - x1, y2 - y1]
  const len = dx * dx + dy * dy
  const t =
    len === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len))
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy)
}

function boxGap(a: Box, b: Box) {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2])
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3])
  return Math.hypot(dx, dy)
}

/** Distance from a box to a segment, 0 when they meet. */
function segGap(b: Box, s: Seg) {
  const crossesBox = [0, 0.25, 0.5, 0.75, 1].some((t) => {
    const [x, y] = [s[0] + t * (s[2] - s[0]), s[1] + t * (s[3] - s[1])]
    return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]
  })
  if (crossesBox) {
    return 0
  }
  const edges: Array<Seg> = [
    [b[0], b[1], b[2], b[1]],
    [b[2], b[1], b[2], b[3]],
    [b[2], b[3], b[0], b[3]],
    [b[0], b[3], b[0], b[1]],
  ]
  return Math.min(
    ...edges.map((e) => pointSeg(s[0], s[1], e)),
    ...edges.map((e) => pointSeg(s[2], s[3], e)),
    ...[
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ].map(([x, y]) => pointSeg(x, y, s))
  )
}

/** Segments bucketed by CELL so a box only looks at its neighbourhood. */
function grid(segs: Array<Seg>) {
  const cells = new Map<string, Array<Seg>>()
  for (const s of segs) {
    const [x0, x1] = [Math.min(s[0], s[2]), Math.max(s[0], s[2])]
    const [y0, y1] = [Math.min(s[1], s[3]), Math.max(s[1], s[3])]
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
        cells.set(`${cx},${cy}`, [...(cells.get(`${cx},${cy}`) ?? []), s])
      }
    }
  }
  return (b: Box, reach: number) => {
    const near = new Set<Seg>()
    for (
      let cx = Math.floor((b[0] - reach) / CELL);
      cx <= Math.floor((b[2] + reach) / CELL);
      cx++
    ) {
      for (
        let cy = Math.floor((b[1] - reach) / CELL);
        cy <= Math.floor((b[3] + reach) / CELL);
        cy++
      ) {
        for (const s of cells.get(`${cx},${cy}`) ?? []) {
          near.add(s)
        }
      }
    }
    return [...near]
  }
}

function split(name: string, voice: Input["voice"]) {
  const lines = name.split(" - ")
  return voice === "mono" ? lines.map((l) => l.toLowerCase()) : lines
}

function widthOf(line: string, voice: Input["voice"]) {
  return voice === "mono"
    ? line.normalize("NFC").length * 12 * 0.6
    : herosWidth(line.normalize("NFC"), false)
}

/** The quietest spot for one kvart's name, or undefined when none is open. */
function spot(
  kvart: Input["kvarts"][number],
  size: [number, number],
  input: Input,
  near: ReturnType<typeof grid>,
  names: Array<Box>
) {
  const { rings, real = rings } = kvart
  const [w, h] = size
  const [fw, fh] = input.frame
  const xs = rings.flat().map((p) => p[0])
  const ys = rings.flat().map((p) => p[1])
  const x0 = Math.max(EDGE, Math.min(...xs))
  const y0 = Math.max(EDGE, Math.min(...ys))
  const x1 = Math.min(fw - EDGE, Math.max(...xs)) - w
  const y1 = Math.min(fh - EDGE, Math.max(...ys)) - h
  const lineReach = input.w / 2 + LINE_GAP
  let best: { box: Box; score: number } | undefined
  const open: Array<Box> = []
  for (let x = x0; x <= x1; x += STEP) {
    for (let y = y0; y <= y1; y += STEP) {
      const b: Box = [x, y, x + w, y + h]
      const probes = [0, 0.5, 1].flatMap((u) =>
        [0, 0.5, 1].map((v) => [x + u * w, y + v * h])
      )
      if (
        !probes.every(
          ([px, py]) => inside(rings, px, py) && inside(real, px, py)
        )
      ) {
        continue
      }
      if (
        input.taken.some((t) => boxGap(b, t) < NAME_GAP) ||
        names.some((t) => boxGap(b, t) < KVART_GAP) ||
        input.marks.some((m) => segGap(b, m) < MARK_GAP)
      ) {
        continue
      }
      const clear = Math.min(
        QUIET + lineReach,
        ...near(b, QUIET + lineReach).map((s) => segGap(b, s))
      )
      if (clear < lineReach) {
        continue
      }
      open.push(b)
      if (best === undefined || clear > best.score) {
        best = { box: b, score: clear }
      }
    }
  }
  if (best === undefined) {
    return
  }
  const quiet = best.score
  const calm = open.filter(
    (b) =>
      Math.min(
        QUIET + lineReach,
        ...near(b, QUIET + lineReach).map((s) => segGap(b, s))
      ) >=
      quiet - 1
  )
  const [cx, cy] = [
    calm.reduce((a, b) => a + b[0], 0) / calm.length,
    calm.reduce((a, b) => a + b[1], 0) / calm.length,
  ]
  return calm.reduce((a, b) =>
    Math.hypot(b[0] - cx, b[1] - cy) < Math.hypot(a[0] - cx, a[1] - cy) ? b : a
  )
}

export function kvartNames(input: Input): Array<KvartName> {
  const voice = VOICES[input.voice]
  const near = grid(input.lines)
  const names: Array<Box> = []
  const out: Array<KvartName> = []
  const order = input.kvarts.toSorted((a, b) => area(b.rings) - area(a.rings))
  for (const k of order) {
    const lines = split(k.name, input.voice)
    const w = Math.max(...lines.map((l) => widthOf(l, input.voice)))
    const h = lines.length * voice.lh
    if (area(k.rings) < ROOM * w * h) {
      continue
    }
    const b = spot(k, [w, h], input, near, names)
    if (b === undefined) {
      continue
    }
    names.push(b)
    out.push({
      lines,
      x: Math.round(b[0] * 10) / 10,
      y: Math.round((b[1] + voice.baseline) * 10) / 10,
      size: voice.size,
      font: input.voice,
      weight: voice.weight,
      fill: "ink-faint",
      lh: voice.lh,
    })
  }
  return out
}
