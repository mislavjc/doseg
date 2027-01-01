import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { suspensionsOf } from "@/lib/suspensions"

import { currentNow, whenLabel } from "./departures"
import { LineNotice } from "./line-changes"
import { lineChangesOf } from "./line-changes-data"
import { NextDepartures } from "./next-departures"
import { upcoming } from "./pinned-line"
import { buildFaq } from "./sections"
import { tableKeyOn, tableRows } from "./service-day"
import type { LineSchedule } from "./service-day"
import { stopBoard } from "./stop-times"
import type { LineCalls } from "./stop-times"
import { suspendedLabel } from "./suspension-note"

/** Line pages leave out what ended before the last check, which moves every
 *  day. These tests look at days since Dec 29, so they stay at that check. */
vi.mock("@/lib/suspensions", async (original) => ({
  ...(await original<object>()),
  CHECKED: "2026-12-29T17:29",
}))

/** A weekday line like 236 that the feed runs every weekday but Jan 6, and
 *  ZET has suspended from Dec 24 to Jan 5. */
const suspensions = [
  {
    broj: "236",
    first: "2026-12-24",
    last: "2027-01-05",
  },
]
const feedDates = { first: "2026-12-21", last: "2027-01-10" }
const line: LineCalls = {
  stopTimes: {
    stops: ["A", "B", "C"],
    extraStops: [],
    patterns: ["0:0 1 2"],
    runs: ["0:2 3"],
    tables: ["0:420 20", ""],
    // Dec 21 to Jan 10
    days: "000011100001110010011",
  },
  directions: [{ headsign: "C", end: "C" }],
  feedDates,
  serviceDates: {
    radniDan: "2027-01-07",
    subota: "2027-01-09",
    nedjelja: "2027-01-10",
  },
  suspensions,
}
const schedule: LineSchedule = {
  timetable: {
    radniDan: [[{ hour: 7, minutes: [0, 20] }]],
    subota: [[]],
    nedjelja: [[]],
  },
  specialDays: {
    dates: {
      "2026-12-25": "subota",
      "2027-01-01": "subota",
      "2027-01-06": "subota",
    },
    variants: [],
  },
  feedDates,
  suspensions,
}

const at = (iso: string) => new Date(`${iso}+01:00`)
const next = (s: LineSchedule, iso: string) => {
  const now = currentNow(at(iso))
  const up = upcoming(s, 0, now)!
  return [up.times[0], whenLabel(now, up)]
}
const page = (iso: string) =>
  renderToStaticMarkup(
    <NextDepartures
      schedule={schedule}
      terminals={["A"]}
      line={line}
      board={null}
      clock={at(iso)}
      picker={null}
    />
  )

/** What the list says above the departures of a line on a day. */
const said = (broj: string, date: string) => {
  const changes = lineChangesOf(broj)
  return renderToStaticMarkup(
    <LineNotice
      {...changes}
      served={{ date, minute: 600 }}
      views={changes.views.filter((v) => v.from <= date && date <= v.until)}
    />
  )
}

describe("a line ZET has suspended", () => {
  it("has no departures from the first to the last day", () => {
    const counts = ["2026-12-23", "2026-12-24", "2027-01-05", "2027-01-07"].map(
      (date) => tableRows(schedule, tableKeyOn(schedule, date)).length
    )
    expect(counts).toEqual([1, 0, 0, 1])
  })

  it("next leaves on the first day it runs, from terminals and stops", () => {
    const board = stopBoard(line, "B")!.schedule
    expect(next(schedule, "2026-12-23T07:10:00")).toEqual([440, "za 10 min"])
    expect(next(schedule, "2026-12-28T08:00:00")).toEqual([420, "7. siječnja"])
    expect(next(board, "2026-12-28T08:00:00")).toEqual([422, "7. siječnja"])
    expect(next(schedule, "2027-01-06T08:00:00")).toEqual([420, "sutra"])
  })

  it("says so with ZET's last day and the source, then stops", () => {
    const suspended = said("236", "2026-12-29")
    expect(suspended).toContain("Ne vozi.")
    expect(suspended).toContain("do utorka 5.\u00A0siječnja")
    expect(suspended).toContain('href="https://www.zet.hr/default.aspx?id=633"')
    expect(said("236", "2027-01-05")).toContain("Ne vozi.")
    expect(said("236", "2027-01-06")).toBe("")
    const epiphany = page("2027-01-06T00:00:00")
    expect(epiphany).toContain("Linija danas ne vozi.")
    expect(page("2027-01-07T06:30:00")).toContain("za 30 min")
  })
})

