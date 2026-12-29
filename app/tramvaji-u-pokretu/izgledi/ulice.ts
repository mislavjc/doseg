import { hhmm } from "@/app/linije/departures"

import { buildTramMap, sampleAt } from "../geometry"
import type { Ribbon, Sample, TramMap } from "../geometry"
import type { Skeleton } from "../skeleton"
import type { TramLight } from "../view"
import {
  BLUE,
  INK,
  inUnits,
  MUTED,
  NAVY,
  PALE,
  PAPER,
  pathOf,
  polyline,
  px,
  Rails,
  SAVA,
  text,
  WASH,
} from "./canvas"
import type { Fonts, Frame, Look } from "./canvas"
import { Names, visible } from "./names"
import type { Name, Street } from "./names"
import { hours, lineRow, panel } from "./panel"
import { streets } from "./skeletons"

/**
 * "The street is the line." Seven lines on Ilica share two rails, so Ilica is
 * drawn once: a band of enamel, like the plate on its corner house, with a
 * rail for each way. What tells the lines apart is what tells them apart in
 * the street, the number on the tram.
 */

const NUMBERS_FROM = 5.5
const PLATE = { width: 19, height: 14 }
/** One tram in this many keeps its number when the whole town is on screen. */
const SAMPLE = 7

/** Pixels from the middle of a street to its kerb. */
const half = (k: number) => Math.max(4.5, Math.min(22, k * 1.6))
const rail = (k: number) => half(k) * 0.5

const street = (
  what: string,
  x: number,
  y: number,
  long: number,
  side: 1 | -1,
  upright = false
): Street => ({ text: what, x, y, long, side, upright })

/** Clear of the plates, which stand wider than an upright street. */
const streetName = (k: number, upright: boolean) =>
  Math.max(half(k) + 16, upright ? 30 : 0)

/** Names from ZET's own network map. */
const STREETS: Array<Street> = [
  street("Ilica", -28, 0, 9, 1),
  street("Ilica", -15.5, 0, 9, -1),
  street("Vlaška", 15.5, 0, 9, 1),
  street("Maksimirska", 33, 0, 12, 1),
  street("Dubrava", 46, 0, 12, 1),
  street("Ozaljska", -31, 29, 14, 1),
  street("Mihanovićeva", -13.5, 29, 13, 1),
  street("Branimirova", 14.5, 29, 13, -1),
  street("Ulica grada Vukovara", 1, 47, 34, 1),
  street("Ulica grada Vukovara", 36, 47, 24, 1),
  street("Horvaćanska", -36, 69.5, 20, -1),
  street("Avenija Dubrovnik", 1, 88, 26, -1),
  street("Zvonimirova", 31, 17, 12, 1),
  street("Frankopanska", -21, 10.5, 14, 1, true),
  street("Savska", -21, 38, 14, 1, true),
  street("Savska", -21, 60, 14, 1, true),
  street("Praška", -6, 11, 12, -1, true),
  street("Draškovićeva", 6, 19.5, 14, 1, true),
  street("Ribnjak", 6, -8, 8, 1, true),
  street("Šubićeva", 23, 8, 12, -1, true),
  street("Držićeva", 23, 38, 14, -1, true),
  street("Držićeva", 23, 53.5, 14, -1, true),
]

/** The squares and the garden of Lenuci's horseshoe, which the trams pass. */
const HORSESHOE: Array<[number, number, number, number]> = [
  [-16.6, 11.4, 4, 5.4],
  [-16.6, 17.8, 4, 3],
  [-16.6, 21.8, 4, 2.6],
  [-16.6, 34, 9.4, 4],
  [-2.8, 9.6, 4, 6.2],
  [-2.8, 16.8, 4, 3.2],
  [-2.8, 21, 4, 3.4],
]

function drawGround({ c }: Frame) {
  c.lineJoin = "miter"
  c.lineWidth = 9
  c.strokeStyle = WASH
  c.stroke(polyline(SAVA))
  c.fillStyle = WASH
  for (const [x, y, w, h] of HORSESHOE) {
    c.fillRect(x, y, w, h)
  }
}

interface Platform {
  at: Sample
  hub: boolean
  lines: Set<string>
  /** Sides of the street where nothing else runs. */
  sides: Array<1 | -1>
}

/** Where one boards: an island beside each rail, once per stop and street. */
function platforms(map: TramMap): Array<Platform> {
  const all = Object.values(map.ribbons)
  return map.marks.map(({ hub, dots }) => {
    const at = sampleAt(map.ribbons[dots[0].broj], dots[0].s)
    const sides = ([1, -1] as const).filter((side) => {
      const [x, y] = [at.x + at.nx * side * 2.9, at.y + at.ny * side * 2.9]
      return !all.some((ribbon) => near(ribbon, x, y) < 2.3)
    })
    return { at, hub, sides, lines: new Set(dots.map(({ broj }) => broj)) }
  })
}

