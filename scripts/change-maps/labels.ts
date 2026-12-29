/** Label placement: important names first, base-map names only where free. */
import type { XY } from "./geometry"
import type { LabelKind, MapLabel } from "../../app/promjene/map-types"

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type Side = "right" | "left" | "above" | "below"

export interface Extra {
  badge?: string
  note?: string
}

/** Width of a number plate: Geist Mono 12 advances 7.2 px. */
const plate = (text: string) => Math.round(text.length * 7.2 + 10)

/** Average advance of TeX Gyre Heros in Croatian names, per size and weight. */
const ADVANCE: Partial<Record<LabelKind, number>> = {
  "box-new": 8.9,
  "box-end": 8.9,
  "box-plain": 8.9,
  say: 8.7,
  place: 8.8,
  "stop-new": 6.8,
  "stop-closed": 6.8,
}

function labelSize(kind: LabelKind, text: string, extra: Extra = {}) {
  const rows = text.split("\n")
  const letters = Math.max(...rows.map((r) => r.length))
  const second =
    (extra.badge ? plate(extra.badge) : 0) +
    (extra.note ? extra.note.length * 6 + 6 : 0)
  if (kind.startsWith("tag")) {
    return { w: Math.round(plate(text) + second), h: 20 }
  }
  const w = Math.round(letters * (ADVANCE[kind] ?? 6.2) + 2)
  if (kind.startsWith("box")) {
    return { w: Math.max(w, second), h: second > 0 ? 44 : 22 }
  }
  return { w, h: rows.length * (kind === "say" ? 20 : 16) }
}

const tenth = (v: number) => Math.round(v * 10) / 10

const hit = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap &&
  a.x + a.w + gap > b.x &&
  a.y < b.y + b.h + gap &&
  a.y + a.h + gap > b.y

export class LabelBoard {
  labels: Array<MapLabel> = []
  private taken: Array<Rect> = []
  constructor(
    private readonly route: Array<XY>,
    private readonly marks: Array<XY>,
    private readonly safe: Rect
  ) {}

  /** A hand-set spot: the label's centre, in pixels from the stop. */
  fixed(
    kind: LabelKind,
    text: string,
    [x, y]: XY,
    [dx, dy]: XY,
    extra: Extra = {}
  ) {
    const { w, h } = labelSize(kind, text, extra)
    const r = { x: x + dx - w / 2, y: y + dy - h / 2, w, h }
    this.keep({ kind, text, ...extra, ...this.anchored(r, x) }, r)
  }

  /** Text starts or ends exactly at the side that faces its stop. */
  private anchored(r: Rect, x: number) {
    if (r.x >= x) {
      return { ...r, anchor: "start" as const }
    }
    return r.x + r.w <= x ? { ...r, anchor: "end" as const } : r
  }

  private cost(r: Rect, gap: number, clear: number) {
    let c = 0
    for (const [x, y] of this.route) {
      if (hit(r, { x, y, w: 0, h: 0 }, clear)) {
        c += 60
      }
    }
    for (const [x, y] of this.marks) {
      if (hit(r, { x: x - 6, y: y - 6, w: 12, h: 12 }, 2)) {
        c += 400
      }
    }
    for (const t of this.taken) {
      if (hit(r, t, gap)) {
        c += 1000
      }
    }
    const s = this.safe
    const out =
      Math.max(0, s.x - r.x) +
      Math.max(0, r.x + r.w - s.x - s.w) +
      Math.max(0, s.y - r.y) +
      Math.max(0, r.y + r.h - s.y - s.h)
    return c + (out > 0 ? 2000 + out * 20 : 0)
  }

  private keep(l: MapLabel, r: Rect) {
    this.labels.push(Object.assign(l, { x: tenth(l.x), y: tenth(l.y) }))
    this.taken.push(r)
  }

  /** Beside a stop. Returns false when only a colliding place was left. */
  stop(
    kind: LabelKind,
    text: string,
    [x, y]: XY,
    side?: Side,
    must = true,
    extra: Extra = {}
  ) {
    const { w, h } = labelSize(kind, text, extra)
    const box = kind.startsWith("box")
    const g = box ? 15 : 12
    // A name with a plate under it keeps the name level with its stop.
    const level = y - (box ? 11 : h / 2)
    const at: Array<[Side, number, number]> = [
      ["right", x + g, level],
      ["left", x - g - w, level],
      ["right", x + g - 2, y - h - 1],
      ["right", x + g - 2, y + 1],
      ["left", x - g + 2 - w, y - h - 1],
      ["left", x - g + 2 - w, y + 1],
      ["above", x - w / 2, y - g - h],
      ["below", x - w / 2, y + g],
    ]
    const scored = at
      .map(([s, bx, by], rank) => {
        const r = { x: bx, y: by, w, h }
        const wrong = side && s !== side ? 500 : 0
        return { r, c: this.cost(r, 0, 5) + rank * 3 + wrong }
      })
      .toSorted((a, b) => a.c - b.c)
    const best = scored[0]
    if (!must && best.c >= 60) {
      return false
    }
    const { r } = best
    this.keep({ kind, text, ...extra, ...this.anchored(r, x) }, r)
    return best.c < 60 + (side ? 0 : 24)
  }

