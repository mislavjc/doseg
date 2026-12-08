import { describe, expect, it } from "vitest"

import type { LineTimetable } from "@/lib/generated/LineTimetable"

import {
  currentNow,
  hhmm,
  nextDeparture,
  upcomingDepartures,
  whenLabel,
} from "./departures"

const day = (...hm: Array<[number, Array<number>]>) =>
  hm.map(([hour, minutes]) => ({ hour, minutes }))

// Weekday line with two directions, no weekend service (like lines 1 and 3).
const weekdayOnly: LineTimetable = {
  radniDan: [
    day([4, [44]], [10, [46, 53]], [11, [0]]),
    day([5, [2]], [10, [45]]),
  ],
  subota: [[], []],
  nedjelja: [[], []],
}

// Night line: every departure is past midnight (GTFS hours >= 24).
const night: LineTimetable = {
  radniDan: [day([24, [11]], [25, [4, 54]]), day([24, [20]])],
  subota: [day([24, [11]]), day([24, [20]])],
  nedjelja: [day([24, [11]]), day([24, [20]])],
}

// 2026-12-08 is a Tuesday.
const at = (iso: string) => currentNow(new Date(iso))

/** Next departure from one terminal at a local wall-clock time, as shown. */
function next(tt: LineTimetable, dir: number, iso: string) {
  const now = at(iso)
  const up = upcomingDepartures(tt, dir, now)
  if (!up) {
    throw new Error("no departure")
  }
  return {
    times: up.times.map((t) => hhmm(t)),
    dayOffset: up.dayOffset,
    label: whenLabel(now, up),
  }
}

describe("currentNow()", () => {
  it("keeps the small hours on the previous service day", () => {
    expect(at("2026-12-08T01:30:00")).toEqual({
      dayKey: "radniDan",
      serviceMin: 25 * 60 + 30,
      weekday: 1,
    })
    expect(at("2026-12-07T01:30:00").dayKey).toBe("nedjelja")
  })
})

describe("upcomingDepartures() and whenLabel()", () => {
  it("returns the next three on the running day", () => {
    expect(next(weekdayOnly, 0, "2026-12-08T10:41:00")).toEqual({
      times: ["10:46", "10:53", "11:00"],
      dayOffset: 0,
      label: "za 5 min",
    })
  })

  it("rolls to tomorrow after the last departure", () => {
    expect(next(weekdayOnly, 1, "2026-12-08T22:00:00")).toEqual({
      times: ["05:02", "10:45"],
      dayOffset: 1,
      label: "sutra",
    })
  })

  it("skips a weekend without service to Monday", () => {
    const sat = next(weekdayOnly, 0, "2026-12-12T10:41:00")
    expect([sat.dayOffset, sat.label]).toEqual([2, "u ponedjeljak"])
  })

  it("says tomorrow, not tonight, for the next service day's first run", () => {
    expect(next(weekdayOnly, 0, "2026-12-13T15:00:00").label).toBe("sutra")
  })

  it("calls a small-hours departure on the same service day tonight", () => {
    const tue = next(night, 0, "2026-12-08T10:41:00")
    expect([tue.times[0], tue.label]).toEqual(["00:11", "noćas"])
  })

  it("counts down across midnight on a night line", () => {
    const wed = next(night, 0, "2026-12-09T00:30:00")
    expect([wed.times[0], wed.label]).toEqual(["01:04", "za 34 min"])
  })

  it("does not say tomorrow for the first morning run after midnight", () => {
    expect(next(weekdayOnly, 0, "2026-12-09T02:00:00").label).toBe(
      "za 2 h 44 min"
    )
  })

  it("returns null when a direction never runs", () => {
    const empty: LineTimetable = {
      radniDan: [[]],
      subota: [[]],
      nedjelja: [[]],
    }
    expect(upcomingDepartures(empty, 0, at("2026-12-08T10:00:00"))).toBeNull()
  })
})

describe("nextDeparture()", () => {
  it("finds the first departure at or after a minute", () => {
    expect(nextDeparture(weekdayOnly.radniDan[0], 10 * 60 + 46)).toBe(646)
    expect(nextDeparture(weekdayOnly.radniDan[0], 12 * 60)).toBeNull()
  })
})
