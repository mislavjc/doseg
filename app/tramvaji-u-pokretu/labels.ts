import type { Mark, Point, TramMap } from "./geometry"
import { Occupied, overlap, TEXT_HEIGHT } from "./room"
import type { Quad } from "./room"
import type { Skeleton } from "./skeleton"
import type { View } from "./renderer"

/**
 * Names and line numbers, drawn with 2D canvas over the ribbons at their real
 * size at any zoom. Which names fit depends on the zoom alone, never on where
 * the map is dragged, so panning does not make names come and go.
 */

/** "west" and "east" are above the mark too, reaching out to one side;
 *  "southwest" and "southeast" the same below it. */
type Side =
  | Exclude<Mark["name"], "none">
  | "west"
  | "east"
  | "southwest"
  | "southeast"

interface Label {
  text: string
  stop: string
  /** 0 ends of lines and the main hubs, 1 other hubs, 2 every other stop. */
  rank: 0 | 1 | 2
  dots: Mark["dots"]
  /** Where the name may go, best first; the last layout picked one. */
  sides: Array<Side>
  side: Side
  widths: Record<keyof Fonts, number>
  /** Lines that end here, on badges after the name where they fit. */
  ends: Array<string>
  badged: boolean
  alpha: number
}

export interface Fonts {
  name: string
  small: string
}

export interface TextColours {
  ink: string
  muted: string
  chosen: string
  paper: string
}

interface LineNumber extends Point {
  broj: string
  dark: boolean
}

const MAIN = new Set(["Trg bana J. Jelačića", "Glavni kolodvor"])
/** Pixels per unit from which each rank is named. */
const NAMED_FROM = [0, 7, 14]
const NUMBERS_FROM = 12.5
const BADGE = { width: 20, height: 16, gap: 2, before: 8 }
const BIG_FROM = 6.5
/** From the middle of the outer ribbon to the name, in units and pixels. */
const GAP = { units: 0.55, px: 6 }
const SLANT = -Math.PI / 4

/** Whether dark text reads better than white on this line colour. */
export function isLight(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16)
  return (
    (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255 > 0.58
  )
}

const BELOW = new Set<Side>(["down", "southwest", "southeast"])

/** Where a name hangs on its mark: the ribbon nearest to its side. */
function anchor(dots: Mark["dots"], side: Side): Point {
  const upright = side !== "left" && side !== "right"
  const last = side === "right" || BELOW.has(side)
  const sorted = dots.toSorted((a, b) => (upright ? a.y - b.y : a.x - b.x))
  return last ? sorted[sorted.length - 1] : sorted[0]
}

/** Other places to try when the drawn side is taken. */
const ELSEWHERE: Record<Side, Array<Side>> = {
  up: ["up", "over", "west", "east", "down", "southwest", "southeast"],
  over: ["over", "west", "east", "up", "down", "southwest", "southeast"],
  down: ["down", "southwest", "southeast", "over", "west", "east"],
  left: ["left", "right", "over", "down", "southwest"],
  right: ["right", "left", "over", "down", "southeast"],
  west: ["west"],
  east: ["east"],
  southwest: ["southwest"],
  southeast: ["southeast"],
}

/** A number on each ribbon of a bundle, in every other gap between stops and
 *  clear of crossings. */
function lineNumbers(
  map: TramMap,
  colours: Record<string, string>
): Array<LineNumber> {
  const byCorridor = Map.groupBy(map.marks, ({ corridor }) => corridor)
  return [...byCorridor.values()].flatMap((marks) => {
    let skipped = true
    return marks.slice(1).flatMap((mark, i) => {
      const before = marks[i]
      const numbers = mark.dots.flatMap((dot, lane): Array<LineNumber> => {
        const { broj, x, y } = dot
        const from = before.dots.find((other) => other.broj === broj)
        if (!from) {
          return []
        }
        const upright = Math.abs(x - from.x) < 0.1 && mark.dots.length > 1
        const stagger = upright ? (lane % 2) - 0.5 : 0
        const middle = { x: (x + from.x) / 2, y: (y + from.y) / 2 + stagger }
        const clear = map.crossings.every(
          (c) => Math.hypot(c.x - middle.x, c.y - middle.y) > 1.1
        )
        return clear ? [{ ...middle, broj, dark: isLight(colours[broj]) }] : []
      })
      skipped = numbers.length === 0 || !skipped
      return skipped ? [] : numbers
    })
  })
}

/** Main hubs are placed first, then stops where every line ends, so a stop on
 *  the way never takes the name's place at the end of a line. */
