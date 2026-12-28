import { expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "./line-data"
import {
  noticeOn,
  passesBy,
  SUSPENSIONS,
  suspensionOn,
  suspensionsOf,
} from "./suspensions"
import type { Suspension } from "./suspensions"

const DATE = /^\d{4}-\d{2}-\d{2}$/u

/** An open end needs a day to check again. */
const endOrReview = (s: Suspension) => s.last ?? s.review ?? ""
const unserved = (s: Suspension) => [
  ...((s.partial ?? s.notice)?.unserved.map((u) => u.stop) ?? []),
  ...(s.partial?.timetables.flatMap((t) => t.stops ?? []) ?? []),
]

it.each(SUSPENSIONS)("$broj from $first is a usable entry", (s) => {
  expect(loadLineIndex().lines.map((l) => l.broj)).toContain(s.broj)
  const end = endOrReview(s)
  for (const date of [s.first, end]) {
    expect(date).toMatch(DATE)
    expect(new Date(date).toISOString().slice(0, 10)).toBe(date)
  }
  expect(s.first <= end).toBe(true)
  const stops = loadLineData(s.broj)?.stopTimes.stops
  expect(stops).toEqual(expect.arrayContaining(unserved(s)))
  expect(new URL(s.source).protocol).toBe("https:")
})

const on = (date: string | null) =>
  suspensionOn(suspensionsOf("236"), date)?.broj

it("covers both the first and the last day", () => {
  expect(on("2026-12-23")).toBeUndefined()
  expect(on("2026-12-24")).toBe("236")
  expect(on("2027-01-05")).toBe("236")
  expect(on("2027-01-06")).toBeUndefined()
  expect(on(null)).toBeUndefined()
})

it("stays in force without an end, whatever the review date", () => {
  const open = [{ ...SUSPENSIONS[0], last: null, review: "2027-01-07" }]
  expect(suspensionOn(open, "2026-12-23")).toBeUndefined()
  expect(suspensionOn(open, "2027-03-01")).toBe(open[0])
})

const closedOneWay = SUSPENSIONS.flatMap(({ broj, partial, notice }) =>
  ((partial ?? notice)?.unserved ?? []).flatMap(({ stop, toward }) =>
    toward === undefined ? [] : [{ broj, stop, toward }]
  )
)

it.each(closedOneWay)("$broj has a direction to $toward", (closed) => {
  const ends = loadLineData(closed.broj)?.directions.map(
    (d) => d.stops[d.stops.length - 1].name
  )
  expect(ends).toContain(closed.toward)
})

it("keeps a line with a notice running, and skips its closed stops", () => {
  const line = suspensionsOf("166")
  expect(suspensionOn(line, "2026-12-29")).toBeUndefined()
  expect(noticeOn(line, "2026-11-06")).toBeUndefined()
  const notice = noticeOn(line, "2026-12-29")!
  expect(passesBy(notice, "Odra")).toBe(true)
  expect(passesBy(notice, "Buzin", "Dragonožec-škola")).toBe(true)
  expect(passesBy(notice, "Buzin", "Glavni kolodvor")).toBe(false)
  expect(passesBy(notice, "Buzin")).toBe(false)
})

const minute = (time: string) => {
  const [h, m] = time.split(":").map(Number)
  return h * 60 + m
}

/** Counted by eye on the rendered PDFs, not taken from the stored tables:
 *  trips each way, then first and last from each end.
 *  128.pdf  sha256 b1de51a2dff77532341bb467d0185173176755cca6f601cd493d38701f19a626
 *  128A.pdf sha256 49ad4729cdb621c05c247bcbab70656f6f6cfad146537dc8c235d2760bafa941 */
const PRINTED = [
  ["128", "radniDan", 88, "4:30", "23:30", "4:37", "23:37"],
  ["128", "subota", 44, "4:45", "23:30", "4:52", "23:37"],
  ["128", "nedjelja", 28, "5:33", "23:33", "5:40", "23:40"],
  ["128A", "radniDan", 88, "4:20", "23:20", "4:27", "23:27"],
  ["128A", "subota", 44, "4:35", "23:20", "4:42", "23:27"],
  ["128A", "nedjelja", 28, "5:23", "23:23", "5:30", "23:30"],
] as const

it.each(PRINTED)(
  "%s has the trips of ZET's PDF, %s",
  (broj, day, trips, first, last, backFirst, backLast) => {
    const { tables } = suspensionsOf("128")[0].partial!.timetables.find(
      (t) => t.broj === broj
    )!
    const [out, back] = tables[day].map((table) =>
      table.split("; ").flatMap((row) => {
        const [hour, minutes] = row.split(": ")
        return minutes.split(" ").map((m) => `${hour}:${m}`)
      })
    )
    expect([out.length, back.length]).toEqual([trips, trips])
    expect([out[0], out.at(-1), back[0], back.at(-1)]).toEqual([
      first,
      last,
      backFirst,
      backLast,
    ])
    // Every trip leaves the other end 7 minutes later.
    expect(back.map((time, i) => minute(time) - minute(out[i]))).toEqual(
      out.map(() => 7)
    )
  }
)