function near({ samples }: Ribbon, x: number, y: number): number {
  return Math.min(
    ...samples.slice(1).map((b, i) => {
      const a = samples[i]
      const long = b.s - a.s
      const t = ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / long ** 2
      const at = Math.max(0, Math.min(1, t))
      return Math.hypot(a.x + (b.x - a.x) * at - x, a.y + (b.y - a.y) * at - y)
    })
  )
}

function drawPlatforms(f: Frame, all: Array<Platform>) {
  const { c, view, line } = f
  const { k } = view
  const wide = Math.max(1.5, Math.min(4, k * 0.4))
  const out = half(k) + 1.5 + wide / 2
  c.lineWidth = wide / k
  c.lineCap = "butt"
  for (const { at, hub, sides, lines } of all) {
    if (k < 5 && !hub && !line) {
      continue
    }
    c.strokeStyle = !line || lines.has(line) ? BLUE : PALE
    const long = hub ? 1.1 : wide / k / 2
    c.beginPath()
    for (const side of sides) {
      const [x, y] = [
        at.x + (at.nx * side * out) / k,
        at.y + (at.ny * side * out) / k,
      ]
      c.moveTo(x - at.ny * long, y + at.nx * long)
      c.lineTo(x + at.ny * long, y - at.nx * long)
    }
    c.stroke()
  }
}

function drawStreets(f: Frame, map: TramMap) {
  const { c, line, view } = f
  const { k } = view
  const all = Object.values(map.ribbons)
  const chosen = line === null ? all : [map.ribbons[line]]
  c.lineJoin = "round"
  c.lineCap = "butt"
  const draw = (ribbons: Array<Ribbon>, colour: string, rails: number) => {
    c.strokeStyle = colour
    c.lineWidth = (half(k) * 2) / k
    c.stroke(pathOf(ribbons))
    const both = new Path2D()
    both.addPath(pathOf(ribbons, rail(k) / k))
    both.addPath(pathOf(ribbons, -rail(k) / k))
    c.lineWidth = Math.max(0.75, Math.min(1.5, k * 0.14)) / k
    c.strokeStyle = PAPER
    c.globalAlpha = rails
    c.stroke(both)
    c.globalAlpha = 1
  }
  if (line) {
    draw(all, PALE, 1)
  }
  draw(chosen, BLUE, 0.7)
}

/** With the whole town on screen a tram is a dash on its rail. */
function drawDashes(f: Frame, map: TramMap, trams: Array<TramLight>) {
  const { c, view } = f
  const { k } = view
  c.lineWidth = Math.max(2.5, rail(k) * 0.9) / k
  c.lineCap = "butt"
  c.strokeStyle = PAPER
  for (const { broj, s, forward, alpha } of trams) {
    const p = sampleAt(map.ribbons[broj], s)
    const side = ((forward ? 1 : -1) * rail(k)) / k
    const long = 3.5 / k
    const [x, y] = [p.x + p.nx * side, p.y + p.ny * side]
    c.globalAlpha = alpha
    c.beginPath()
    c.moveTo(x - p.ny * long, y + p.nx * long)
    c.lineTo(x + p.ny * long, y - p.nx * long)
    c.stroke()
  }
  c.globalAlpha = 1
}

function drawPlates(f: Frame, rails: Rails, trams: Array<TramLight>) {
  const { c, view, fonts, time, line } = f
  const { width, height } = PLATE
  for (const { tram, ...p } of rails.place(trams, view.k, PLATE, time)) {
    const at = px(f, p)
    const [x, y] = [
      Math.round((at.x - width / 2) * 2) / 2,
      Math.round((at.y - height / 2) * 2) / 2,
    ]
    c.globalAlpha = tram.alpha
    const [edge, fill] = line ? [PAPER, NAVY] : [BLUE, PAPER]
    c.fillStyle = edge
    c.fillRect(x - 1, y - 1, width + 2, height + 2)
    c.fillStyle = fill
    c.fillRect(x, y, width, height)
    text(
      c,
      tram.broj,
      x + width / 2,
      y + height / 2 + 4.3,
      fonts.smallBold,
      line ? PAPER : BLUE,
      "center"
    )
  }
  c.globalAlpha = 1
}

