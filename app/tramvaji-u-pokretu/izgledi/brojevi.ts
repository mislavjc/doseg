import { buildTramMap } from "../geometry"
import type { TramMap } from "../geometry"
import type { Skeleton } from "../skeleton"
import {
  BLUE,
  INK,
  inUnits,
  MUTED,
  PALE,
  PAPER,
  pathOf,
  px,
  Rails,
  SAVA,
  text,
} from "./canvas"
import type { Fonts, Frame, Look } from "./canvas"
import { Names, visible } from "./names"
import type { Name } from "./names"
import { lineRow, panel } from "./panel"
import { threads } from "./skeletons"

/**
 * "The stop is its numbers." ZET's own folding map of 1982 drew each stop as
 * a strip of small boxes with the numbers that call there. Here the strip is
 * alive: a box fills while its tram stands at the stop, and between stops the
 * filled box travels along the line's thread.
 */

const BOXES_FROM = 13
const MAX_BOX = 22

function hatch(f: Frame) {
  const { c, view } = f
  c.save()
  const bank = new Path2D()
  SAVA.forEach(([x, y], i) =>
    i ? bank.lineTo(x, y - 4) : bank.moveTo(x, y - 4)
  )
  SAVA.toReversed().forEach(([x, y]) => bank.lineTo(x, y + 4))
  bank.closePath()
  c.clip(bank)
  c.lineWidth = 1 / view.k
  c.strokeStyle = PALE
  c.beginPath()
  const step = Math.max(4 / view.k, 0.5)
  for (let y = 30; y < 190; y += step) {
    c.moveTo(-200, y)
    c.lineTo(200, y)
  }
  c.stroke()
  c.restore()
}

function drawThreads(f: Frame, map: TramMap) {
  const { c, view, line } = f
  c.lineJoin = "miter"
  c.lineWidth = Math.max(1, Math.min(1.5, view.k * 0.12)) / view.k
  c.strokeStyle = line ? PALE : BLUE
  c.stroke(pathOf(Object.values(map.ribbons)))
  if (line) {
    c.strokeStyle = BLUE
    c.lineWidth = 2 / view.k
    c.stroke(pathOf([map.ribbons[line]]))
  }
}

function drawBoxes(f: Frame, map: TramMap) {
  const { c, view, fonts, line } = f
  const { k } = view
  const open = k >= BOXES_FROM
  const size = open ? Math.min(MAX_BOX, k) : 0
  c.lineWidth = 1
  for (const { hub, dots } of map.marks) {
    if (!open && k < 5 && !hub) {
      continue
    }
    for (const dot of dots) {
      const at = px(f, dot)
      if (
        at.x < -30 ||
        at.y < -30 ||
        at.x > f.width + 30 ||
        at.y > f.height + 30
      ) {
        continue
      }
      const quiet = line !== null && line !== dot.broj
      const s = open ? size : Math.max(2, Math.min(k - 1, hub ? 5 : 3))
      const x = Math.round(at.x - s / 2) + 0.5
      const y = Math.round(at.y - s / 2) + 0.5
      c.fillStyle = PAPER
      c.strokeStyle = quiet ? PALE : BLUE
      c.fillRect(x, y, s, s)
      c.strokeRect(x, y, s, s)
      const covered = f.trams.some(
        ({ broj, s: tram }) =>
          broj === dot.broj && Math.abs(tram - dot.s) * k < size
      )
      if (open && !covered) {
        text(
          c,
          dot.broj,
          x + s / 2,
          y + s / 2 + 4.3,
          fonts.smallBold,
          quiet ? PALE : BLUE,
          "center"
        )
      }
    }
  }
}

function drawTrams(f: Frame, rails: Rails) {
  const { c, view, fonts, line, time } = f
  const { k } = view
  const open = k >= BOXES_FROM || line !== null
  const size = open
    ? Math.max(15, Math.min(MAX_BOX, k))
    : Math.max(4, Math.min(7, k * 0.95))
  const trams = f.trams.filter(({ broj }) => line === null || broj === line)
  const plate = { width: size, height: size }
  for (const { tram, dx, dy, ...p } of rails.place(trams, k, plate, time)) {
    const at = px(f, p)
    const h = size / 2 + (open ? 0.5 : 0)
    c.globalAlpha = tram.alpha
    if (open) {
      c.fillStyle = PAPER
      c.fillRect(at.x - h - 1.5, at.y - h - 1.5, h * 2 + 3, h * 2 + 3)
    }
    c.fillStyle = BLUE
    c.fillRect(at.x - h, at.y - h, h * 2, h * 2)
    if (open) {
      const nose = 4
      c.beginPath()
      c.moveTo(at.x + dx * (h + nose), at.y + dy * (h + nose))
      c.lineTo(at.x + dx * h - dy * nose, at.y + dy * h + dx * nose)
      c.lineTo(at.x + dx * h + dy * nose, at.y + dy * h - dx * nose)
      c.fill()
      text(c, tram.broj, at.x, at.y + 4.3, fonts.smallBold, PAPER, "center")
    }
  }
  c.globalAlpha = 1
}

