import { sampleAt } from "../geometry"
import type { Mark, Point, Ribbon, Sample, TramMap } from "../geometry"
import type { Trip } from "../trips"
import type { TramLight, View } from "../view"
import type { Skeleton } from "../skeleton"

/** What every look draws with. All text is 16 or 12 px, as on the site. */

export const BLUE = "#0e51c9"
export const NAVY = "#0a2f86"
export const INK = "#0a0a0a"
export const MUTED = "#5d646b"
export const PAPER = "#ffffff"
export const PALE = "#c9d8f5"
export const WASH = "#e6eefb"

export interface Fonts {
  name: string
  body: string
  small: string
  smallBold: string
}

export interface Frame {
  c: CanvasRenderingContext2D
  view: View
  width: number
  height: number
  trams: ReadonlyArray<TramLight>
  fonts: Fonts
  /** The one line picked, or null. */
  line: string | null
  stop: string | null
  /** Moment on the service day, in minutes, and the frame's own clock. */
  minute: number
  /** The whole day's trips, by the minute they start. */
  trips: ReadonlyArray<Trip>
  time: number
}

export interface Look {
  map: TramMap
  skeleton: Skeleton
  /** The part of town a phone opens on. */
  opening: { x0: number; x1: number; y0: number; y1: number }
  paint: (frame: Frame) => void
}

export const px = ({ view, width, height }: Frame, p: Point): Point => ({
  x: (p.x - view.x) * view.k + width / 2,
  y: (p.y - view.y) * view.k + height / 2,
})

/** Draws in map units; line widths too. */
export function inUnits(f: Frame, draw: () => void) {
  const { c, view, width, height } = f
  c.save()
  c.translate(width / 2 - view.x * view.k, height / 2 - view.y * view.k)
  c.scale(view.k, view.k)
  draw()
  c.restore()
}

/** One path of several lines, so that shared street is painted once. */
export function pathOf(ribbons: Iterable<Ribbon>, offset = 0): Path2D {
  const path = new Path2D()
  for (const { samples } of ribbons) {
    samples.forEach((p, i) => {
      const [x, y] = [p.x + p.nx * offset, p.y + p.ny * offset]
      if (i === 0) {
        path.moveTo(x, y)
      } else {
        path.lineTo(x, y)
      }
    })
  }
  return path
}

export function polyline(points: ReadonlyArray<[number, number]>): Path2D {
  const path = new Path2D()
  points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)))
  return path
}

/** The Sava in straight runs: past Prečko, under both bridges, away east. */
export const SAVA: ReadonlyArray<[number, number]> = [
  [-190, 40],
  [-93, 40],
  [-54, 79],
  [6, 79],
  [11, 74],
  [64, 74],
  [170, 180],
]

export interface Placed extends Sample {
  tram: TramLight
  /** Heading along the street. */
  dx: number
  dy: number
}

export interface Plate {
  width: number
  height: number
}

/**
 * Trams on their rails. Two that the timetable puts on one spot stand one
 * behind the other, as they do in the street, and the gap opens and closes
 * gradually.
 */
export class Rails {
  private back = new Map<string, number>()
  private last = 0

  constructor(
    private map: TramMap,
    /** Pixels from the middle of the street to the right-hand rail. */
    private side: (k: number, plate: Plate, dx: number, dy: number) => number
  ) {}

  place(
    trams: ReadonlyArray<TramLight>,
    k: number,
    plate: Plate,
    now: number
  ): Array<Placed> {
    const back = trams.map(() => 0)
    const at = trams.map((tram) => this.put(tram, 0, k, plate))
    for (let round = 0; round < 80; round++) {
      const pushed = settle(at, back, k, plate, this.map)
      if (pushed.size === 0) {
        break
      }
      for (const i of pushed) {
        at[i] = this.put(trams[i], back[i], k, plate)
      }
    }
    // Ease into the queue; a jump in time or the first frame goes straight.
    const share =
      now - this.last > 400 || now < this.last
        ? 1
        : 1 - Math.exp(-(now - this.last) / 220)
    this.last = now
    const before = this.back
    this.back = new Map()
    return trams.map((tram, i) => {
      const was = before.get(tram.id) ?? back[i]
      const is = was + (back[i] - was) * share
      this.back.set(tram.id, is)
      return this.put(tram, is, k, plate)
    })
  }