function drawTrams(f: Frame, map: TramMap, rails: Rails) {
  const { line, view } = f
  const trams = f.trams.filter(({ broj }) => line === null || broj === line)
  if (view.k >= NUMBERS_FROM || line) {
    drawPlates(f, rails, trams)
    return
  }
  const numbered = trams.filter(({ nth }) => nth % SAMPLE === 0)
  inUnits(f, () =>
    drawDashes(
      f,
      map,
      trams.filter(({ nth }) => nth % SAMPLE !== 0)
    )
  )
  drawPlates(f, rails, numbered)
}

function drawNames(f: Frame, names: Names) {
  const { c, view, fonts, line, stop } = f
  const { k } = view
  const placed = names.at(k, line)
  for (const n of placed.names) {
    const at = {
      x: n.box.x0 - view.x * k + f.width / 2,
      y: n.box.y0 - view.y * k + f.height / 2,
    }
    c.globalAlpha = visible(at, n.box, f)
    if (c.globalAlpha === 0) {
      continue
    }
    const x = n.x - n.box.x0 + at.x
    const font = n.big ? fonts.name : fonts.small
    const colour = n.stop === stop ? BLUE : n.rank === 3 ? MUTED : INK
    const step = n.big ? 18 : 15
    n.rows.forEach((row, i) =>
      text(c, row, x, at.y + step * (i + 1) - 4, font, colour, n.align, PAPER)
    )
    if (n.list) {
      const y = at.y + step * n.rows.length + 11
      text(c, listOf(n), x, y, fonts.small, BLUE, n.align, PAPER)
    }
  }
  for (const s of placed.streets) {
    const p = px(f, s)
    const away = streetName(k, s.upright ?? false) * s.side
    c.globalAlpha = 1
    c.save()
    c.translate(p.x + (s.upright ? away : 0), p.y + (s.upright ? 0 : away))
    if (s.upright) {
      c.rotate(-Math.PI / 2)
    }
    text(c, s.text, 0, 4, fonts.small, BLUE, "center", PAPER)
    c.restore()
  }
  c.globalAlpha = 1
}

/** The day is a street too, and the time is the plate that runs on it. */
function drawPanel(f: Frame, lines: Array<string>) {
  const { c, fonts, minute } = f
  const strip = panel(f, "utorak, 29. 12.", false)
  lineRow(f, lines)
  c.fillStyle = BLUE
  c.fillRect(strip.x, strip.y + 7, strip.width, 20)
  c.fillStyle = PAPER
  c.globalAlpha = 0.7
  c.fillRect(strip.x, strip.y + 16.5, strip.width, 1)
  c.globalAlpha = 1
  const x = Math.round(strip.at(minute))
  c.fillStyle = BLUE
  c.fillRect(x - 23, strip.y + 5, 46, 24)
  c.fillStyle = PAPER
  c.fillRect(x - 21, strip.y + 7, 42, 20)
  const time = hhmm(Math.floor(minute))
  text(c, time, x, strip.y + 21.3, fonts.smallBold, BLUE, "center")
  hours(f, strip, strip.y + 44)
}

const listOf = ({ lines }: Name) => lines.join(" ")

export function ulice(
  skeleton: Skeleton,
  fonts: Fonts,
  c: CanvasRenderingContext2D
): Look {
  const laid = streets(skeleton)
  const map = buildTramMap(laid)
  const islands = platforms(map)
  const rails = new Rails(map, (k, plate, dx, dy) =>
    Math.max(
      rail(k),
      (Math.abs(dx) * (plate.height + 1)) / 2 +
        (Math.abs(dy) * (plate.width + 1)) / 2
    )
  )
  const names = new Names(
    map,
    laid,
    fonts,
    c,
    {
      half: (k) => half(k) + 5,
      gap: 3,
      street: streetName,
      beside: (k) => (k >= NUMBERS_FROM ? 22 : 0),
      bigFrom: 5.5,
      from: [0, 0, 5.5, 13],
      numbers: (name, _, line) => {
        const { font } = c
        c.font = fonts.small
        const { width } = c.measureText(listOf(name))
        c.font = font
        return name.rank < 2 && line === null
          ? { width, height: 15 }
          : { width: 0, height: 0 }
      },
    },
    STREETS
  )
  return {
    map,
    skeleton: laid,
    opening: { x0: -24.5, x1: 26.5, y0: -9, y1: 45 },
    paint: (f) => {
      f.c.fillStyle = PAPER
      f.c.fillRect(0, 0, f.width, f.height)
      inUnits(f, () => {
        drawGround(f)
        drawPlatforms(f, islands)
        drawStreets(f, map)
      })
      const sava = px(f, { x: -13, y: 79 })
      text(f.c, "Sava", sava.x, sava.y + 4, fonts.small, MUTED, "center")
      drawTrams(f, map, rails)
      drawNames(f, names)
      drawPanel(f, Object.keys(map.ribbons))
    },
  }
}
