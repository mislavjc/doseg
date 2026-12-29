import { expect, it } from "vitest"

import { agenda, isMajor, lineViews, minutesLeft, partOf } from "./changes"
import type { Change } from "./changes"

const change = (id: string, rest: Partial<Change>): Change => ({
  id,
  first: "2026-12-28",
  last: "2027-01-05",
  source: "https://www.zet.hr/",
  published: "2026-12-23",
  checked: "2026-12-29",
  title: id,
  lines: [{ broj: "6" }],
  ...rest,
})
const NIGHT = change("night", { last: "2026-12-30", night: true })
const WEEKEND = change("weekend", {
  first: "2026-11-28",
  last: "2027-01-07",
  on: { weekdays: [0, 5, 6], dates: ["2027-01-06"] },
})
const OPEN = change("open", { first: "2026-12-05", last: null })
const RETURNS = change("returns", {
  lines: [{ broj: "236", suspended: true }],
  returns: { date: "2027-01-07", text: "Ponovno vozi." },
})
const ALL = change("all", {
  first: "2027-01-01",
  last: "2027-01-01",
  all: true,
  lines: [],
})
const LIST = [NIGHT, WEEKEND, OPEN, RETURNS, ALL]

const on = (date: string, minute = 600, broj?: string) => {
  const { current, earlier, next } = agenda(LIST, { date, minute }, broj)
  return {
    current: current.map((c) => c.id),
    earlier: earlier.map((c) => c.id),
    next: next.map((n) => `${n.date} ${n.key}`),
  }
}

it("sorts a day's changes into those that apply and those that follow", () => {
  expect(on("2026-12-29")).toEqual({
    current: ["night", "open", "returns"],
    earlier: [],
    next: ["2027-01-01 weekend", "2027-01-01 all", "2027-01-07 returns-kraj"],
  })
})

it("keeps a night change until the trams of the morning after", () => {
  expect(on("2026-12-31", 4 * 60).current).toContain("night")
  expect(on("2026-12-31", 5 * 60).current).not.toContain("night")
  expect(on("2026-12-28", 4 * 60).current).not.toContain("night")
})

const at = (minute: number) => {
  const now = { date: "2026-12-30", minute }
  return [partOf(now), minutesLeft(now)]
}

it("cuts a day where the list can change", () => {
  expect(at(0)).toEqual(["2026-12-30 night", 300])
  expect(at(299)).toEqual(["2026-12-30 night", 1])
  expect(at(300)).toEqual(["2026-12-30 day", 1140])
  expect(at(1439)).toEqual(["2026-12-30 day", 1])
})

it("follows a change that applies on some days only", () => {
  expect(on("2027-01-03").current).toContain("weekend")
  expect(on("2027-01-04").next).toContain("2027-01-06 weekend")
  expect(on("2027-01-06").current).toContain("weekend")
  expect(on("2027-01-07")).toEqual({ current: [], earlier: ["open"], next: [] })
})

it("never ends a change ZET gave no end, and moves it down after a month", () => {
  expect(on("2027-01-04").current).toContain("open")
  expect(on("2027-01-05").earlier).toEqual(["open"])
  expect(on("2028-01-05").earlier).toEqual(["open"])
})

it("finds one line's changes, and those of every line", () => {
  expect(on("2026-12-29", 600, "236")).toEqual({
    current: ["returns"],
    earlier: [],
    next: ["2027-01-01 all", "2027-01-07 returns-kraj"],
  })
})

it("gives a line page every view with its days, none of them overlapping", () => {
  const views = lineViews(WEEKEND, "2026-12-29")
  expect(views.map((v) => [v.date, v.from, v.until])).toEqual([
    ["2027-01-01", "2026-12-29", "2026-12-31"],
    [undefined, "2027-01-01", "2027-01-03"],
    ["2027-01-06", "2027-01-04", "2027-01-05"],
    [undefined, "2027-01-06", "2027-01-06"],
  ])
  expect(lineViews(NIGHT, "2026-12-31")).toEqual([])
})

it("puts above the departures only what changes where the line runs", () => {
  expect(isMajor({ broj: "236", suspended: true })).toBe(true)
  expect(isMajor({ broj: "6", detour: true, note: "Obilazi." })).toBe(true)
  expect(isMajor({ broj: "221", notice: { unserved: [] } })).toBe(false)
  expect(isMajor({ broj: "6", note: "Vozi rjeđe." })).toBe(false)
})