const LIST_BOX = 17
/** How close to its stop, in map units, a tram counts as standing there. */
const STANDING = 0.6

/** The lines with a tram standing at each stop now, as "stop line". */
function standing(map: TramMap, f: Frame): Set<string> {
  const at = new Map<string, Array<number>>()
  for (const { broj, s } of f.trams) {
    at.set(broj, [...(at.get(broj) ?? []), s])
  }
  return new Set(
    map.marks.flatMap(({ stop, dots }) =>
      dots
        .filter(({ broj, s }) =>
          at.get(broj)?.some((tram) => Math.abs(tram - s) < STANDING)
        )
        .map(({ broj }) => `${stop} ${broj}`)
    )
  )
}

function drawStrip(
  f: Frame,
  n: Name,
  from: number,
  top: number,
  now: Set<string>
) {
  const { c, fonts, line } = f
  n.lines.forEach((broj, i) => {
    const [x, y] = [
      Math.round(from + i * LIST_BOX) + 0.5,
      Math.round(top) + 0.5,
    ]
    const quiet = line !== null && line !== broj
    const here = !quiet && now.has(`${n.stop} ${broj}`)
    c.fillStyle = here ? BLUE : PAPER
    c.strokeStyle = quiet ? PALE : BLUE
    c.lineWidth = 1
    c.fillRect(x, y, LIST_BOX, 15)
    c.strokeRect(x, y, LIST_BOX, 15)
    if (here && i > 0) {
      c.fillStyle = PAPER
      c.fillRect(x - 0.5, y + 0.5, 1, 14)
    }
    const ink = here ? PAPER : quiet ? PALE : BLUE
    text(c, broj, x + LIST_BOX / 2, y + 11.7, fonts.small, ink, "center")
  })
}

function drawNames(f: Frame, names: Names, map: TramMap) {
  const { c, view, fonts, line, stop } = f
  const { k } = view
  const now = standing(map, f)
  for (const n of names.at(k, line).names) {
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
      const wide = n.lines.length * LIST_BOX
      const part = { left: 0, center: 0.5, right: 1 }[n.align]
      drawStrip(f, n, x - wide * part, at.y + step * n.rows.length + 1, now)
    }
  }
  c.globalAlpha = 1
}

/** The day is a strip of its hours, and the hour it is now is filled. */
function drawPanel(f: Frame, lines: Array<string>) {
  const { c, fonts, minute } = f
  const strip = panel(f, "utorak")
  lineRow(f, lines)
  for (let hour = 4; hour < 25; hour++) {
    const x = Math.round(strip.at(hour * 60)) + 0.5
    const w = Math.round(strip.at(hour * 60 + 60)) + 0.5 - x
    c.fillStyle = PAPER
    c.strokeStyle = BLUE
    c.lineWidth = 1
    c.fillRect(x, strip.y + 4.5, w, 32)
    c.fillStyle = PALE
    const gone = Math.max(0, Math.min(1, (minute - hour * 60) / 60))
    c.fillStyle = gone < 1 ? BLUE : PALE
    c.fillRect(x, strip.y + 4.5, w * gone, 32)
    c.strokeRect(x, strip.y + 4.5, w, 32)
    if (hour % 2 === 0) {
      text(
        c,
        String(hour),
        x + w / 2,
        strip.y + 50,
        fonts.small,
        MUTED,
        "center"
      )
    }
  }
}

export function brojevi(
  skeleton: Skeleton,
  fonts: Fonts,
  c: CanvasRenderingContext2D
): Look {
  const laid = threads(skeleton)
  const map = buildTramMap(laid)
  const rails = new Rails(map, () => 0)
  const names = new Names(map, laid, fonts, c, {
    half: (k) => Math.max(4, Math.min(MAX_BOX, k) / 2 + 1),
    gap: 5,
    street: () => 0,
    beside: () => 0,
    bigFrom: 6,
    from: [0, 0, 5.5, 13],
    numbers: ({ rank, lines }, k, line) =>
      k < BOXES_FROM && rank < 3 && line === null
        ? { width: lines.length * LIST_BOX, height: 19 }
        : { width: 0, height: 0 },
  })
  return {
    map,
    skeleton: laid,
    opening: { x0: -21.4, x1: 3, y0: -4, y1: 34 },
    paint: (f) => {
      f.c.fillStyle = PAPER
      f.c.fillRect(0, 0, f.width, f.height)
      inUnits(f, () => {
        hatch(f)
        drawThreads(f, map)
      })
      const sava = px(f, { x: -12, y: 79 })
      text(f.c, "Sava", sava.x, sava.y + 4, fonts.small, MUTED, "center", PAPER)
      drawBoxes(f, map)
      drawTrams(f, rails)
      drawNames(f, names, map)
      drawPanel(f, Object.keys(map.ribbons))
    },
  }
}
