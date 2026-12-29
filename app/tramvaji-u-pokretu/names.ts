import { linesAt, nearestOn } from "./geometry"
import type { Mark, Point, TramMap } from "./geometry"
import type { NameSide, Skeleton, Street } from "./skeleton"

/**
 * Where names go. Which ones show depends on the zoom and on what is picked,
 * never on where the map is dragged, so panning does not make them come and
 * go. Names are level, stand clear of the streets and the plates, and always
 * beside their own stop; one that has no room there waits for a closer look.
 */

type Side = "over" | "down" | "left" | "right" | "ne" | "nw" | "se" | "sw"

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Fonts {
  name: string
  small: string
  smallBold: string
}

/** What someone has tapped: a line, a stop or nothing. */
export interface Picked {
  line: string | null
  stop: string | null
}

/** 0 the two main squares, 1 ends of lines, 2 other hubs, 3 the rest. */
type Rank = 0 | 1 | 2 | 3

interface Name {
  stop: string
  text: string
  rank: Rank
  lines: Array<string>
  mark: Mark
}

export interface PlacedName {
  stop: string
  rows: Array<string>
  /** Line numbers under the name of a tapped stop. */
  numbers: string | null
  /** Where the text starts, ends or has its middle, before panning. */
  x: number
  align: "left" | "right" | "center"
  box: Box
  big: boolean
  quiet: boolean
}

interface PlacedStreet extends Street {
  /** The middle of its name, in pixels before panning. */
  px: number
  py: number
}

export interface Layout {
  names: Array<PlacedName>
  streets: Array<PlacedStreet>
}

/** Pixels a name keeps from the middle of a street: east-west ones, then
 *  north-south ones, where plates stand wider. */
export interface Room {
  flat: number
  upright: number
}

const MAIN = new Set(["Trg bana J. Jelačića", "Glavni kolodvor"])
/** From which zoom each rank shows, and how many names fit a calm screen. */
const FROM = [0, 0, 6.5, 13]
const FROM_PICKED = [0, 0, 3.5, 6.5]
const STREETS_FROM = 9
const MOST_FAR = 12
const GAP = 5
const BIG = 18
const SMALL = 15

const FIRST: Record<NameSide, Side> = {
  none: "over",
  up: "over",
  over: "over",
  down: "down",
  left: "left",
  right: "right",
}
const ACROSS: Array<Side> = ["over", "down", "ne", "nw", "se", "sw"]
const ALONG: Array<Side> = ["right", "left"]
/** An end of a line at the edge of the map keeps its name on the map. */
const INWARDS: Partial<Record<Side, Array<Side>>> = {
  left: ["ne", "se"],
  right: ["nw", "sw"],
}

const meets = (a: Box, b: Box) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/** The ends of town are named before the ends nearer the centre. */
const far = ({ mark }: Name) => Math.hypot(mark.x, mark.y - 30)

export class Names {
  private names: Array<Name>
  /** Straight pieces of every street, each once. */
  private pieces: Array<[Point, Point]>
  private cache = new Map<string, Layout>()
  private limits: [number, number]

