import { describe, expect, it } from "vitest"

import { loadLineIndex } from "@/lib/line-data"

import { buildTramMap } from "./geometry"
import { overlaps, Plates } from "./plates"
import type { Plate } from "./plates"
import { loadSkeleton } from "./skeleton"
import { loadTimetable } from "./timetable"
import { stopPlaces, tramsAt, tripsOn } from "./trips"

const map = buildTramMap(loadSkeleton())
const trips = tripsOn(
  loadTimetable(),
  stopPlaces(map),
  loadLineIndex().serviceDates.radniDan
)
/** The centre on a phone 390 pixels wide. */
const K = 7.65
const RAIL = 4.3
const FRAME_MS = 1000 / 60
const RUSH = 16 * 60 + 22

/** Pairs of numbers that cover one another by more than a hair. */
function covered(plates: Array<Plate>): Array<string> {
  const seen = plates.filter(({ shown }) => shown > 0.5)
  return seen.flatMap((a, i) =>
    seen
      .slice(i + 1)
      .flatMap((b) => (overlaps(a, b, -1) ? [`${a.tram.id} ${b.tram.id}`] : []))
  )
}

/** How often each name comes up, at most. */
function most(names: Array<string>): number {
  const counts = new Map<string, number>()
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Math.max(0, ...counts.values())
}

/** Half a minute in the centre, frame by frame. */
function watched() {
  const plates = new Plates(map)
  const frames = Array.from({ length: 1800 }, (_, frame) => {
    const ms = frame * FRAME_MS
    const trams = tramsAt(trips, RUSH + ms / 60_000)
    return plates.place(trams, K, RAIL, 1e4 + ms)
  })
  const steps = frames.slice(1).flatMap((now, i) => {
    const before = new Map(frames[i].map((plate) => [plate.tram.id, plate]))
    return now.flatMap((plate) => {
      const was = before.get(plate.tram.id)
      return was ? [{ was, now: plate }] : []
    })
  })
  return { frames, steps }
}

describe("the trams' numbers", () => {
  it.each([
    ["08:00", 8 * 60],
    ["11:00", 11 * 60],
    ["16:22", RUSH],
    ["21:00", 21 * 60],
  ])("never cover one another at %s", (_, minute) => {
    const plates = new Plates(map).place(tramsAt(trips, minute), K, RAIL, 1e4)
    expect(plates.length).toBeGreaterThan(50)
    expect(covered(plates)).toEqual([])
  })

  it("move for half a minute without jumps, flicker or overlaps", () => {
    const { frames, steps } = watched()
    const moves = steps.map(({ was, now }) =>
      Math.hypot(now.x - was.x, now.y - was.y)
    )
    expect(moves.reduce((a, b) => Math.max(a, b))).toBeLessThan(2.5)
    const fading = steps.filter(({ was, now }) => was.shown > now.shown)
    const hidden = fading.filter(({ was }) => was.shown === 1)
    expect(most(hidden.map(({ now }) => now.tram.id))).toBeLessThanOrEqual(2)
    // A tram turning into a queue is let in within a tenth of a second.
    expect(most(frames.flatMap((frame) => covered(frame)))).toBeLessThanOrEqual(
      6
    )
  })
})
