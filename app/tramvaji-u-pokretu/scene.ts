import { color } from "@/lib/design-tokens"

import { sampleAt } from "./geometry"
import type { Mark, Point, TramMap } from "./geometry"
import { Names } from "./names"
import type { Box, Fonts, Picked, PlacedName, Room } from "./names"
import { Plates } from "./plates"
import type { Plate } from "./plates"
import type { Skeleton } from "./skeleton"
import type { TramLight, View } from "./view"

/**
 * "The street is the line." Seven lines on Ilica share two rails, so Ilica is
 * drawn once, and what tells its lines apart is what tells them apart in the
 * street: the number on the tram. One thing leads at each zoom: the streets
 * with the whole town on screen, the trams' numbers in the centre, the stops
 * up close. What is picked leads at any zoom, and the rest steps back.
 */

export interface Size {
  width: number
  height: number
}

/** From this zoom on trams have numbers; below it they are marks. */
const NUMBERS_FROM = 5.6
const SEAM = 0.35
const RAILS_FROM = 11
const STOPS_FROM = 11

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v))
export const hasNumbers = (k: number) => k >= NUMBERS_FROM

/** Pixels from the middle of a street to its kerb, and to each rail. */
const half = (k: number) => clamp(2.4 + k * 0.8, 5, 18)
const rail = (k: number) => half(k) * 0.5
/** A picked line is drawn wider than its street. */
const ledHalf = (k: number) => half(k) * 1.3

/** What names have to stay clear of: the plates, or the street alone. */
const roomAt = (k: number, plated: boolean): Room => {
  const kerb = half(k)
  return plated
    ? { flat: Math.max(kerb, 16), upright: Math.max(kerb, 22) }
    : { flat: kerb * 1.3, upright: kerb * 1.3 }
}

type Context = CanvasRenderingContext2D

export class Scene {
  private names: Names
  private plates: Plates
  private arrows: Plates
  private all: Path2D
  private lines = new Map<string, Path2D>()
  private sprites = new Map<string, HTMLCanvasElement>()
  /** Plates as last drawn, in pixels before panning. */
  private standing: Array<Plate> = []
  /** 0 to 1 as the numbers take over from the marks. */
  numbers = 1

  constructor(
    private map: TramMap,
    private skeleton: Skeleton,
    private fonts: Fonts,
    measure: Context
  ) {
    this.names = new Names(map, skeleton, fonts, measure)
    this.plates = new Plates(map)
    this.arrows = new Plates(map, true)
    this.all = this.path(Object.keys(map.tracks))
  }

