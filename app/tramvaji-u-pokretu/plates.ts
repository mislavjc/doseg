import { sampleAt } from "./geometry"
import type { Point, TramMap } from "./geometry"
import type { TramLight } from "./view"

/**
 * Where the number plates stand. A plate is far longer than the tram it
 * stands for, so trams close together would cover one another. On each side
 * of a street the plates are laid out as one row: each stays as near its tram
 * as the others let it, and those that touch read as one plate, 6 11 17. The
 * row is the least-squares answer, which changes smoothly as trams move, so
 * nothing jumps when a group forms or splits. Where streets cross, the later
 * tram shows a small mark instead of its number until there is room.
 */

const PLATE_HEIGHT = 14
const SHORT = 13
const LONG = 19
/** Along the street, for a mark that points the way of a picked line. */
const MARK = 14
/** White between the plates of the two directions, in pixels. */
const APART = 1.5
/** Plates of different streets keep this far apart; one that gave way waits
 *  for a little more. */
const CLEAR = 1
const CLEAR_AGAIN = 4
const SETTLE_MS = 140
const FADE_MS = 160
/** A shift larger than this in one frame is a jump, and is eased. */
const JUMP = 1.5

export interface Plate extends Point {
  tram: TramLight
  /** The way it goes. */
  dx: number
  dy: number
  width: number
  height: number
  /** 1 when the number shows, 0 when only the mark does. */
  shown: number
}

interface Item {
  tram: TramLight
  /** The row it stands in: street, and which way along it. */
  row: string
  /** 1 if the line's own direction runs with the street's axis. */
  along: 1 | -1
  /** Along the street, in pixels: where the tram is, and room it takes. */
  at: number
  room: number
  /** What the row is ordered by. */
  order: number
}

interface Memory {
  row: string
  shift: number
  /** What is left of a jump. */
  rest: number
  shown: number
  hidden: boolean
}

/** Least-squares places for plates in a row that may touch but not overlap. */
function spread(
  items: ReadonlyArray<{ at: number; room: number }>
): Array<number> {
  let before = 0
  const offsets = items.map(({ room }) => {
    const offset = before + room / 2
    before += room
    return offset
  })
  const blocks: Array<{ sum: number; n: number }> = []
  items.forEach(({ at }, i) => {
    let block = { sum: at - offsets[i], n: 1 }
    for (
      let last = blocks.at(-1);
      last && last.sum / last.n >= block.sum / block.n;
      last = blocks.at(-1)
    ) {
      blocks.pop()
      block = { sum: last.sum + block.sum, n: last.n + block.n }
    }
    blocks.push(block)
  })
  return blocks
    .flatMap(({ sum, n }) => Array.from({ length: n }, () => sum / n))
    .map((start, i) => start + offsets[i])
}

export function overlaps(a: Plate, b: Plate, clear: number): boolean {
  return (
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + clear &&
    Math.abs(a.y - b.y) < (a.height + b.height) / 2 + clear
  )
}

export class Plates {
  private memory = new Map<string, Memory>()
  private last = 0
  private scale = 1

  constructor(
    private map: TramMap,
    /** Marks have no number and keep to their rail. */
    private marks = false
  ) {}

  /** Whether a jump or a fade is still under way. */
  get busy() {
    return [...this.memory.values()].some(
      ({ rest, shown, hidden }) =>
        Math.abs(rest) > 0.3 || (hidden ? shown > 0 : shown < 1)
    )
  }

  /** `rail` is the distance of a rail from the middle of its street. */
  place(
    trams: ReadonlyArray<TramLight>,
    k: number,
    rail: number,
    time: number,
    calm = false
  ): Array<Plate> {
    const dt = Math.max(0, time - this.last)
    // After a pause, or while the scale changes, plates go straight there.
    const straight = calm || dt > 400 || Math.abs(k / this.scale - 1) > 1e-4
    this.last = time
    this.scale = k
    const items = trams.map((tram) => this.item(tram, k))
    const memory = new Map<string, Memory>()
    const plates = rows(items).flatMap((row) => {
      const places = spread(row)
      return row.map((item, i) => {
        const shift = (places[i] - item.at) * item.along
        const was = this.memory.get(item.tram.id)
        const now = remember(was, item.row, shift, straight ? Infinity : dt)
        memory.set(item.tram.id, now)
        return this.plate(item, shift + now.rest, k, rail, now.shown)
      })
    })
    this.memory = memory
    if (!this.marks) {
      this.giveWay(plates, straight ? Infinity : dt)
    }
    return plates
  }

