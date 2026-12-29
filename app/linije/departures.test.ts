import { describe, expect, it } from "vitest"

import type { LineTimetable } from "@/lib/generated/LineTimetable"
import { loadLineData } from "@/lib/line-data"

import {
  currentNow,
  hhmm,
  nextDepartures,
  tableMinute,
  serviceDateAt,
  whenLabel,
} from "./departures"
import { pinnedLine, upcoming } from "./pinned-line"
import type { LineSchedule } from "./service-day"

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

/** A schedule whose every day is ordinary, unless `specialDays` says else. */
const scheduled = (
  timetable: LineTimetable,
  specialDays?: LineSchedule["specialDays"]
): LineSchedule => ({
  timetable,
  specialDays: specialDays ?? { dates: {}, variants: [] },
  feedDates: { first: "2026-01-01", last: "2027-03-31" },
})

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
      upcoming(scheduled(timetable), 1, at("2026-12-20T04:29:00"))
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
  const up = upcoming(scheduled(tt), dir, now)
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
      date: "2026-12-08",
      minute: 90,
    })
    expect(currentNow(new Date("2026-12-06T23:00:00Z"))).toMatchObject({
      date: "2026-12-07",
      minute: 0,
    })
  })
  it.each([
    ["2026-03-29T00:59:00Z", "2026-03-29", 119],
    ["2026-03-29T01:00:00Z", "2026-03-29", 180],
    ["2026-10-25T00:59:00Z", "2026-10-25", 179],
    ["2026-10-25T01:00:00Z", "2026-10-25", 120],
    ["2026-07-04T22:00:00Z", "2026-07-05", 0],
  ] as const)("tracks Zagreb DST at %s", (iso, date, minute) => {
    expect(currentNow(new Date(iso))).toMatchObject({ date, minute })
  })
})

describe("ZET overnight service", () => {
  // ZET moves night departures on the spot when the clocks change.
  it.each([
    ["2026-03-29T00:59:00Z", "spring"],
    ["2026-10-25T00:59:00Z", "autumn"],
  ])("does not guess night departures when the clocks change (%s)", (iso) => {
    const now = currentNow(new Date(iso))
    const timetable = { ...night, subota: [day([26, [20]], [27, [5]])] }
    expect(nextDepartures(scheduled(timetable), 0, now)).toEqual({
      kind: "unknown",
      why: "clocks",
    })
  })
  it.each([
    ["2026-03-29T00:30:00Z", 150],
    ["2026-10-25T00:30:00Z", 210],
  ])(
    "counts real minutes to the day service that follows (%s)",
    (iso, ahead) => {
      const now = currentNow(new Date(iso))
      const timetable = { ...weekdayOnly, nedjelja: [day([5, [0]])] }
      expect(upcoming(scheduled(timetable), 0, now)).toMatchObject({
        times: [300],
        ahead,
      })
    }
  )
  it.each(["31", "32", "33", "34", "172", "233"])(
    "keeps line %s running after 04:00",
    (broj) => {
      const { timetable } = pinnedLine(broj)
      const now = at("2026-12-13T04:00:00")
      for (const [i, rows] of timetable.subota.entries()) {
        const first = rows
          .flatMap((r) => r.minutes.map((m) => r.hour * 60 + m))
          .find((t) => t >= 28 * 60)
        expect(first).toBeDefined()
        expect(upcoming(scheduled(timetable), i, now)).toMatchObject({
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
      expect(upcoming(scheduled(timetable), 1, now)?.times.map(hhmm)).toEqual([
        "04:15",
        "05:20",
        "05:55",
      ])
      expect(tableMinute(scheduled(timetable), now, "subota", 28, 28)).toBe(
        now.minute + 1440
      )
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
      upcoming(scheduled(pinnedLine("269").timetable), 0, now)?.times[0]
    ).toBe(13 * 60 + 15)
  })
})

describe("nextDepartures() and whenLabel()", () => {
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
    expect(upcoming(scheduled(empty), 0, at("2026-12-08T10:00:00"))).toBeNull()
  })
})

