import { buildTramMap, sampleAt } from "../geometry"
import type { TramMap } from "../geometry"
import type { Skeleton } from "../skeleton"
import type { Trip } from "../trips"
import type { TramLight } from "../view"
import {
  BLUE,
  INK,
  inUnits,
  MUTED,
  NAVY,
  PAPER,
  polyline,
  px,
  Rails,
  SAVA,
  text,
} from "./canvas"
import type { Fonts, Frame, Look, Plate } from "./canvas"
import { Names, visible } from "./names"
import type { PlacedName } from "./names"
import { hours, lineRow, panel } from "./panel"
import { streets } from "./skeletons"

/**
 * "The street shows the wait." Each side of a street is as dark as its next
 * tram is near: deep blue where one is about to pass, pale where there is
 * time to walk on. The dark runs ahead of every tram and breaks off behind
 * the last one.
 */

const STEPS = [
  { upTo: 2, colour: BLUE },
  { upTo: 5, colour: "#5f8be0" },
  { upTo: 10, colour: "#a9c2f0" },
  { upTo: Infinity, colour: "#e1e8f6" },
]
const CELL = 0.25
const LONGEST = 60
const PLATE = { width: 18, height: 14 }

const half = (k: number) => Math.max(3, Math.min(16, k * 1.05))

interface Way {
  broj: string
  forward: boolean
  /** For each cell along the line, the side of the street it lies on. */
  spots: Array<number>
}

interface Cells {
  ways: Array<Way>
  /** How many different sides of streets there are. */
  spots: number
}

/** Sides of streets, shared by every line that runs there. */
function waysOf(map: TramMap): Cells {
  const ids = new Map<string, number>()
  const ways = Object.values(map.ribbons).flatMap((ribbon) =>
    [true, false].map((forward): Way => {
      const count = Math.floor(ribbon.length / CELL)
      const spots = Array.from({ length: count }, (_, i) => {
        const p = sampleAt(ribbon, (i + 0.5) * CELL)
        const way = forward ? 1 : -1
        const turn = Math.round(Math.atan2(-p.nx * way, p.ny * way) / 0.7854)
        const key = `${Math.round(p.x * 2)} ${Math.round(p.y * 2)} ${(turn + 8) % 8}`
        const id = ids.get(key) ?? ids.size
        ids.set(key, id)
        return id
      })
      return { broj: ribbon.broj, forward, spots }
    })
  )
  return { ways, spots: ids.size }
}

/** Minutes until the next tram, for every side of every street. */
export function waits(
  { ways, spots }: Cells,
  trips: ReadonlyArray<Trip>,
  minute: number,
  only: string | null
): Float32Array {
  const wait = new Float32Array(spots).fill(Infinity)
  const byWay = new Map(ways.map((w) => [`${w.broj} ${w.forward}`, w.spots]))
  for (const { broj, forward, times, at } of trips) {
    if (times[0] > minute + LONGEST) {
      break
    }
    const cells = byWay.get(`${broj} ${forward}`)
    if (
      !cells ||
      times[times.length - 1] < minute ||
      (only !== null && only !== broj)
    ) {
      continue
    }
    for (let i = 1; i < times.length; i++) {
      if (times[i] < minute || at[i] === at[i - 1]) {
        continue
      }
      const [a, b] = [Math.min(at[i - 1], at[i]), Math.max(at[i - 1], at[i])]
      const last = Math.min(cells.length - 1, Math.floor(b / CELL))
      for (let n = Math.floor(a / CELL); n <= last; n++) {
        const share = ((n + 0.5) * CELL - at[i - 1]) / (at[i] - at[i - 1])
        const when =
          times[i - 1] +
          (times[i] - times[i - 1]) * Math.max(0, Math.min(1, share))
        if (when >= minute && when - minute < wait[cells[n]]) {
          wait[cells[n]] = when - minute
        }
      }
    }
  }
  return wait
}

const stepOf = (wait: number) => STEPS.findIndex(({ upTo }) => wait <= upTo)