/** Line 128 as the feed has it, and what ZET runs instead. */
const data = loadLineData("128")!
const index = loadLineIndex()
const split = suspensionsOf("128")
const feed: LineSchedule = {
  timetable: data.timetable,
  specialDays: data.specialDays,
  feedDates: index.feedDates,
  suspensions: split,
}
const calls: LineCalls = {
  stopTimes: data.stopTimes,
  directions: data.directions.map(({ headsign, stops }) => ({
    headsign,
    end: stops[stops.length - 1].name,
  })),
  feedDates: index.feedDates,
  serviceDates: index.serviceDates,
  suspensions: split,
}
const shown = (iso: string, stop?: string) =>
  renderToStaticMarkup(
    <NextDepartures
      schedule={feed}
      terminals={["Črnomerec", "Lukšić-okretište"]}
      line={calls}
      board={stop === undefined ? null : stopBoard(calls, stop)}
      clock={at(iso)}
      picker={null}
    />
  )
    .replaceAll(/<h2.*?<\/time>/gu, "")
    .replaceAll(/<[^>]+>/gu, "|")
    .replaceAll(/\|+/gu, "|")

describe("line 128, which ZET has split into 128 and 128A", () => {
  it("shows ZET's times from all four ends, by kind of day", () => {
    const monday = shown("2026-12-28T18:40:00")
    expect(said("128", "2026-12-29")).toContain(
      "Polasci su iz ZET-ovih voznih redova"
    )
    expect(monday).toContain(
      "|128 · s terminala Črnomerec|18:45|za 5 min|19:00  19:15|"
    )
    expect(monday).toContain(
      "|128 · s terminala Trsje|18:52|za 12 min|19:07  19:22|"
    )
    expect(monday).toContain(
      "|128A · s terminala Lukšić|18:50|za 10 min|19:05  19:20|"
    )
    expect(monday).toContain(
      "|128A · s terminala Prevoj|18:42|za 2 min|18:57  19:12|"
    )
    expect(shown("2027-01-02T06:00:00")).toContain(
      "|128 · s terminala Črnomerec|06:15|za 15 min|06:40  07:00|"
    )
    expect(shown("2027-01-03T06:00:00")).toContain(
      "|128A · s terminala Lukšić|06:03|za 3 min|06:43  07:23|"
    )
  })

  it.each(["2027-01-01", "2027-01-06"])(
    "runs the Sunday table on %s",
    (date) => {
      const holiday = shown(`${date}T05:00:00`)
      expect(holiday).toContain("|05:33|za 33 min|06:13  06:53|")
      expect(holiday).toContain("|05:23|za 23 min|06:03  06:43|")
      expect(holiday).toContain("Samo danas vozi po nedjeljnom voznom redu.")
    }
  )

  it("keeps the weekday table on Jan 7 and after the review date", () => {
    for (const date of ["2027-01-04", "2027-01-07", "2027-02-01"]) {
      const weekday = shown(`${date}T04:00:00`)
      expect(weekday).toContain("|04:30|za 30 min|04:45  05:00|")
      expect(weekday).toContain("|04:20|za 20 min|04:35  04:50|")
      expect(weekday).not.toContain("voznom redu.")
    }
  })

  it("goes to the next day after the last bus", () => {
    expect(shown("2026-12-31T23:50:00")).toContain(
      "|128 · s terminala Črnomerec|05:33|sutra|"
    )
  })
})

