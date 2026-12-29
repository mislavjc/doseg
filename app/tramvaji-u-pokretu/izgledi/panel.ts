import { hhmm } from "@/app/linije/departures"

import { BLUE, INK, MUTED, PALE, PAPER, text } from "./canvas"
import type { Frame } from "./canvas"

/** The controls under the map, drawn in each look's own material. */

export const PANEL = 150
const EDGE = 12
const DAY_FROM = 4 * 60
const DAY_TO = 25 * 60

export interface Strip {
  x: number
  y: number
  width: number
  /** Where a minute of the day lies along it. */
  at: (minute: number) => number
}

/** The ground of the panel, the time, and the strip the day is drawn on. */
export function panel(f: Frame, note: string, clock = true): Strip {
  const { c, width, height, fonts, minute, trams, line } = f
  const top = height - PANEL
  const wide = Math.min(width, 420)
  c.globalAlpha = 1
  c.fillStyle = PAPER
  c.fillRect(0, top, wide, PANEL)
  c.fillStyle = PALE
  c.fillRect(0, top, wide, 1)
  if (wide < width) {
    c.fillRect(wide, top, 1, PANEL)
  }
  const count = trams.filter((t) => line === null || t.broj === line).length
  if (clock) {
    text(c, hhmm(Math.floor(minute)), EDGE, top + 74, fonts.name, INK)
  }
  const from = clock ? EDGE + 52 : EDGE
  text(c, note, from, top + 74, fonts.small, MUTED)
  text(
    c,
    `${count} na karti`,
    wide - EDGE,
    top + 74,
    fonts.small,
    MUTED,
    "right"
  )
  const [x, long] = [EDGE, wide - EDGE * 2]
  return {
    x,
    y: top + 86,
    width: long,
    at: (m) => x + ((m - DAY_FROM) / (DAY_TO - DAY_FROM)) * long,
  }
}

export function hours(f: Frame, strip: Strip, y: number) {
  for (const hour of [6, 9, 12, 15, 18, 21, 24]) {
    text(
      f.c,
      String(hour),
      strip.at(hour * 60),
      y,
      f.fonts.small,
      MUTED,
      "center"
    )
  }
}

/** Every line's number, to pick one. */
export function lineRow(f: Frame, lines: Array<string>) {
  const { c, width, height, fonts, line } = f
  const wide = Math.min(width, 420) - EDGE * 2
  const one = wide / lines.length
  const top = height - PANEL + 14
  lines.forEach((broj, i) => {
    const x = Math.round(EDGE + i * one) + 0.5
    const w = Math.round(EDGE + (i + 1) * one) + 0.5 - x
    const on = broj === line
    c.lineWidth = 1
    c.fillStyle = on ? BLUE : PAPER
    c.strokeStyle = BLUE
    c.fillRect(x, top + 0.5, w, 36)
    c.strokeRect(x, top + 0.5, w, 36)
    const ink = on ? PAPER : BLUE
    text(c, broj, x + w / 2, top + 23, fonts.smallBold, ink, "center")
  })
}