  private item(tram: TramLight, k: number): Item {
    const track = this.map.tracks[tram.broj]
    const leg = track.legs.find(({ to }) => tram.s <= to) ?? track.legs[0]
    const { x, y } = sampleAt(track, tram.s)
    // The tram turns within a corner; the street's own direction does not.
    const [dx, dy] = this.heading(tram.broj, leg.to)
    const flat = Math.abs(dy) < 0.1
    const slanted = !flat && Math.abs(dx) > 0.1
    const along = (flat || slanted ? dx : dy) > 0 ? 1 : -1
    const wide = tram.broj.length > 1 ? LONG : SHORT
    const row = `${leg.corridor} ${along * (tram.forward ? 1 : -1)}`
    const at = (flat ? x : slanted ? x * Math.SQRT2 : y) * k
    const was = this.memory.get(tram.id)
    // Two trams at one place would swap plates with every hair's breadth, so
    // they keep their order until one is a whole plate ahead.
    const kept = was?.row === row ? (was.shift * along) / 2 : 0
    return {
      tram,
      row,
      along,
      at,
      order: at + kept,
      room: this.marks
        ? MARK
        : flat
          ? wide
          : PLATE_HEIGHT * (slanted ? Math.SQRT2 : 1),
    }
  }

  private headings = new Map<string, [number, number]>()

  /** Which way a line runs on the street it leaves at distance `to`. */
  private heading(broj: string, to: number): [number, number] {
    const key = `${broj} ${to}`
    const known = this.headings.get(key)
    if (known) {
      return known
    }
    const track = this.map.tracks[broj]
    const i = track.legs.findIndex((leg) => leg.to === to)
    const from = i === 0 ? 0 : track.legs[i - 1].to
    const { nx, ny } = sampleAt(track, (from + to) / 2)
    const heading: [number, number] = [ny, -nx]
    this.headings.set(key, heading)
    return heading
  }

  private plate(
    { tram }: Item,
    shift: number,
    k: number,
    rail: number,
    shown: number
  ): Plate {
    const track = this.map.tracks[tram.broj]
    const s = Math.max(0, Math.min(track.length, tram.s + shift / k))
    const over = tram.s + shift / k - s
    const { x, y, nx, ny } = sampleAt(track, s)
    // One digit is as wide as two on a north-south street, where plates stack.
    const width =
      tram.broj.length > 1
        ? LONG
        : SHORT + (LONG - SHORT) * Math.min(1, Math.abs(nx) * 2)
    const way = tram.forward ? 1 : -1
    const deep = (Math.abs(ny) * PLATE_HEIGHT + Math.abs(nx) * LONG) / 2 + APART
    const side = way * (this.marks ? rail : Math.max(rail, deep))
    return {
      tram,
      dx: ny * way,
      dy: -nx * way,
      width,
      height: PLATE_HEIGHT,
      shown,
      // Past the end of the line the row goes straight on.
      x: x * k + nx * side + ny * over * k,
      y: y * k + ny * side - nx * over * k,
    }
  }

  /** Where plates of different streets meet, the one listed later yields. */
  private giveWay(plates: Array<Plate>, dt: number) {
    const standing: Array<Plate> = []
    for (const plate of plates.toSorted((a, b) =>
      a.tram.id < b.tram.id ? -1 : 1
    )) {
      const m = this.memory.get(plate.tram.id)
      if (!m) {
        continue
      }
      const clear = m.hidden ? CLEAR_AGAIN : CLEAR
      m.hidden = standing.some((other) => {
        const row = this.memory.get(other.tram.id)?.row
        // In a row they touch; round a corner they could still collide.
        return overlaps(plate, other, row === m.row ? -1 : clear)
      })
      if (!m.hidden) {
        standing.push(plate)
      }
      const step = dt / FADE_MS
      m.shown = m.hidden
        ? Math.max(0, m.shown - step)
        : Math.min(1, m.shown + step)
      plate.shown = m.shown
    }
  }
}

function rows(items: Array<Item>): Array<Array<Item>> {
  const all = new Map<string, Array<Item>>()
  for (const item of items) {
    const row = all.get(item.row)
    if (row) {
      row.push(item)
    } else {
      all.set(item.row, [item])
    }
  }
  return [...all.values()].map((row) =>
    row.toSorted(
      (a, b) => a.order - b.order || (a.tram.id < b.tram.id ? -1 : 1)
    )
  )
}

function remember(
  was: Memory | undefined,
  row: string,
  shift: number,
  dt: number
): Memory {
  if (!was || dt === Infinity) {
    return { row, shift, rest: 0, shown: was?.shown ?? 1, hidden: false }
  }
  const jump = was.shift - shift
  const rest =
    (was.rest + (Math.abs(jump) > JUMP ? jump : 0)) * Math.exp(-dt / SETTLE_MS)
  return { ...was, row, shift, rest }
}