describe("a stop of line 128", () => {
  it.each([
    ["Črnomerec", "|128 · smjer Trsje|18:45|", "ovdje je zadnja stanica"],
    ["Trsje", "|128 · smjer Črnomerec|18:52|", "ovdje je zadnja stanica"],
    ["Lukšić-okretište", "|128A · smjer Prevoj|18:50|", ""],
  ])("has times at the end stop %s", (stop, times, other) => {
    const html = shown("2026-12-28T18:40:00", stop)
    expect(html).toContain(times)
    expect(html).toContain(other)
  })

  it.each([
    ["Orahovac", "staje ovdje, vremena samo s terminala"],
    ["Lukšić", "ovdje vozi 128A, vremena samo s terminala"],
    ["Viktora Vide", "ovdje vozi 128A, vremena samo s terminala"],
    ["Čičkovina", "privremeno ne staje ovdje"],
    ["Bijenik - crkva", "privremeno ne staje ovdje"],
  ])("has no times at %s", (stop, sentence) => {
    const html = shown("2026-12-28T18:40:00", stop)
    expect(html.split(sentence)).toHaveLength(3)
    expect(html).not.toMatch(/\d\d:\d\d/u)
  })

  it.each([
    [undefined, "skraćena trasa"],
    ["Trsje", "skraćena trasa"],
    ["Lukšić", "vozi 128A"],
    ["Čičkovina", "privremeno ne staje"],
  ])("is listed at %s as %s", (stop, label) => {
    expect(suspendedLabel(split[0], "2026-12-28", stop)).toBe(label)
  })
})

/** The top of a line page, as text. */
const top = (
  broj: string,
  iso: string,
  stop?: string,
  own = suspensionsOf(broj)
) => {
  const found = loadLineData(broj)!
  const ownCalls: LineCalls = {
    ...calls,
    stopTimes: found.stopTimes,
    directions: found.directions.map(({ headsign, stops }) => ({
      headsign,
      end: stops[stops.length - 1].name,
    })),
    suspensions: own,
  }
  return renderToStaticMarkup(
    <NextDepartures
      schedule={{
        timetable: found.timetable,
        specialDays: found.specialDays,
        feedDates: index.feedDates,
        suspensions: ownCalls.suspensions,
      }}
      terminals={found.directions.map(({ stops }) => stops[0].name)}
      line={ownCalls}
      board={stop === undefined ? null : stopBoard(ownCalls, stop)}
      clock={at(iso)}
      picker={null}
    />
  )
    .replaceAll(/<h2.*?<\/time>/gu, "")
    .replaceAll(/<[^>]+>/gu, "|")
    .replaceAll(/\|+/gu, "|")
}

describe("line 150, a loop by day during Advent", () => {
  it("shows ZET's times for the loop and for the evening", () => {
    const html = top("150", "2026-12-29T09:20:00")
    expect(html).toContain("|150 · s terminala Trg bana J. Jelačića|09:45|")
    expect(html).toContain("|150 · s terminala Garaža Tuškanac|16:50|")
    expect(said("150", "2026-12-29")).toContain("150.pdf")
  })

  it("has the loop at its first stop and none at a closed one", () => {
    const board = ["Trg bana J. Jelačića", "Markov trg", "Kamenita vrata"].map(
      (stop) => top("150", "2026-12-29T09:20:00", stop)
    )
    expect(board[0]).toContain("|150 · kružno|09:45|")
    expect(board[1]).toContain("privremeno ne staje ovdje")
    expect(board[2]).toContain(
      "|smjer Trg bana J. Jelačića|staje ovdje, vremena samo s terminala|"
    )
  })

  it("goes back to the feed after Jan 9", () => {
    expect(said("150", "2027-01-09")).toContain("Advent")
    expect(said("150", "2027-01-10")).toBe("")
    expect(top("150", "2027-01-10T09:20:00")).not.toContain("kružno")
  })
})

