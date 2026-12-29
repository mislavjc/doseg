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

/** "west" and "east" are above the mark too, reaching out to one side. */
type Side = Exclude<Mark["name"], "none"> | "west" | "east"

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
const NAMED_FROM = [0, 9.5, 14]
const NUMBERS_FROM = 15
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

/** Where a name hangs on its mark: the ribbon nearest to its side. */
function anchor(dots: Mark["dots"], side: Side): Point {
  const upright = side !== "left" && side !== "right"
  const sorted = dots.toSorted((a, b) => (upright ? a.y - b.y : a.x - b.x))
  return side === "down" || side === "right"
    ? sorted[sorted.length - 1]
    : sorted[0]
}

/** Other places to try when the drawn side is taken. */
const ELSEWHERE: Record<Side, Array<Side>> = {
  up: ["up", "over", "west", "east", "down"],
  over: ["over", "west", "east", "up", "down"],
  down: ["down", "over", "west", "east"],
  left: ["left", "right", "over", "down"],
  right: ["right", "left", "over", "down"],
  west: ["west"],
  east: ["east"],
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
      const numbers = mark.dots.flatMap(({ broj, x, y }): Array<LineNumber> => {
        const from = before.dots.find((dot) => dot.broj === broj)
        if (!from) {
          return []
        }
        const middle = { x: (x + from.x) / 2, y: (y + from.y) / 2 }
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
    skeleton: Skeleton,
    private context: CanvasRenderingContext2D,
    private fonts: Fonts,
    private colours: TextColours
  ) {
    this.occupied = new Occupied(map)
    const xs = map.marks.flatMap(({ dots }) => dots.map(({ x }) => x))
    this.edges = [Math.min(...xs) - 3, Math.max(...xs) + 3]
    this.numbers = lineNumbers(map, skeleton.colours)
    this.river = map.river[Math.floor(map.river.length / 2)]
    const ends = new Set(
      map.marks.flatMap(({ stop, dots }) =>
        dots.some(
          ({ broj, s }) => s < 0.01 || s > map.ribbons[broj].length - 0.01
        )
          ? [stop]
          : []
      )
    )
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
            alpha: 0,
          },
        ]
      })
      .toSorted(
        (a, b) =>
          a.rank - b.rank || Number(MAIN.has(b.stop)) - Number(MAIN.has(a.stop))
      )
  }

  /** Hub names are big once there is room for them. */
  private font({ rank }: Label, k: number): keyof Fonts {
    return rank < 2 && k > BIG_FROM ? "name" : "small"
  }

  /** Left end of the text's middle line, before panning. */
  private origin(label: Label, k: number): Point & { angle: number } {
    const { dots, side, widths } = label
    const width = widths[this.font(label, k)]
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
      case "left":
        return { x: x - gap - width, y, angle: 0 }
      case "right":
        return { x: x + gap, y, angle: 0 }
    }
  }

  private quad(label: Label, k: number): Quad {
    const { x, y, angle } = this.origin(label, k)
    const width = label.widths[this.font(label, k)]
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
        const found = label.sides.some((side) => {
          label.side = side
          return this.fits(label, k, placed)
        })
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
      c.restore()
    }
    return fading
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
    c.globalAlpha = Math.min(1, (k - NUMBERS_FROM) / 3)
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
