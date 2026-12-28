import { expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "./line-data"
import { SUSPENSIONS, suspensionOn, suspensionsOf } from "./suspensions"
import type { Suspension } from "./suspensions"

const DATE = /^\d{4}-\d{2}-\d{2}$/u

/** An open end needs a day to check again. */
const endOrReview = (s: Suspension) => s.last ?? s.review ?? ""
const unserved = (s: Suspension) => s.partial?.unserved ?? []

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
