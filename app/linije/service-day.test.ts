import { describe, expect, it } from "vitest"

import type { HourRow } from "@/lib/generated/HourRow"

import { serviceDayNote, tableKeyOn, tableRows } from "./service-day"
import type { LineSchedule } from "./service-day"

const table = (hour: number): Array<Array<HourRow>> => [
  [{ hour, minutes: [0] }],
]

/** Winter 2026/27 the way ZET's feed lays it out for a reduced line. */
const schedule: LineSchedule = {
  timetable: { radniDan: table(5), subota: table(6), nedjelja: table(7) },
  specialDays: {
    dates: {
      "2026-12-25": "1",
      "2026-12-28": "0",
      "2026-12-29": "0",
      "2026-12-30": "0",
      "2026-12-31": "subota",
      "2027-01-01": "2",
      "2027-01-02": "3",
      "2027-01-03": "2",
      "2027-01-04": "0",
      "2027-01-05": "0",
      "2027-01-06": "nedjelja",
      "2027-02-22": "0",
      "2027-02-23": "0",
      "2027-02-24": "0",
      "2027-02-25": "0",
      "2027-02-26": "0",
      "2027-03-01": "0",
      "2027-03-27": "radniDan",
    },
    variants: [table(8), table(9), table(10), [[]]],
  },
  feedDates: { first: "2026-12-21", last: "2027-03-31" },
}

const note = (date: string, today = date) =>
  serviceDayNote(schedule, date, today)

describe("tableKeyOn()", () => {
  it("follows the calendar and falls back to the weekday", () => {
    expect(
      ["2026-12-28", "2027-01-06", "2027-01-07", "2027-01-09"].map((d) =>
        tableKeyOn(schedule, d)
      )
    ).toEqual(["0", "nedjelja", "radniDan", "subota"])
    expect(tableRows(schedule, "0")).toEqual(table(8))
  })
})

describe("serviceDayNote()", () => {
  it.each(["2026-12-21", "2027-01-07", "2027-01-09", "2027-01-10"])(
    "says nothing on the ordinary day %s",
    (date) => {
      expect(note(date)).toBeNull()
    }
  )

  it.each([
    [
      "2026-12-28",
      "Danas vozi po izmijenjenom voznom redu, do srijede 30. prosinca.",
    ],
    ["2026-12-30", "Samo danas vozi po izmijenjenom voznom redu."],
    ["2026-12-31", "Samo danas vozi po subotnjem voznom redu."],
    ["2027-01-01", "Samo danas vozi po nedjeljnom voznom redu."],
    ["2027-01-02", "Linija danas ne vozi."],
    ["2027-01-06", "Samo danas vozi po nedjeljnom voznom redu."],
    [
      "2027-02-22",
      "Danas vozi po izmijenjenom voznom redu, do ponedjeljka 1. ožujka.",
    ],
    ["2027-03-27", "Samo danas vozi po voznom redu za radni dan."],
  ])("on %s says: %s", (date, expected) => {
    expect(note(date)).toBe(expected)
  })

  it.each([
    [
      { "2026-12-27": "0", "2027-01-03": "0" },
      "Danas i u nedjelju 3. siječnja vozi po izmijenjenom voznom redu.",
    ],
    [
      { "2026-12-27": "0", "2027-01-03": "0", "2027-01-10": "0" },
      "Danas i nedjeljom do 10. siječnja vozi po izmijenjenom voznom redu.",
    ],
  ])(
    "does not promise the days between two Sundays (%#)",
    (dates, expected) => {
      const sundays = {
        ...schedule,
        specialDays: { dates, variants: schedule.specialDays.variants },
      }
      expect(serviceDayNote(sundays, "2026-12-27", "2026-12-27")).toBe(expected)
    }
  )

  it("does not take Christmas for an ordinary Sunday", () => {
    expect(note("2026-12-25")).toBe(
      "Samo danas vozi po izmijenjenom voznom redu."
    )
  })

  it("names the previous service day after midnight", () => {
    expect(note("2026-12-31", "2027-01-01")).toBe(
      "Noćas još vozi po subotnjem voznom redu za četvrtak 31. prosinca."
    )
  })

  it.each([
    ["2026-12-20", "Za danas nemamo ZET-ov raspored."],
    [
      "2027-04-01",
      "Za danas nemamo ZET-ov raspored. Zadnji je vrijedio do 31. ožujka.",
    ],
  ])("admits %s is unknown", (date, expected) => {
    expect(note(date)).toBe(expected)
  })

  it("says when the timetable is an old one, on ordinary days", () => {
    const old = { ...schedule, published: "2026-12-27" }
    expect(serviceDayNote(old, "2027-01-28", "2027-01-28")).toBeNull()
    expect(serviceDayNote(old, "2027-02-02", "2027-02-02")).toBe(
      "Raspored je od 27. prosinca, ZET ga je otad mogao promijeniti."
    )
  })
})

describe("the last day of a changed timetable", () => {
  it.each([
    ["runs on Sundays", table(7), "nedjelja"],
    ["does not run on weekends", [[]], "subota"],
  ])(
    "carries a school holiday past New Year for a line that %s",
    (_, weekend, newYear) => {
      const reduced = Object.fromEntries(
        [
          "2026-12-28",
          "2026-12-29",
          "2026-12-30",
          "2026-12-31",
          "2027-01-04",
          "2027-01-05",
        ].map((day) => [day, "0"])
      )
      const line: LineSchedule = {
        ...schedule,
        timetable: { radniDan: table(5), subota: weekend, nedjelja: weekend },
        specialDays: {
          dates: { ...reduced, "2027-01-01": newYear, "2027-01-06": newYear },
          variants: [table(8)],
        },
      }
      for (const date of ["2026-12-28", "2026-12-31", "2027-01-04"]) {
        expect(serviceDayNote(line, date, date)).toBe(
          "Danas vozi po izmijenjenom voznom redu, do utorka 5. siječnja."
        )
      }
    }
  )

  it("ends a change at an ordinary day that equals the Sunday timetable", () => {
    const night: LineSchedule = {
      ...schedule,
      timetable: { radniDan: table(5), subota: table(6), nedjelja: table(5) },
      specialDays: {
        dates: { "2026-12-24": "subota", "2026-12-31": "subota" },
        variants: [],
      },
    }
    expect(serviceDayNote(night, "2026-12-24", "2026-12-24")).toBe(
      "Samo danas vozi po subotnjem voznom redu."
    )
  })
})
