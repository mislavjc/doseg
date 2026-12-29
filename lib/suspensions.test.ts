import { expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "./line-data"
import { CHANGES, CHECKED, SUSPENSIONS, suspensionsOf } from "./suspensions"
import { noticeOn, passesBy, suspensionOn } from "./suspension-rules"
import type { Change } from "./changes"
import type { Suspension } from "./suspension-rules"

const DATE = /^\d{4}-\d{2}-\d{2}$/u

/** An open end needs a day to check again. */
const endOrReview = (s: Pick<Change, "last" | "review">) =>
  s.last ?? s.review ?? ""
const unserved = (s: Suspension) => [
  ...((s.partial ?? s.notice)?.unserved.map((u) => u.stop) ?? []),
  ...(s.partial?.timetables.flatMap((t) => t.stops ?? []) ?? []),
]

const usable = CHANGES.map((c) => ({
  ...c,
  end: endOrReview(c),
  everyLine: c.all === true,
  urls: [c.source, ...(c.also === undefined ? [] : [c.also])],
}))

it.each(usable)("$id is a usable entry", (c) => {
  const known = loadLineIndex().lines.map((l) => l.broj)
  expect(known).toEqual(expect.arrayContaining(c.lines.map((l) => l.broj)))
  expect(c.lines.length === 0).toBe(c.everyLine)
  for (const date of [c.first, c.end, c.published, c.checked]) {
    expect(date).toMatch(DATE)
    expect(new Date(date).toISOString().slice(0, 10)).toBe(date)
  }
  expect(c.first <= c.end).toBe(true)
  for (const url of c.urls) {
    expect(new URL(url).protocol).toBe("https:")
  }
})

const stopping = CHANGES.filter((c) => c.on ?? c.returns).map((c) => ({
  id: c.id,
  last: c.last ?? "",
  back: c.returns?.date ?? "9999",
}))

it.each(stopping)("$id, which stops by itself, has a last day", (c) => {
  expect(c.last).toMatch(DATE)
  expect(c.back > c.last).toBe(true)
})

it("has one entry per id and the time of the last check", () => {
  expect(new Set(CHANGES.map((c) => c.id)).size).toBe(CHANGES.length)
  expect(CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u)
})

it.each(SUSPENSIONS)("$broj from $first names stops of the line", (s) => {
  const stops = loadLineData(s.broj)?.stopTimes.stops
  expect(stops).toEqual(expect.arrayContaining(unserved(s)))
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
  const open = [{ ...SUSPENSIONS[0], last: null }]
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