  constructor(
    map: TramMap,
    private skeleton: Skeleton,
    private fonts: Fonts,
    private c: CanvasRenderingContext2D
  ) {
    const ends = new Set(
      map.marks.flatMap(({ stop, lines }) =>
        lines.some(
          ({ broj, s }) => s < 0.01 || s > map.tracks[broj].length - 0.01
        )
          ? [stop]
          : []
      )
    )
    this.names = map.marks
      .filter(({ name }) => name !== "none")
      .map((mark): Name => ({
        stop: mark.stop,
        text: skeleton.names[mark.stop] ?? mark.stop,
        rank: MAIN.has(mark.stop)
          ? 0
          : ends.has(mark.stop)
            ? 1
            : mark.hub
              ? 2
              : 3,
        lines: linesAt(map, mark.stop),
        mark,
      }))
      .toSorted(
        (a, b) =>
          a.rank - b.rank ||
          (a.rank === 1 ? far(b) - far(a) : b.lines.length - a.lines.length)
      )
    const pieces = new Map<string, [Point, Point]>()
    for (const { samples } of Object.values(map.tracks)) {
      samples.slice(1).forEach((b, i) => {
        const a = samples[i]
        const key = [a, b]
          .map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`)
          .toSorted()
          .join()
        pieces.set(key, [a, b])
      })
    }
    this.pieces = [...pieces.values()]
    const xs = map.marks.map(({ x }) => x)
    this.limits = [Math.min(...xs), Math.max(...xs)]
  }

  /** Whether a box comes closer to the middle of any street than allowed. */
  private onStreet(box: Box, k: number, room: Room): boolean {
    return this.pieces.some(([a, b]) => {
      const upright = Math.abs(b.x - a.x) < Math.abs(b.y - a.y) * 2
      const keep = upright ? room.upright : room.flat
      const [x0, x1] = [Math.min(a.x, b.x) * k, Math.max(a.x, b.x) * k]
      const [y0, y1] = [Math.min(a.y, b.y) * k, Math.max(a.y, b.y) * k]
      if (
        x0 - keep >= box.x1 ||
        x1 + keep <= box.x0 ||
        y0 - room.flat >= box.y1 ||
        y1 + room.flat <= box.y0
      ) {
        return false
      }
      return x1 - x0 < 1 || y1 - y0 < 1 || slantHits(box, a, b, k, keep)
    })
  }

  private free(box: Box, k: number, taken: Array<Box>, room: Room) {
    const [first, last] = this.limits
    // With the whole town on a phone there is little beyond the last stop.
    const beyond = k < 6.5 ? 14 : k * 20
    return (
      box.x0 >= first * k - beyond &&
      box.x1 <= last * k + beyond &&
      !this.onStreet(box, k, room) &&
      !taken.some((t) => meets(t, box))
    )
  }

  private place(
    name: Name,
    k: number,
    taken: Array<Box>,
    room: Room,
    picked: Picked
  ): PlacedName | null {
    const { c, fonts } = this
    const mine = picked.stop === name.stop
    const big = mine || (name.rank === 0 && k >= 5)
    const step = big ? BIG : SMALL
    const first = FIRST[name.mark.name]
    const upright = Math.abs(name.mark.nx) > 0.9
    const sides = new Set<Side>([
      first,
      ...(INWARDS[first] ?? []),
      ...(upright ? ALONG : ACROSS),
      ...(name.rank === 1 || mine ? [...ALONG, ...ACROSS] : []),
    ])
    const numbers = mine ? name.lines.join("  ") : null
    c.font = fonts.small
    const under = numbers === null ? 0 : c.measureText(numbers).width
    c.font = big ? fonts.name : fonts.small
    const forms = name.rank < 3 || mine ? halved(name.text) : [[name.text]]
    for (const side of sides) {
      for (const rows of forms) {
        const width = Math.max(
          under,
          ...rows.map((row) => c.measureText(row).width)
        )
        const height = rows.length * step + (numbers === null ? 0 : SMALL)
        const box = boxAt(name.mark, side, k, width, height, room)
        if (this.free(box, k, taken, room)) {
          const { stop, rank } = name
          const quiet = rank === 3 && !mine
          return { stop, rows, numbers, box, big, quiet, ...anchor(side, box) }
        }
      }
    }
    return null
  }

  at(k: number, room: Room, picked: Picked): Layout {
    const key = `${picked.line} ${picked.stop} ${Math.round(k * 20)}`
    const known = this.cache.get(key)
    if (known) {
      return known
    }
    const { line, stop } = picked
    const taken: Array<Box> = []
    const names: Array<PlacedName> = []
    const most = k < 6.5 ? MOST_FAR : Infinity
    const from = line === null ? FROM : FROM_PICKED
    const wanted = this.names
      .filter(
        (name) =>
          name.stop === stop ||
          (k >= from[name.rank] && (line === null || name.lines.includes(line)))
      )
      .toSorted((a, b) => Number(b.stop === stop) - Number(a.stop === stop))
    const add = (name: Name) => {
      if (names.length >= most) {
        return
      }
      const placed = this.place(name, k, taken, room, picked)
      if (placed) {
        const { x0, y0, x1, y1 } = placed.box
        taken.push({ x0: x0 - 10, y0: y0 - 4, x1: x1 + 10, y1: y1 + 4 })
        names.push(placed)
      }
    }
    const leads = wanted.filter(({ rank }) => rank < 3)
    // On a picked line its ends matter more than the main squares.
    const ends = leads.filter(({ rank }) => line !== null && rank === 1)
    for (const name of new Set([...ends, ...leads])) {
      add(name)
    }
    const streets =
      line === null && stop === null && k >= STREETS_FROM
        ? this.streetNames(k, taken, room)
        : []
    wanted.filter(({ rank }) => rank === 3).forEach((w) => add(w))
    if (this.cache.size > 80) {
      this.cache.clear()
    }
    const layout = { names, streets }
    this.cache.set(key, layout)
    return layout
  }

  private streetNames(k: number, taken: Array<Box>, room: Room) {
    this.c.font = this.fonts.small
    return this.skeleton.streets.flatMap((street): Array<PlacedStreet> => {
      const long = this.c.measureText(street.text).width / 2
      if (long * 2 + 20 > street.long * k) {
        return []
      }
      const { side } = street
      const upright = side === "left" || side === "right"
      const away =
        (side === "left" || side === "above" ? -1 : 1) *
        ((upright ? room.upright : room.flat) + GAP + 7)
      const px = street.x * k + (upright ? away : 0)
      const py = street.y * k + (upright ? 0 : away)
      const [w, h] = upright ? [7, long] : [long, 7]
      const box = { x0: px - w, x1: px + w, y0: py - h, y1: py + h }
      if (!this.free(box, k, taken, room)) {
        return []
      }
      taken.push(box)
      return [{ ...street, px, py }]
    })
  }
}

/** A slanted street is met by walking along it. */
function slantHits(box: Box, a: Point, b: Point, k: number, keep: number) {
  const corners = [
    { x: box.x0, y: box.y0 },
    { x: box.x1, y: box.y0 },
    { x: box.x0, y: box.y1 },
    { x: box.x1, y: box.y1 },
  ]
  const [from, to] = [a, b].map(({ x, y }) => ({ x: x * k, y: y * k }))
  if (corners.some((p) => nearestOn(p, from, to).d < keep)) {
    return true
  }
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8)
  return Array.from({ length: steps + 1 }, (_, i) => i / steps).some((t) => {
    const x = from.x + (to.x - from.x) * t
    const y = from.y + (to.y - from.y) * t
    const [dx, dy] = [
      Math.max(box.x0 - x, 0, x - box.x1),
      Math.max(box.y0 - y, 0, y - box.y1),
    ]
    return Math.hypot(dx, dy) < keep
  })
}

function boxAt(
  mark: Mark,
  side: Side,
  k: number,
  w: number,
  h: number,
  room: Room
): Box {
  const [x, y] = [mark.x * k, mark.y * k]
  const across = room.flat + GAP
  const beside = room.upright + GAP
  const level = y - Math.min(8, h / 2)
  const at = {
    over: [x - w / 2, y - across - h],
    down: [x - w / 2, y + across],
    ne: [x - 6, y - across - h],
    nw: [x + 6 - w, y - across - h],
    se: [x - 6, y + across],
    sw: [x + 6 - w, y + across],
    left: [x - beside - w, level],
    right: [x + beside, level],
  }[side]
  return { x0: at[0], y0: at[1], x1: at[0] + w, y1: at[1] + h }
}

function anchor(side: Side, { x0, x1 }: Box): Pick<PlacedName, "x" | "align"> {
  if (side === "left" || side === "nw" || side === "sw") {
    return { x: x1, align: "right" }
  }
  return side === "over" || side === "down"
    ? { x: (x0 + x1) / 2, align: "center" }
    : { x: x0, align: "left" }
}

/** A name on one row and, if it can be, on two, cut nearest to its middle. */
function halved(text: string): Array<Array<string>> {
  const spaces = Array.from(text.matchAll(/ /gu), ({ index }) => index)
  if (spaces.length === 0) {
    return [[text]]
  }
  const middle = text.length / 2
  const [cut] = spaces.toSorted(
    (a, b) => Math.abs(a - middle) - Math.abs(b - middle)
  )
  return [[text], [text.slice(0, cut), text.slice(cut + 1)]]
}
