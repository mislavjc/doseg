import type { Mark, Point, TramMap } from "../geometry"
import type { Skeleton } from "../skeleton"
import { linesAt, linesEnding } from "./canvas"
import type { Fonts } from "./canvas"

/**
 * Where names go. Which ones fit depends on the zoom alone, so dragging the
 * map never makes them come and go. Names are level and always beside their
 * own stop; a name that has no room there waits for a closer look.
 */

type Side = "over" | "down" | "left" | "right" | "ne" | "nw" | "se" | "sw"

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Name {
  stop: string
  text: string
  /** 0 ends of lines, 1 the two main squares, 2 other hubs, 3 the rest. */
  rank: 0 | 1 | 2 | 3
  lines: Array<string>
  ends: Array<string>
  mark: Mark
}

export interface PlacedName extends Name {
  /** Text rows, their left ends or middles, and how they align. */
  rows: Array<string>
  x: number
  align: "left" | "right" | "center"
  /** Top left corner in pixels, before panning. */
  box: Box
  big: boolean
  /** Whether there was room for the row under the name. */
  list: boolean
}

/** A street's name, beside the street and along it. */
export interface Street {
  text: string
  /** Middle of the stretch it may stand on, the stretch's length. */
  x: number
  y: number
  long: number
  upright?: boolean
  /** On which side: 1 is right of a north-south street or below another. */
  side: 1 | -1
}

interface Layout {
  names: Array<PlacedName>
  streets: Array<Street>
}

export interface NameStyle {
  /** From the middle of the outer lane to the edge of the street, pixels. */
  half: (k: number) => number
  gap: number
  /** The same as half for names beside an upright street, clear of trams. */
  beside: (k: number) => number
  /** From the middle of a street to the middle of its name, pixels. */
  street: (k: number, upright: boolean) => number
  bigFrom: number
  from: [number, number, number, number]
  /** Room for one row of line numbers under the name, in pixels. */
  numbers: (
    name: Name,
    k: number,
    line: string | null
  ) => { width: number; height: number }
}

const MAIN = new Set(["Trg bana J. Jelačića", "Glavni kolodvor"])
const FIRST = {
  none: "over",
  up: "over",
  over: "over",
  down: "down",
  left: "left",
  right: "right",
} satisfies Record<Mark["name"], Side>
const ACROSS: Array<Side> = ["over", "down", "ne", "nw", "se", "sw"]
const ALONG: Array<Side> = ["right", "left"]
/** An end of a line at the edge of the map keeps its name on the map. */
const INWARDS: Partial<Record<Side, Array<Side>>> = {
  left: ["ne", "se"],
  right: ["nw", "sw"],
}
const UPRIGHT = new Set([
  "savska",
  "praska",
  "draskoviceva",
  "drziceva",
  "talovceva",
  "savisce",
])

const NOTHING = { width: 0, height: 0 }

const meets = (a: Box, b: Box) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

export class Names {
  private names: Array<Name>
  private lanes: Array<[number, number, number, number]>
  private cache = new Map<string, Layout>()
  private limits: [number, number]

  constructor(
    map: TramMap,
    skeleton: Skeleton,
    private fonts: Fonts,
    private c: CanvasRenderingContext2D,
    private style: NameStyle,
    private streets: Array<Street> = []
  ) {
    this.names = map.marks
      .flatMap((mark): Array<Name> => {
        if (mark.name === "none") {
          return []
        }
        const { stop, hub } = mark
        const ends = linesEnding(map, stop)
        return [
          {
            stop,
            text: skeleton.names[stop] ?? stop,
            rank: MAIN.has(stop) ? 1 : ends.length > 0 ? 0 : hub ? 2 : 3,
            lines: linesAt(map, stop),
            ends,
            mark,
          },
        ]
      })
      .toSorted(
        (a, b) =>
          a.rank - b.rank ||
          (a.rank === 0 ? far(b) - far(a) : 0) ||
          b.ends.length - a.ends.length ||
          b.lines.length - a.lines.length
      )
    this.lanes = Object.values(map.ribbons).flatMap(({ samples }) =>
      samples
        .slice(1)
        .map((b, i): [number, number, number, number] => [
          samples[i].x,
          samples[i].y,
          b.x,
          b.y,
        ])
    )
    const xs = this.lanes.flatMap(([a, , b]) => [a, b])
    this.limits = [Math.min(...xs), Math.max(...xs)]
  }