function weight({ stop, ends, dots }: Label): number {
  return MAIN.has(stop) ? 2 : Number(ends.length >= dots.length)
}

/** The lines that end at each stop that is an end. */
function linesEnding(map: TramMap): Map<string, Array<string>> {
  const ends = map.marks.flatMap(({ stop, dots }) =>
    dots.flatMap(({ broj, s }) =>
      s < 0.01 || s > map.ribbons[broj].length - 0.01 ? [{ stop, broj }] : []
    )
  )
  const byStop = Map.groupBy(ends, ({ stop }) => stop)
  return new Map(
    [...byStop].map(([stop, lines]) => [
      stop,
      [...new Set(lines.map(({ broj }) => broj))].toSorted(
        (a, b) => Number(a) - Number(b)
      ),
    ])
  )
}

export class Labels {
  private labels: Array<Label>
  private numbers: Array<LineNumber>
  private shown = new Set<Label>()
  private laidOutFor = 0
  private river: Point
  private occupied: Occupied
  private edges: [number, number]

  constructor(
    map: TramMap,
    private skeleton: Skeleton,
    private context: CanvasRenderingContext2D,
    private fonts: Fonts,
    private colours: TextColours
  ) {
    this.occupied = new Occupied(map)
    const xs = map.marks.flatMap(({ dots }) => dots.map(({ x }) => x))
    this.edges = [Math.min(...xs) - 7.5, Math.max(...xs) + 3]
    this.numbers = lineNumbers(map, skeleton.colours)
    this.river = map.river[Math.floor(map.river.length / 2)]
    const ends = linesEnding(map)
    this.labels = map.marks
      .flatMap(({ stop, name, hub, dots }): Array<Label> => {
        if (name === "none") {
          return []
        }
        const rank = ends.has(stop) || MAIN.has(stop) ? 0 : hub ? 1 : 2
        const text = skeleton.names[stop] ?? stop
        const measure = (font: string) => {
          context.font = font
          return context.measureText(text).width
        }
        return [
          {
            text,
            stop,
            rank,
            dots,
            sides: rank === 2 ? [name] : ELSEWHERE[name],
            side: name,
            widths: { name: measure(fonts.name), small: measure(fonts.small) },
            ends: ends.get(stop) ?? [],
            badged: false,
            alpha: 0,
          },
        ]
      })
      .toSorted((a, b) => a.rank - b.rank || weight(b) - weight(a))
  }

  /** Hub names are big once there is room for them. */
  private font({ rank }: Label, k: number): keyof Fonts {
    return rank < 2 && k > BIG_FROM ? "name" : "small"
  }

  private width(label: Label, k: number): number {
    const badges = label.badged
      ? BADGE.before + label.ends.length * (BADGE.width + BADGE.gap) - BADGE.gap
      : 0
    return label.widths[this.font(label, k)] + badges
  }

  /** Left end of the text's middle line, before panning. */
  private origin(label: Label, k: number): Point & { angle: number } {
    const { dots, side } = label
    const width = this.width(label, k)
    const at = anchor(dots, side)
    const gap = GAP.units * k + GAP.px
    const [x, y] = [at.x * k, at.y * k]
    const [first, last] = [this.edges[0] * k, this.edges[1] * k - width]
    const centred = Math.max(first, Math.min(last, x - width / 2))
    switch (side) {
      case "up":
        return { x: x + 2, y: y - gap, angle: SLANT }
      case "over":
        return { x: centred, y: y - gap - 3, angle: 0 }
      case "west":
        return { x: x + 6 - width, y: y - gap - 3, angle: 0 }
      case "east":
        return { x: x - 6, y: y - gap - 3, angle: 0 }
      case "down":
        return { x: centred, y: y + gap + 4, angle: 0 }
      case "southwest":
        return { x: x + 6 - width, y: y + gap + 4, angle: 0 }
      case "southeast":
        return { x: x - 6, y: y + gap + 4, angle: 0 }
      case "left":
        return { x: x - gap - width, y, angle: 0 }
      case "right":
        return { x: x + gap, y, angle: 0 }
    }
  }

  private quad(label: Label, k: number): Quad {
    const { x, y, angle } = this.origin(label, k)
    const width = this.width(label, k)
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const h = TEXT_HEIGHT / 2
    return [
      [-3, -h],
      [width + 3, -h],
      [width + 3, h],
      [-3, h],
    ].map(([u, v]) => ({ x: x + u * cos - v * sin, y: y + u * sin + v * cos }))
  }