describe("a line that keeps its times under a ZET notice", () => {
  it("shows the notice above ordinary departures", () => {
    const html = top("166", "2026-12-29T09:20:00")
    expect(said("166", "2026-12-29")).toContain("radova na nadvožnjaku Odra")
    expect(html).toMatch(/s terminala Glavni kolodvor\|\d\d:\d\d/u)
  })

  it("has a detour our times leave out above them, on its days only", () => {
    expect(said("6", "2026-12-31")).toContain("Od 18:40 vozi obilazno")
    expect(said("6", "2027-01-01")).toContain("skretanje sa Zrinjevca")
    for (const day of ["2026-12-29", "2026-12-30", "2027-01-04"]) {
      expect(said("6", day)).toBe("")
    }
  })

  it("has no times at a closed stop, in the closed direction only", () => {
    const times = (stop: string) =>
      top("166", "2026-12-29T09:20:00", stop).match(/\|\d\d:\d\d\|/gu)
    expect(times("Odra")).toBeNull()
    expect(times("Buzin")).toHaveLength(1)
    expect(top("112", "2026-12-29T09:20:00", "Lučko")).not.toMatch(
      /\d\d:\d\d|ovdje je zadnja/u
    )
  })

  it("names the line that runs 219's weekend trips", () => {
    const sunday = top("219", "2027-01-03T09:20:00")
    expect(said("219", "2027-01-03")).toContain("vozi linija 229")
    expect(sunday).not.toContain("Linija danas ne vozi.")
    expect(top("166", "2027-01-03T09:20:00")).toContain("Linija danas ne vozi.")
  })
})

describe("a night for which ZET gives only an interval", () => {
  const INTERVAL = "u novogodišnjoj noći svakih 20 minuta"
  const night = (broj: string, iso: string, stop?: string) =>
    top(broj, iso, stop, [
      {
        broj,
        first: "2026-12-31",
        last: "2026-12-31",
        notice: { interval: INTERVAL, unserved: [{ stop: "Zrinjevac" }] },
      },
    ])

  it("says so instead of times, from that morning until the last tram", () => {
    for (const iso of ["2026-12-31T12:00:00", "2027-01-01T00:30:00"]) {
      const html = night("31", iso)
      expect(html.split(INTERVAL)).toHaveLength(3)
      expect(html).not.toMatch(/\d\d:\d\d|subotnjem|ne znamo/u)
    }
    expect(night("31", "2026-12-31T12:00:00", "Zapruđe")).toContain(INTERVAL)
    expect(night("31", "2026-12-31T12:00:00", "Zrinjevac")).toContain(
      "privremeno ne staje ovdje"
    )
  })

  it("keeps the times of the nights before and after", () => {
    for (const iso of [
      "2026-12-30T22:00:00",
      "2026-12-31T00:30:00",
      "2027-01-01T12:00:00",
    ]) {
      const html = night("31", iso)
      expect(html).toMatch(/\d\d:\d\d/u)
      expect(html).not.toContain(INTERVAL)
    }
  })

  it("does not list that evening's trams after the night before", () => {
    const html = night("34", "2026-12-31T02:30:00")
    expect(html).toContain("|02:36|za 6 min|03:25|")
    expect(html).not.toContain("23:")
  })
})

const hidden = (broj: string) =>
  buildFaq(loadLineData(broj)!)
    .filter((item) => item.className)
    .map((item) => item.q)

describe("copy that contradicts ZET", () => {
  it("is marked in the questions of a suspended or shortened line only", () => {
    expect(hidden("236")).toEqual([
      "Koliko često vozi linija 236?",
      "Vozi li 236 noću?",
    ])
    expect(hidden("128")).toEqual([
      "Odakle kreće linija 128 u smjeru Črnomerec?",
      "Koliko često vozi linija 128?",
      "Vozi li 128 noću?",
    ])
    expect(hidden("109")).toEqual([])
  })
})