describe("days that do not run the ordinary timetable", () => {
  // A day line on its holiday schedule from Dec 28 to 30, on an eve schedule on
  // Dec 31 that ends after midnight, and on the Sunday table on New Year's Day.
  const schedule = scheduled(
    {
      radniDan: [day([5, [0]], [23, [0]])],
      subota: [day([6, [0]])],
      nedjelja: [day([7, [0]])],
    },
    {
      dates: {
        "2026-12-28": "0",
        "2026-12-29": "0",
        "2026-12-30": "0",
        "2026-12-31": "1",
        "2027-01-01": "nedjelja",
        "2027-01-04": "2",
        "2027-01-05": "2",
      },
      variants: [
        [day([5, [30]], [22, [0]])],
        [day([5, [45]], [24, [40]])],
        [[]],
      ],
    }
  )
  const seen = (iso: string) => {
    const now = at(iso)
    const up = upcoming(schedule, 0, now, 1)!
    return [serviceDateAt(schedule, now), hhmm(up.times[0]), whenLabel(now, up)]
  }

  it.each([
    ["2026-12-27T23:59:00", "2026-12-27", "05:30", "sutra"],
    ["2026-12-28T00:00:00", "2026-12-28", "05:30", "danas"],
    ["2026-12-30T22:01:00", "2026-12-30", "05:45", "sutra"],
    ["2026-12-31T23:59:00", "2026-12-31", "00:40", "za 41 min"],
    ["2027-01-01T00:40:00", "2026-12-31", "00:40", "sada"],
    ["2027-01-01T00:41:00", "2027-01-01", "07:00", "danas"],
    ["2027-01-03T08:00:00", "2027-01-03", "05:00", "u srijedu"],
  ])("at %s follows %s", (iso, ...expected) => {
    expect(seen(iso)).toEqual(expected)
  })

  it("hands over to today's first departure while yesterday's still run", () => {
    const allNight = scheduled({
      ...night,
      nedjelja: [day([4, [5]]), []],
      subota: [day([28, [15]]), []],
    })
    expect(serviceDateAt(allNight, at("2026-12-13T04:04:00"))).toBe(
      "2026-12-12"
    )
    expect(serviceDateAt(allNight, at("2026-12-13T04:05:00"))).toBe(
      "2026-12-13"
    )
  })

  it("names the date when a line sits out more than a week", () => {
    const school = scheduled(weekdayOnly, {
      dates: Object.fromEntries(
        [24, 25, 28, 29, 30, 31].map((d) => [`2026-12-${d}`, "0"])
      ),
      variants: [[[], []]],
    })
    expect(upcoming(school, 0, at("2026-12-24T09:00:00"))).toMatchObject({
      dayOffset: 8,
    })
    const now = at("2026-12-24T09:00:00")
    expect(whenLabel(now, upcoming(school, 0, now)!)).toBe("1. siječnja")
  })

  it("marks only the table that is running", () => {
    const now = at("2026-12-28T10:00:00")
    expect(tableMinute(schedule, now, "0", 5, 22)).toBe(600)
    expect(tableMinute(schedule, now, "radniDan", 5, 23)).toBeNull()
  })
})

const known = (first: string, last: string): LineSchedule => ({
  ...scheduled({
    radniDan: [day([5, [0]])],
    subota: [day([6, [0]])],
    nedjelja: [day([7, [0]])],
  }),
  feedDates: { first, last },
})

describe("days without a timetable", () => {
  const unknown = { kind: "unknown", why: "timetable" }

  it.each([
    "2026-12-20T23:00:00",
    "2026-12-21T03:59:00",
    "2027-04-01T00:00:00",
  ])("admits it does not know at %s", (iso) => {
    const schedule = known("2026-12-21", "2027-01-31")
    expect(nextDepartures(schedule, 0, at(iso))).toEqual(unknown)
  })

  it("does not go past the last day", () => {
    const schedule = known("2026-12-21", "2027-01-31")
    expect(upcoming(schedule, 0, at("2027-01-31T06:00:00"))?.times).toEqual([
      420,
    ])
    expect(nextDepartures(schedule, 0, at("2027-01-31T08:00:00"))).toEqual(
      unknown
    )
  })
})