function drawSides(
  f: Frame,
  map: TramMap,
  ways: Array<Way>,
  wait: Float32Array
) {
  const { c, view } = f
  const { k } = view
  const wide = half(k)
  const paths = STEPS.map(() => new Path2D())
  for (const { broj, forward, spots } of ways) {
    const ribbon = map.ribbons[broj]
    const side = ((forward ? 1 : -1) * (wide / 2 + 0.75)) / k
    const place = (n: number) => {
      const p = sampleAt(ribbon, Math.min(ribbon.length, n * CELL))
      return [p.x + p.nx * side, p.y + p.ny * side] as const
    }
    let from = 0
    for (let n = 1; n <= spots.length; n++) {
      const step = stepOf(wait[spots[from]])
      if (n < spots.length && stepOf(wait[spots[n]]) === step) {
        continue
      }
      paths[step].moveTo(...place(from))
      for (let m = from + 1; m <= n; m++) {
        paths[step].lineTo(...place(m))
      }
      if (n === spots.length) {
        paths[step].lineTo(...place(ribbon.length / CELL))
      }
      from = n
    }
  }
  c.lineCap = "butt"
  c.lineJoin = "bevel"
  c.lineWidth = wide / k
  for (let i = STEPS.length - 1; i >= 0; i--) {
    c.strokeStyle = STEPS[i].colour
    c.stroke(paths[i])
  }
}

/** A stop is a cut across the street. */
function drawStops(f: Frame, map: TramMap) {
  const { c, view, line } = f
  const { k } = view
  const reach = (half(k) + 3) / k
  c.lineWidth = Math.max(1, Math.min(2, k * 0.2)) / k
  c.strokeStyle = PAPER
  c.beginPath()
  for (const { hub, dots } of map.marks) {
    if (
      (k < 6 && !hub) ||
      (line !== null && !dots.some((d) => d.broj === line))
    ) {
      continue
    }
    const { nx, ny } = sampleAt(map.ribbons[dots[0].broj], dots[0].s)
    const { x, y } = dots[0]
    c.moveTo(x - nx * reach, y - ny * reach)
    c.lineTo(x + nx * reach, y + ny * reach)
  }
  c.stroke()
}

function drawTrams(f: Frame, rails: Rails, dots: Rails) {
  const { c, view, fonts, line, time } = f
  const small = view.k < 5.5 && line === null
  const trams = f.trams.filter(({ broj }) => line === null || broj === line)
  const draw = (
    on: Rails,
    some: Array<TramLight>,
    plate: Plate,
    numbered: boolean
  ) => {
    const { width: w, height: h } = plate
    for (const { tram, ...p } of on.place(some, view.k, plate, time)) {
      const at = px(f, p)
      c.globalAlpha = tram.alpha
      c.fillStyle = PAPER
      c.fillRect(at.x - w / 2 - 1, at.y - h / 2 - 1, w + 2, h + 2)
      c.fillStyle = NAVY
      c.fillRect(at.x - w / 2, at.y - h / 2, w, h)
      if (numbered) {
        const { broj } = tram
        text(c, broj, at.x, at.y + 4.3, fonts.smallBold, PAPER, "center")
      }
    }
  }
  const plated = trams.filter(({ nth }) => !small || nth % 7 === 0)
  if (small) {
    const rest = trams.filter(({ nth }) => nth % 7 !== 0)
    draw(dots, rest, { width: 4, height: 4 }, false)
  }
  draw(rails, plated, PLATE, true)
  c.globalAlpha = 1
}

/** Shortest and longest wait among the ways out of a stop. */
function waitAt(
  n: PlacedName,
  map: TramMap,
  ways: Array<Way>,
  wait: Float32Array
): string {
  const all = map.marks
    .filter(({ stop }) => stop === n.stop)
    .flatMap(({ dots }) =>
      dots.flatMap(({ broj, s }) =>
        ways.flatMap((way) =>
          way.broj === broj
            ? [
                wait[
                  way.spots[
                    Math.min(way.spots.length - 1, Math.floor(s / CELL))
                  ]
                ],
              ]
            : []
        )
      )
    )
    .filter((w) => w < LONGEST)
  if (all.length === 0) {
    return "nema"
  }
  const next = Math.floor(Math.min(...all))
  return next === 0 ? "sada" : `za ${next} min`
}