  /** Whether a box comes closer to any lane than the street is wide. */
  private onStreet(box: Box, k: number, half: number): boolean {
    const { x0, y0, x1, y1 } = box
    return this.lanes.some(([ax, ay, bx, by]) => {
      const [px0, px1] = [Math.min(ax, bx) * k, Math.max(ax, bx) * k]
      const [py0, py1] = [Math.min(ay, by) * k, Math.max(ay, by) * k]
      if (
        px0 - half >= x1 ||
        px1 + half <= x0 ||
        py0 - half >= y1 ||
        py1 + half <= y0
      ) {
        return false
      }
      if (px1 - px0 < 1 || py1 - py0 < 1) {
        return true
      }
      // A slanted piece: walk along it.
      const steps = Math.ceil(Math.hypot(px1 - px0, py1 - py0) / 5)
      for (let i = 0; i <= steps; i++) {
        const x = (ax + ((bx - ax) * i) / steps) * k
        const y = (ay + ((by - ay) * i) / steps) * k
        const [dx, dy] = [
          Math.max(x0 - x, 0, x - x1),
          Math.max(y0 - y, 0, y - y1),
        ]
        if (Math.hypot(dx, dy) < half) {
          return true
        }
      }
      return false
    })
  }

  private box(name: Name, side: Side, k: number, w: number, h: number): Box {
    const { dots } = name.mark
    const reach = this.style.half(k) + this.style.gap
    const beside =
      Math.max(this.style.half(k), this.style.beside(k)) + this.style.gap
    const xs = dots.map(({ x }) => x * k)
    const ys = dots.map(({ y }) => y * k)
    const [left, right] = [Math.min(...xs), Math.max(...xs)]
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
    const [mx, my] = [(left + right) / 2, (top + bottom) / 2]
    const at = (x: number, y: number): Box => ({
      x0: x,
      y0: y,
      x1: x + w,
      y1: y + h,
    })
    const first = Math.min(8, h / 2)
    switch (side) {
      case "over":
        return at(mx - w / 2, top - reach - h)
      case "down":
        return at(mx - w / 2, bottom + reach)
      case "ne":
        return at(left - 6, top - reach - h)
      case "nw":
        return at(right + 6 - w, top - reach - h)
      case "se":
        return at(left - 6, bottom + reach)
      case "sw":
        return at(right + 6 - w, bottom + reach)
      case "left":
        return at(left - beside - w, my - first)
      case "right":
        return at(right + beside, my - first)
    }
  }

  private free(box: Box, k: number, taken: Array<Box>, half: number) {
    const [first, last] = this.limits
    // With the whole town on a phone there is little beyond the last stop.
    const room = k < 5 ? 5 : 20
    return (
      box.x0 >= (first - room) * k &&
      box.x1 <= (last + room) * k &&
      !this.onStreet(box, k, half) &&
      !taken.some((t) => meets(t, box))
    )
  }

