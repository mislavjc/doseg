import { expect, it } from "vitest"

import { loadLineIndex } from "./line-data"
import { SUSPENSIONS, suspensionOn, suspensionsOf } from "./suspensions"

const DATE = /^\d{4}-\d{2}-\d{2}$/u

it.each(SUSPENSIONS)("$broj from $first is a usable entry", (s) => {
  expect(loadLineIndex().lines.map((l) => l.broj)).toContain(s.broj)
  for (const date of [s.first, s.last]) {
    expect(date).toMatch(DATE)
    expect(new Date(date).toISOString().slice(0, 10)).toBe(date)
  }
  expect(s.first <= s.last).toBe(true)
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