  /** A line number beside its own route. */
  tag(
    kind: "tag" | "tag-same" | "say",
    text: string,
    route: Array<XY>,
    side?: Side,
    note?: string
  ) {
    const { w, h } = labelSize(kind, text, { note })
    const spots = route.flatMap(([x, y], i) => {
      const off = Math.abs(i / route.length - 0.5) * 40
      return [10, 18, 26].flatMap((d) => [
        {
          r: { x: x + d, y: y - h / 2, w, h },
          off: off + d / 2 + (side === "left" ? 500 : 0),
          left: false,
        },
        {
          r: { x: x - d - w, y: y - h / 2, w, h },
          off: off + d / 2 + (side === "right" ? 500 : 4),
          left: true,
        },
      ])
    })
    const best = spots
      .map(({ r, off, left }) => ({ r, left, c: this.cost(r, 4, 4) + off }))
      .toSorted((a, b) => a.c - b.c)[0]
    this.keep(
      { kind, text, note, ...best.r, anchor: best.left ? "end" : "start" },
      best.r
    )
  }

  /** A name on the base map, near its point, or nowhere. */
  place(kind: LabelKind, text: string, [x, y]: XY, reach = 44) {
    const { w, h } = labelSize(kind, text)
    const tries: Array<{ r: Rect; c: number }> = []
    for (let dy = -reach; dy <= reach; dy += 8) {
      for (let dx = -reach; dx <= reach; dx += 8) {
        const r = { x: x + dx - w / 2, y: y + dy - h / 2, w, h }
        tries.push({ r, c: this.cost(r, 12, 14) + Math.hypot(dx, dy) })
      }
    }
    const best = tries.toSorted((a, b) => a.c - b.c)[0]
    if (best.c >= 60) {
      return false
    }
    const { r } = best
    this.keep({ kind, text, ...r }, r)
    return true
  }

  /** Along a street or river, on its straightest free stretch, or nowhere. */
  along(kind: LabelKind, text: string, runs: Array<Array<XY>>) {
    const { w, h } = labelSize(kind, text)
    const mid: XY = [
      this.safe.x + this.safe.w / 2,
      this.safe.y + this.safe.h / 2,
    ]
    let best: { l: MapLabel; r: Rect; c: number } | null = null
    for (const run of runs) {
      const p = densify(run, 4)
      const n = Math.ceil(w / 4)
      for (let i = 0; i + n < p.length; i += 2) {
        const [a, b] = [p[i], p[i + n]]
        const chord = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (chord < w * 0.96) {
          continue
        }
        for (const off of [0, 15, -15]) {
          const [ox, oy] = [
            (-(b[1] - a[1]) / chord) * off,
            ((b[0] - a[0]) / chord) * off,
          ]
          const [cx, cy] = [(a[0] + b[0]) / 2 + ox, (a[1] + b[1]) / 2 + oy]
          let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
          if (angle > 90 || angle <= -90) {
            angle += angle > 0 ? -180 : 180
          }
          let c = Math.hypot(cx - mid[0], cy - mid[1]) * 0.1 + (off ? 12 : 0)
          const steps = Math.max(2, Math.ceil(w / 10))
          for (let k = 0; k <= steps; k++) {
            const q: XY = [
              a[0] + ((b[0] - a[0]) * k) / steps,
              a[1] + ((b[1] - a[1]) * k) / steps,
            ]
            const near = p.slice(i, i + n + 1)
            const bow = Math.min(
              ...near.map((s) => Math.hypot(s[0] - q[0], s[1] - q[1]))
            )
            c += Math.max(0, bow - 2) * 6
            c += this.cost(
              { x: q[0] + ox - 6, y: q[1] + oy - 6, w: 12, h: 12 },
              5,
              4
            )
          }
          if (c < 60 && (!best || c < best.c)) {
            const rad = (Math.abs(angle) * Math.PI) / 180
            const bw = w * Math.cos(rad) + h * Math.sin(rad)
            const bh = w * Math.sin(rad) + h * Math.cos(rad)
            best = {
              c,
              l: {
                kind,
                text,
                x: cx - w / 2,
                y: cy - h / 2,
                w,
                h,
                angle: Math.round(angle * 10) / 10,
              },
              r: { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh },
            }
          }
        }
      }
    }
    if (best) {
      this.keep(best.l, best.r)
    }
    return best !== null
  }
}

export function densify(pts: Array<XY>, step: number): Array<XY> {
  const out: Array<XY> = []
  let left = 0
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    let d = left
    for (; d < len; d += step) {
      out.push([
        a[0] + ((b[0] - a[0]) * d) / len,
        a[1] + ((b[1] - a[1]) * d) / len,
      ])
    }
    left = d - len
  }
  return out
}