  private place(
    name: Name,
    k: number,
    taken: Array<Box>,
    line: string | null
  ): PlacedName | null {
    const { c, fonts, style } = this
    const big = name.rank < 2 && k >= style.bigFrom
    c.font = big ? fonts.name : fonts.small
    const under = style.numbers(name, k, line)
    const step = big ? 18 : 15
    const first: Side = FIRST[name.mark.name]
    const sides = [
      ...new Set<Side>(
        name.ends.length > 0 || !ACROSS.includes(first)
          ? [first, ...(INWARDS[first] ?? []), ...ALONG, ...ACROSS]
          : UPRIGHT.has(name.mark.corridor)
            ? [first, ...ALONG]
            : [first, ...ACROSS]
      ),
    ]
    const splits =
      name.rank < 3 ? [[name.text], halves(name.text)] : [[name.text]]
    const forms = (under.height > 0 ? [under, NOTHING] : [NOTHING]).flatMap(
      (list) => splits.map((rows) => ({ rows, list }))
    )
    // The two main squares would sooner lose their numbers than their place.
    const tries =
      name.rank === 1
        ? sides.flatMap((side) =>
            forms.map(({ rows, list }) => ({ rows, list, side }))
          )
        : forms.flatMap(({ rows, list }) =>
            sides.map((side) => ({ rows, list, side }))
          )
    for (const { rows, list, side } of tries) {
      const width = Math.max(
        list.width,
        ...rows.map((row) => c.measureText(row).width)
      )
      const height = rows.length * step + list.height
      const box = this.box(name, side, k, width, height)
      if (this.free(box, k, taken, style.half(k) + 2)) {
        const align =
          side === "left" || side === "nw" || side === "sw"
            ? "right"
            : side === "over" || side === "down"
              ? "center"
              : "left"
        const x =
          align === "right"
            ? box.x1
            : align === "center"
              ? (box.x0 + box.x1) / 2
              : box.x0
        return { ...name, rows, x, align, box, big, list: list.height > 0 }
      }
    }
    return null
  }

  /** With a line picked, only its own stops, and more of them. */
  at(k: number, line: string | null = null): Layout {
    const key = `${line} ${Math.round(k * 20)}`
    const known = this.cache.get(key)
    if (known) {
      return known
    }
    const taken: Array<Box> = []
    const names: Array<PlacedName> = []
    const add = (ranks: ReadonlyArray<number>) => {
      for (const name of this.names) {
        const from = this.style.from[name.rank] / (line === null ? 1 : 2.2)
        if (
          !ranks.includes(name.rank) ||
          k < from ||
          (line !== null && !name.lines.includes(line))
        ) {
          continue
        }
        const placed = this.place(name, k, taken, line)
        if (placed) {
          const { x0, y0, x1, y1 } = placed.box
          taken.push({ x0: x0 - 7, y0: y0 - 2, x1: x1 + 7, y1: y1 + 2 })
          names.push(placed)
        }
      }
    }
    add([0, 1, 2])
    const streets = this.streets.filter((s) => {
      if (line !== null) {
        return false
      }
      this.c.font = this.fonts.small
      const long = this.c.measureText(s.text).width / 2
      if (long * 2 + 6 > s.long * k) {
        return false
      }
      const away = this.style.street(k, s.upright ?? false) * s.side
      const [x, y] = s.upright
        ? [s.x * k + away, s.y * k]
        : [s.x * k, s.y * k + away]
      const box = s.upright
        ? { x0: x - 6, x1: x + 6, y0: y - long, y1: y + long }
        : { x0: x - long, x1: x + long, y0: y - 6, y1: y + 6 }
      if (
        this.onStreet(box, k, this.style.half(k) + 1) ||
        taken.some((t) => meets(t, box))
      ) {
        return false
      }
      taken.push(box)
      return true
    })
    add([3])
    if (this.cache.size > 80) {
      this.cache.clear()
    }
    this.cache.set(key, { names, streets })
    return { names, streets }
  }
}

/** The ends of town are named before the ends nearer the centre. */
const far = ({ mark }: Name) =>
  Math.max(...mark.dots.map(({ x, y }) => Math.hypot(x, y - 30)))

/** A name on two rows, cut at the space nearest to its middle. */
function halves(text: string): Array<string> {
  const spaces = Array.from(text.matchAll(/ /gu), ({ index }) => index)
  if (spaces.length === 0) {
    return [text]
  }
  const cut = spaces.toSorted(
    (a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2)
  )[0]
  return [text.slice(0, cut), text.slice(cut + 1)]
}

/** How much of a box is on screen, for names that fade at its edge. */
export function visible(
  p: Point,
  { x0, x1, y0, y1 }: Box,
  frame: { width: number; height: number }
): number {
  const inside = Math.min(
    p.x - 4,
    frame.width - 4 - p.x - (x1 - x0),
    p.y - 4,
    frame.height - 4 - p.y - (y1 - y0)
  )
  return Math.max(0, Math.min(1, inside / 8 + 1))
}