  private path(lines: ReadonlyArray<string>): Path2D {
    const path = new Path2D()
    for (const broj of lines) {
      this.map.tracks[broj].samples.forEach(({ x, y }, i) =>
        i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)
      )
    }
    return path
  }

  /** The streets that lead now: one line's, a stop's, or all of them. */
  private leading({ line, stop }: Picked): Path2D {
    if (line === null && stop === null) {
      return this.all
    }
    const key = line ?? `stop ${stop}`
    const known = this.lines.get(key)
    const path = known ?? this.path(this.linesOf({ line, stop }))
    this.lines.set(key, path)
    return path
  }

  private linesOf({ line, stop }: Picked): Array<string> {
    if (line !== null) {
      return [line]
    }
    return this.map.marks.flatMap((mark) =>
      mark.stop === stop ? mark.lines.map(({ broj }) => broj) : []
    )
  }

  /** All that stays put while trams move. */
  drawGround(c: Context, view: View, size: Size, picked: Picked) {
    const { k } = view
    c.fillStyle = color.ground
    c.fillRect(0, 0, size.width, size.height)
    const free = picked.line === null && picked.stop === null
    c.save()
    c.translate(size.width / 2 - view.x * k, size.height / 2 - view.y * k)
    c.scale(k, k)
    this.drawLand(c)
    c.lineJoin = "round"
    c.lineWidth = (half(k) * 2) / k
    if (!free) {
      c.strokeStyle = color.surfaceBlue
      c.stroke(this.all)
    }
    if (picked.line !== null) {
      c.lineWidth = (ledHalf(k) * 2) / k
    }
    const leading = this.leading(picked)
    const pale = picked.line === null ? this.numbers : 0
    c.strokeStyle = color.zgBlue
    if (pale < 1) {
      c.stroke(leading)
    }
    if (pale > 0) {
      c.globalAlpha = pale
      c.strokeStyle = color.bluePale
      c.stroke(leading)
      c.globalAlpha = 1
    }
    if (k >= RAILS_FROM) {
      this.drawRails(c, k, picked)
    }
    this.drawStops(c, k, picked)
    c.restore()
    this.drawNames(c, view, size, picked)
  }

  private drawLand(c: Context) {
    c.lineJoin = "miter"
    c.lineWidth = 9
    c.strokeStyle = color.surfaceBlue
    c.beginPath()
    for (const [x, y] of this.skeleton.sava) {
      c.lineTo(x, y)
    }
    c.stroke()
    c.fillStyle = color.surfaceBlue
    for (const park of this.skeleton.parks) {
      c.fillRect(...park)
    }
  }

  private drawRails(c: Context, k: number, picked: Picked) {
    c.save()
    c.globalAlpha = clamp((k - RAILS_FROM) / 3, 0, 1)
    c.lineWidth = 1 / k
    c.strokeStyle = color.ground
    for (const side of [1, -1]) {
      const path = new Path2D()
      for (const broj of picked.line === null
        ? Object.keys(this.map.tracks)
        : [picked.line]) {
        this.map.tracks[broj].samples.forEach(({ x, y, nx, ny }, i) => {
          const off = (rail(k) * side) / k
          const to = [x + nx * off, y + ny * off] as const
          if (i === 0) {
            path.moveTo(...to)
          } else {
            path.lineTo(...to)
          }
        })
      }
      c.stroke(path)
    }
    c.restore()
  }

  /** A stop is a white cut across its street; far off only named ones show. */
  private drawStops(c: Context, k: number, picked: Picked) {
    if (picked.line === null && !hasNumbers(k)) {
      return
    }
    const { names } = this.names.at(
      k,
      roomAt(k, this.plated(k, picked)),
      picked
    )
    const named = new Set(names.map(({ stop }) => stop))
    const reach = (picked.line === null ? half(k) : ledHalf(k)) / k
    c.lineCap = "butt"
    c.lineWidth = (picked.line === null ? 2 : 1) / k
    c.strokeStyle = color.ground
    c.beginPath()
    for (const { stop, lines, x, y, nx, ny } of this.map.marks) {
      const calls =
        picked.line === null || lines.some(({ broj }) => broj === picked.line)
      if (calls && (named.has(stop) || k >= STOPS_FROM)) {
        c.moveTo(x - nx * reach, y - ny * reach)
        c.lineTo(x + nx * reach, y + ny * reach)
      }
    }
    c.stroke()
  }

  private plated(k: number, picked: Picked) {
    return picked.line === null && hasNumbers(k)
  }

  private drawNames(c: Context, view: View, size: Size, picked: Picked) {
    const { k } = view
    const room = roomAt(k, this.plated(k, picked))
    const { names, streets } = this.names.at(k, room, picked)
    const left = size.width / 2 - view.x * k
    const top = size.height / 2 - view.y * k
    c.textBaseline = "alphabetic"
    for (const name of names) {
      c.globalAlpha = inside(name.box, left, top, size)
      if (c.globalAlpha > 0) {
        this.drawName(c, name, left + name.x, top + name.box.y0)
      }
    }
    c.globalAlpha = 1
    c.font = this.fonts.small
    c.textAlign = "center"
    c.fillStyle = color.zgBlue
    for (const { text, px, py, side } of streets) {
      c.save()
      c.translate(left + px, top + py)
      if (side === "left" || side === "right") {
        c.rotate(-Math.PI / 2)
      }
      c.fillText(text, 0, 4)
      c.restore()
    }
    const [, , [x, y]] = this.skeleton.sava
    c.fillStyle = color.inkMuted
    c.fillText("Sava", left + (x + 41) * k, top + y * k + 4)
  }

  private drawName(c: Context, name: PlacedName, x: number, y: number) {
    const step = name.big ? 18 : 15
    c.textAlign = name.align
    c.font = name.big ? this.fonts.name : this.fonts.small
    c.fillStyle = name.quiet ? color.inkMuted : color.ink
    name.rows.forEach((row, i) => c.fillText(row, x, y + step * (i + 1) - 4))
    if (name.numbers !== null) {
      c.font = this.fonts.small
      c.fillStyle = color.zgBlue
      c.fillText(name.numbers, x, y + step * name.rows.length + 11)
    }
  }

  /** The trams, on a layer of their own. */
  drawTrams(
    c: Context,
    view: View,
    size: Size,
    picked: Picked,
    trams: ReadonlyArray<TramLight>,
    time: number,
    calm: boolean
  ) {
    const { k } = view
    c.clearRect(0, 0, size.width, size.height)
    const left = size.width / 2 - view.x * k
    const top = size.height / 2 - view.y * k
    const only = picked.line ?? picked.stop
    const lines = new Set(this.linesOf(picked))
    const shown =
      only === null ? trams : trams.filter(({ broj }) => lines.has(broj))
    const at = { x: left, y: top }
    if (picked.line === null) {
      const { numbers } = this
      if (numbers < 1) {
        this.drawDashes(c, shown, k, at, 1 - numbers)
      }
      this.standing =
        numbers > 0 ? this.plates.place(shown, k, rail(k), time, calm) : []
      this.drawPlates(c, at, size, numbers)
    } else {
      this.drawArrows(c, shown, k, at, time, calm)
    }
    c.globalAlpha = 1
  }

  private drawPlates(
    c: Context,
    { x: left, y: top }: Point,
    size: Size,
    opacity: number
  ) {
    for (const { x, y, width, height, tram, shown } of this.standing) {
      const [px, py] = [left + x, top + y]
      if (
        px < -width ||
        py < -height ||
        px > size.width + width ||
        py > size.height + height
      ) {
        continue
      }
      const alpha = tram.alpha * opacity
      c.fillStyle = color.zgBlue
      if (shown < 1) {
        c.globalAlpha = alpha * (1 - shown)
        c.fillRect(px - 2.5, py - 2.5, 5, 5)
      }
      c.globalAlpha = alpha * shown
      // A hair larger, so that plates in a row close up into one.
      c.fillRect(
        px - width / 2 - SEAM,
        py - height / 2 - SEAM,
        width + SEAM * 2,
        height + SEAM * 2
      )
      c.drawImage(this.number(tram.broj, c), px - 10, py - 7, 20, 14)
    }
  }

  /** Whether plates are still settling, so that the next frame matters. */
  get busy() {
    return this.plates.busy || this.arrows.busy
  }

  /** From afar a tram is a white dash on its rail. */
  private drawDashes(
    c: Context,
    trams: ReadonlyArray<TramLight>,
    k: number,
    { x: left, y: top }: Point,
    alpha: number
  ) {
    c.strokeStyle = color.ground
    c.lineWidth = 2.5
    for (const { broj, s, forward, alpha: own } of trams) {
      const p = sampleAt(this.map.tracks[broj], s)
      const side = (forward ? 1 : -1) * rail(k)
      const x = left + p.x * k + p.nx * side
      const y = top + p.y * k + p.ny * side
      c.globalAlpha = own * alpha
      c.beginPath()
      c.moveTo(x - p.ny * 3, y + p.nx * 3)
      c.lineTo(x + p.ny * 3, y - p.nx * 3)
      c.stroke()
    }
  }

  /** On a picked line every tram has the same number, so it shows the way it
   *  goes instead. */
  private drawArrows(
    c: Context,
    trams: ReadonlyArray<TramLight>,
    k: number,
    { x: left, y: top }: Point,
    time: number,
    calm: boolean
  ) {
    const wide = clamp(ledHalf(k) * 0.36, 2.6, 5)
    const long = 6
    this.standing = this.arrows.place(trams, k, ledHalf(k) / 2, time, calm)
    c.fillStyle = color.ground
    for (const { tram, x, y, dx, dy } of this.standing) {
      c.globalAlpha = tram.alpha
      const to = (along: number, across: number) =>
        c.lineTo(
          left + x + dx * along - dy * across,
          top + y + dy * along + dx * across
        )
      c.beginPath()
      to(-long, -wide)
      to(long - wide, -wide)
      to(long, 0)
      to(long - wide, wide)
      to(-long, wide)
      c.fill()
    }
  }

  /** White figures drawn once per line: text is the dear part of a frame. */
  private number(broj: string, c: Context): HTMLCanvasElement {
    const ratio = c.getTransform().a
    const key = `${broj} ${ratio}`
    const known = this.sprites.get(key)
    if (known) {
      return known
    }
    const canvas = document.createElement("canvas")
    canvas.width = 20 * ratio
    canvas.height = 14 * ratio
    const own = canvas.getContext("2d")
    if (own) {
      own.scale(ratio, ratio)
      own.font = this.fonts.smallBold
      own.textAlign = "center"
      own.fillStyle = color.ground
      own.fillText(broj, 10, 11.3)
    }
    this.sprites.set(key, canvas)
    return canvas
  }

  /** The line of the tram under a finger. */
  tramAt(p: Point, view: View, reach: number): string | null {
    const { k } = view
    const near = this.standing
      .map(({ tram, x, y, width, height }) => ({
        broj: tram.broj,
        d: Math.max(
          Math.abs(x - p.x * k) - width / 2,
          Math.abs(y - p.y * k) - height / 2
        ),
      }))
      .filter(({ d }) => d <= reach)
      .toSorted((a, b) => a.d - b.d)
    return near.length > 0 ? near[0].broj : null
  }

  /** The stop under a finger, among those on screen at this zoom. */
  stopAt(p: Point, view: View, picked: Picked, reach: number): string | null {
    const { k } = view
    const { names } = this.names.at(
      k,
      roomAt(k, this.plated(k, picked)),
      picked
    )
    const [x, y] = [p.x * k, p.y * k]
    const name = names.find(
      ({ box }) =>
        x > box.x0 - 6 && x < box.x1 + 6 && y > box.y0 - 6 && y < box.y1 + 6
    )
    if (name) {
      return name.stop
    }
    const near = this.map.marks
      .map((mark: Mark) => ({
        stop: mark.stop,
        d: Math.hypot(mark.x - p.x, mark.y - p.y) * k,
      }))
      .filter(({ d }) => d <= reach)
      .toSorted((a, b) => a.d - b.d)
    return near.length > 0 ? near[0].stop : null
  }

  /** What the calm limits are checked against. */
  census(view: View, size: Size, picked: Picked) {
    const { k } = view
    const left = size.width / 2 - view.x * k
    const top = size.height / 2 - view.y * k
    const room = roomAt(k, this.plated(k, picked))
    const { names, streets } = this.names.at(k, room, picked)
    const onScreen = (x: number, y: number) =>
      x > 0 && y > 0 && x < size.width && y < size.height
    return {
      labels:
        names.filter(({ box }) => inside(box, left, top, size) > 0).length +
        streets.filter(({ px, py }) => onScreen(left + px, top + py)).length,
      plates: this.standing.filter(({ x, y }) => onScreen(left + x, top + y)),
    }
  }
}

/** The page's own buttons stand over the top of the map. */
const HEADER = 58

/** Names fade before they are cut at the edge of the screen or the header. */
function inside(box: Box, left: number, top: number, size: Size): number {
  const spare = Math.min(
    box.x0 + left - 6,
    size.width - 6 - box.x1 - left,
    box.y0 + top - HEADER,
    size.height - 6 - box.y1 - top
  )
  return clamp(spare / 8 + 1, 0, 1)
}
