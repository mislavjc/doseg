import { describe, expect, it } from "vitest"

import type { LineTimetable } from "@/lib/generated/LineTimetable"
import { loadLineData } from "@/lib/line-data"

import {
  currentNow,
  hhmm,
  nextDeparture,
  tableMinute,
  upcomingDepartures,
  whenLabel,
} from "./departures"
import { pinnedLine } from "./pinned-line"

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
const at = (iso: string) => currentNow(new Date(`${iso}+01:00`))

describe("Sarajevska tram service", () => {
  it.each([
    ["8", "Mihaljevac", false, [20, 21]],
    ["35", "Kvaternikov trg", true, [14, 14]],
  ] as const)(
    "follows line %s to Hrelić and back",
    (broj, origin, isNight, counts) => {
      const line = loadLineData(broj)!
      expect(line).toMatchObject({
        mode: "tram",
        terminals: [origin, "Hrelić"],
        isNight,
      })
      const [out, back] = line.directions.map((d) => d.stops.map((s) => s.name))
      expect([out.length, back.length]).toEqual(counts)
      const extension = ["Zapruđe", "Ukrajinska", "Murati", "Kamenarka"]
      expect(out.slice(-4)).toEqual(extension)
      expect(back.slice(0, 4)).toEqual(extension.toReversed())
      expect(back.at(-1)).toBe(origin)
    }
  )

  it("marks the 35 depot run after midnight on Saturday night", () => {
    const { timetable } = pinnedLine("35")
    expect(
      upcomingDepartures(timetable, 1, at("2026-12-20T04:29:00"))
    ).toMatchObject({
      times: [270, 323, 1434],
      depotTimes: [323],
      serviceDay: "subota",
    })
  })
})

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
  it("uses Zagreb calendar days, including after midnight", () => {
    expect(at("2026-12-08T01:30:00")).toMatchObject({
      dayKey: "radniDan",
      minute: 90,
      weekday: 2,
    })
    expect(currentNow(new Date("2026-12-06T23:00:00Z"))).toMatchObject({
      dayKey: "radniDan",
      weekday: 1,
      minute: 0,
    })
  })
  it.each([
    ["2026-03-29T00:59:00Z", 119],
    ["2026-03-29T01:00:00Z", 180],
    ["2026-10-25T00:59:00Z", 179],
    ["2026-10-25T01:00:00Z", 120],
    ["2026-07-04T22:00:00Z", 0],
  ] as const)("tracks Zagreb DST at %s", (iso, minute) => {
    expect(currentNow(new Date(iso))).toMatchObject({
      dayKey: "nedjelja",
      minute,
    })
  })
})

describe("ZET overnight service", () => {
  it("skips the spring gap and counts elapsed minutes across both DST transitions", () => {
    const spring = currentNow(new Date("2026-03-29T00:59:00Z"))
    const autumn = currentNow(new Date("2026-10-25T00:59:00Z"))
    const timetable = { ...night, subota: [day([26, [20]], [27, [5]])] }
    expect(upcomingDepartures(timetable, 0, spring)).toMatchObject({
      times: [185],
      ahead: 6,
    })
    expect(upcomingDepartures(timetable, 0, autumn)).toMatchObject({
      times: [185],
      ahead: 66,
    })
  })
  it.each(["31", "32", "33", "34", "172", "233"])(
    "keeps line %s running after 04:00",
    (broj) => {
      const { timetable } = pinnedLine(broj)
      const now = at("2026-12-13T04:00:00")
      for (const [i, rows] of timetable.subota.entries()) {
        const first = nextDeparture(rows, 28 * 60)
        expect(first).not.toBeNull()
        expect(upcomingDepartures(timetable, i, now)).toMatchObject({
          dayOffset: 0,
          serviceDay: "subota",
          serviceMinute: first,
        })
      }
    }
  )
  it.each(["03:59", "04:00", "04:14", "04:15"])(
    "shows 04:15 at %s followed by Sunday runs",
    (time) => {
      const { timetable } = pinnedLine("172")
      const now = at(`2026-12-13T${time}:00`)
      expect(upcomingDepartures(timetable, 1, now)?.times.map(hhmm)).toEqual([
        "04:15",
        "05:20",
        "05:55",
      ])
      expect(tableMinute(now, "subota", 28, 28)).toBe(now.minute + 1440)
      expect(next(timetable, 1, "2026-12-13T04:16:00").times[0]).toBe("05:20")
    }
  )
  it("interleaves service days instead of exhausting yesterday first", () => {
    const timetable = {
      ...night,
      subota: [day([28, [15, 45]])],
      nedjelja: [day([4, [5, 30]])],
    }
    expect(next(timetable, 0, "2026-12-13T04:00:00").times).toEqual([
      "04:05",
      "04:15",
      "04:30",
    ])
  })
  it("shows Zagreb departures from Borongaj at 12:02 UTC", () => {
    const now = currentNow(new Date("2026-12-12T12:02:00Z"))
    expect(
      upcomingDepartures(pinnedLine("269").timetable, 0, now)?.times[0]
    ).toBe(13 * 60 + 15)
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