  private put(tram: TramLight, back: number, k: number, plate: Plate): Placed {
    const ribbon = this.map.ribbons[tram.broj]
    const way = tram.forward ? 1 : -1
    const s = Math.max(0, Math.min(ribbon.length, tram.s - way * back))
    const p = sampleAt(ribbon, s)
    const [dx, dy] = [p.ny * way, -p.nx * way]
    const side = (way * this.side(k, plate, dx, dy)) / k
    return { ...p, x: p.x + p.nx * side, y: p.y + p.ny * side, tram, dx, dy }
  }
}

/** Moves the later of every two overlapping plates back; answers with those
 *  it moved. */
function settle(
  at: Array<Placed>,
  back: Array<number>,
  k: number,
  { width, height }: Plate,
  map: TramMap
): Set<number> {
  const moved = new Set<number>()
  for (let i = 0; i < at.length; i++) {
    for (let j = i + 1; j < at.length; j++) {
      const [a, b] = [at[i], at[j]]
      const [x, y] = [Math.abs(a.x - b.x) * k, Math.abs(a.y - b.y) * k]
      const over = Math.min(width + 1 - x, height + 1 - y)
      const same = a.dx * b.dx + a.dy * b.dy
      if (over <= 0.2 || same < -0.5) {
        continue
      }
      const lead = (a.x - b.x) * (a.dx + b.dx) + (a.y - b.y) * (a.dy + b.dy)
      const later = Math.abs(lead) < 0.01 ? j : lead > 0 ? j : i
      const along = Math.abs(at[later].dx) * (width + 1 - x)
      const up = Math.abs(at[later].dy) * (height + 1 - y)
      const push = Math.max(0.05, Math.min(along + up, over * 1.5) / k)
      const { tram, s } = at[later]
      const { length } = map.ribbons[tram.broj]
      // At its first stop a tram cannot stand further back,
      // nor can one that has moved up for it.
      const first = tram.forward ? s <= 0.01 : s >= length - 0.01
      if (first || back[later] < 0) {
        const ahead = later === i ? j : i
        back[ahead] -= push
        moved.add(ahead)
      } else if (back[later] < 12) {
        back[later] += push
        moved.add(later)
      }
    }
  }
  return moved
}

export function text(
  c: CanvasRenderingContext2D,
  what: string,
  x: number,
  y: number,
  font: string,
  colour: string,
  align: CanvasTextAlign = "left",
  halo?: string
) {
  c.font = font
  c.textAlign = align
  c.textBaseline = "alphabetic"
  if (halo) {
    c.lineWidth = 4
    c.lineJoin = "round"
    c.strokeStyle = halo
    c.strokeText(what, x, y)
  }
  c.fillStyle = colour
  c.fillText(what, x, y)
}

export function linesAt(map: TramMap, stop: string): Array<string> {
  return [
    ...new Set(
      map.marks
        .filter((m) => m.stop === stop)
        .flatMap(({ dots }) => dots.map(({ broj }) => broj))
    ),
  ].toSorted((a, b) => Number(a) - Number(b))
}

export function linesEnding(map: TramMap, stop: string): Array<string> {
  return [
    ...new Set(
      map.marks
        .filter((m) => m.stop === stop)
        .flatMap(({ dots }) =>
          dots
            .filter(
              ({ broj, s }) => s < 0.01 || s > map.ribbons[broj].length - 0.01
            )
            .map(({ broj }) => broj)
        )
    ),
  ].toSorted((a, b) => Number(a) - Number(b))
}

export const middleOf = ({ dots }: Mark): Point => ({
  x: dots.reduce((sum, d) => sum + d.x, 0) / dots.length,
  y: dots.reduce((sum, d) => sum + d.y, 0) / dots.length,
})