  private fits(label: Label, k: number, placed: Array<Quad>): boolean {
    const quad = this.quad(label, k)
    const [first, last] = this.edges.map((x) => x * k)
    const inside = quad.every(({ x }) => x > first - 10 && x < last + 10)
    if (
      !inside ||
      this.occupied.under(quad, k) ||
      placed.some((other) => overlap(quad, other))
    ) {
      return false
    }
    placed.push(quad)
    return true
  }

  private layOut(k: number) {
    if (Math.abs(k - this.laidOutFor) < 0.05) {
      return
    }
    this.laidOutFor = k
    const placed: Array<Quad> = []
    this.shown = new Set(
      this.labels.filter((label) => {
        if (k < NAMED_FROM[label.rank]) {
          return false
        }
        const before = label.side
        const place = (badged: boolean) =>
          label.sides.some((side) => {
            label.side = side
            label.badged = badged
            return this.fits(label, k, placed)
          })
        const found =
          (label.ends.length > 0 && k > BIG_FROM && place(true)) || place(false)
        if (!found) {
          label.side = before
        } else if (label.side !== before) {
          label.alpha = 0
        }
        return found
      })
    )
  }

  /** Draws one frame; true while names are still fading in or out. */
  draw(
    view: View,
    size: { width: number; height: number; ratio: number },
    chosen: { stop: string | null; lines: ReadonlySet<string> | null },
    step: number
  ): boolean {
    const { context: c, colours, fonts } = this
    const { k } = view
    this.layOut(k)
    c.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
    c.clearRect(0, 0, size.width, size.height)
    c.translate(size.width / 2 - view.x * k, size.height / 2 - view.y * k)
    c.textBaseline = "middle"
    this.drawNumbers(view, size, chosen.lines)
    let fading = false
    c.textAlign = "left"
    for (const label of this.labels) {
      const isChosen = label.stop === chosen.stop
      const onLine =
        !chosen.lines || label.dots.some(({ broj }) => chosen.lines?.has(broj))
      const goal = (this.shown.has(label) && onLine) || isChosen ? 1 : 0
      const gap = goal - label.alpha
      label.alpha += Math.sign(gap) * Math.min(Math.abs(gap), step)
      fading ||= label.alpha !== goal
      if (label.alpha === 0) {
        continue
      }
      const { x, y, angle } = this.origin(label, k)
      c.save()
      c.translate(x, y)
      c.rotate(angle)
      c.globalAlpha = label.alpha
      c.font = fonts[this.font(label, k)]
      c.lineWidth = 4
      c.lineJoin = "round"
      c.strokeStyle = colours.paper
      c.strokeText(label.text, 0, 0)
      c.fillStyle = isChosen
        ? colours.chosen
        : label.rank === 2
          ? colours.muted
          : colours.ink
      c.fillText(label.text, 0, 0)
      if (label.badged) {
        this.drawBadges(label, label.widths[this.font(label, k)])
      }
      c.restore()
    }
    return fading
  }

  private drawBadges({ ends }: Label, after: number) {
    const { context: c, colours, fonts, skeleton } = this
    c.font = fonts.small
    c.textAlign = "center"
    ends.forEach((broj, i) => {
      const x = after + BADGE.before + i * (BADGE.width + BADGE.gap)
      c.fillStyle = skeleton.colours[broj]
      c.fillRect(x, -BADGE.height / 2, BADGE.width, BADGE.height)
      c.fillStyle = isLight(skeleton.colours[broj])
        ? colours.ink
        : colours.paper
      c.fillText(broj, x + BADGE.width / 2, 0.5)
    })
    c.textAlign = "left"
  }

  private drawNumbers(
    { x, y, k }: View,
    { width, height }: { width: number; height: number },
    lines: ReadonlySet<string> | null
  ) {
    const c = this.context
    c.font = this.fonts.small
    c.textAlign = "center"
    c.fillStyle = this.colours.muted
    c.fillText("Sava", this.river.x * k, this.river.y * k)
    if (k < NUMBERS_FROM) {
      return
    }
    c.globalAlpha = Math.min(1, k - NUMBERS_FROM)
    for (const n of this.numbers) {
      const onScreen =
        Math.abs(n.x - x) * k < width / 2 + 20 &&
        Math.abs(n.y - y) * k < height / 2 + 20
      if (onScreen && (!lines || lines.has(n.broj))) {
        c.fillStyle = n.dark ? this.colours.ink : this.colours.paper
        c.fillText(n.broj, n.x * k, n.y * k + 0.5)
      }
    }
    c.globalAlpha = 1
  }
}