function drawNames(
  f: Frame,
  names: Names,
  minutes: (name: PlacedName) => string
) {
  const { c, view, fonts, line, stop } = f
  const { k } = view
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
      const y = at.y + step * n.rows.length + 11
      text(
        c,
        line ? minutes(n) : n.lines.join(" "),
        x,
        y,
        fonts.small,
        BLUE,
        n.align,
        PAPER
      )
    }
  }
  c.globalAlpha = 1
}

/** The scale is the control: the day in the same four blues. */
function drawPanel(f: Frame, lines: Array<string>, day: Array<number>) {
  const { c, fonts } = f
  const strip = panel(f, "")
  lineRow(f, lines)
  let x = strip.x + 52
  STEPS.forEach(({ colour }, i) => {
    const label = ["2", "5", "10", "više min"][i]
    c.fillStyle = colour
    c.fillRect(x, strip.y - 21, 14, 10)
    text(c, label, x + 18, strip.y - 12, fonts.small, MUTED)
    x += 24 + c.measureText(label).width
  })
  day.forEach((wait, i) => {
    const from = strip.at(240 + i * 30)
    c.fillStyle = STEPS[stepOf(wait)].colour
    c.fillRect(from, strip.y + 6, strip.at(270 + i * 30) - from, 18)
  })
  const now = strip.at(f.minute)
  c.fillStyle = PAPER
  c.fillRect(now - 3, strip.y, 6, 30)
  c.fillStyle = NAVY
  c.fillRect(now - 1.5, strip.y, 3, 30)
  hours(f, strip, strip.y + 44)
}

/** Pixels from the middle of a street to where a plate stands. */
const side = (k: number, { width, height }: Plate, dx: number, dy: number) =>
  Math.max(
    half(k) / 2 + 0.75,
    (Math.abs(dx) * (height + 2) + Math.abs(dy) * (width + 2)) / 2
  )

export function cekanje(
  skeleton: Skeleton,
  fonts: Fonts,
  c: CanvasRenderingContext2D
): Look {
  const laid = streets(skeleton, 1.5)
  const map = buildTramMap(laid)
  const cells = waysOf(map)
  const rails = new Rails(map, side)
  const dots = new Rails(map, side)
  const names = new Names(map, laid, fonts, c, {
    half: (k) => Math.max(half(k) + 4, 15),
    gap: 3,
    street: () => 0,
    beside: (k) => (k >= 5.5 ? 21 : 0),
    bigFrom: 5.5,
    from: [0, 0, 5.5, 13],
    numbers: (name, _, line) => {
      const long = line ? 9 : name.lines.join(" ").length
      return name.rank < (line ? 3 : 2)
        ? { width: long * 7.2, height: 15 }
        : { width: 0, height: 0 }
    },
  })
  let day: Array<number> | null = null
  /** The middling wait on the streets of town through the day. */
  const dayOf = (trips: ReadonlyArray<Trip>) =>
    Array.from({ length: 42 }, (_, i) => {
      const all = waits(cells, trips, 255 + i * 30, null).toSorted()
      return all[Math.floor(all.length / 2)]
    })
  return {
    map,
    skeleton: laid,
    opening: { x0: -24.5, x1: 26.5, y0: -9, y1: 45 },
    paint: (f) => {
      const wait = waits(cells, f.trips, f.minute, f.line)
      const ways = f.line
        ? cells.ways.filter(({ broj }) => broj === f.line)
        : cells.ways
      f.c.fillStyle = PAPER
      f.c.fillRect(0, 0, f.width, f.height)
      inUnits(f, () => {
        f.c.lineJoin = "miter"
        f.c.lineWidth = 9
        f.c.strokeStyle = "#f1f2f3"
        f.c.stroke(polyline(SAVA))
        if (f.line) {
          const none = new Float32Array(cells.spots).fill(Infinity)
          drawSides(f, map, cells.ways, none)
        }
        drawSides(f, map, ways, wait)
        drawStops(f, map)
      })
      const sava = px(f, { x: -13, y: 79 })
      text(f.c, "Sava", sava.x, sava.y + 4, fonts.small, MUTED, "center")
      drawTrams(f, rails, dots)
      drawNames(f, names, (n) => waitAt(n, map, ways, wait))
      day ??= dayOf(f.trips)
      drawPanel(f, Object.keys(map.ribbons), day)
    },
  }
}
