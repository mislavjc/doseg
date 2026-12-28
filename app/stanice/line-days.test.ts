import { describe, expect, it } from "vitest"

import { loadLineIndex } from "@/lib/line-data"

import { lineDays } from "./line-days"
import { todayLabel } from "./line-today"

const line = { first: "2026-12-28", days: "cun" }

describe("todayLabel()", () => {
  it.each([
    ["2026-12-27", "nemamo današnji vozni red"],
    ["2026-12-28", "danas izmijenjen vozni red"],
    ["2026-12-29", null],
    ["2026-12-30", "danas ne vozi"],
    ["2026-12-31", "nemamo današnji vozni red"],
  ])("on %s", (date, label) => {
    expect(todayLabel(line, date)).toBe(label)
  })
})

describe("lineDays()", () => {
  const { lines, feedDates, serviceDates } = loadLineIndex()

  it("covers every day of the feed", () => {
    const days =
      (Date.parse(feedDates.last) - Date.parse(feedDates.first)) / 864e5
    expect(lineDays(lines[0].broj, lines[0].terminals[0])?.days).toHaveLength(
      days + 1
    )
  })

  it("calls the ordinary weekday usual", () => {
    const today = lineDays(lines[0].broj, lines[0].terminals[0])!
    expect(todayLabel(today, serviceDates.radniDan)).toBeNull()
  })

  it("does not know a stop the line does not have", () => {
    expect(lineDays(lines[0].broj, "Nigdje")).toBeNull()
  })
})
