import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { loadLineData } from "@/lib/line-data"

import { currentNow, upcomingDepartures, whenLabel } from "./departures"
import { NextDepartures } from "./next-departures"
import { buildFaq } from "./sections"
import { tableKeyOn, tableRows } from "./service-day"
import type { LineSchedule } from "./service-day"
import { shortenedAt, stopBoard } from "./stop-times"
import type { LineCalls } from "./stop-times"

/** A weekday line like 236 that the feed runs every weekday but Jan 6, and
 *  ZET has suspended from Dec 24 to Jan 5. */
const suspensions = [
  {
    broj: "236",
    first: "2026-12-24",
    last: "2027-01-05",
    source: "https://www.example.hr/objava",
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
  const up = upcomingDepartures(s, 0, now)!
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
    expect(page("2026-12-23T08:00:00")).not.toContain("Prema objavi ZET-a")
    const suspended = page("2026-12-28T08:00:00")
    expect(suspended).toContain(
      "Prema objavi ZET-a linija ne vozi do utorka 5.\u00A0siječnja."
    )
    expect(suspended).toContain('href="https://www.example.hr/objava"')
    expect(page("2027-01-05T23:59:00")).toContain(
      "Prema objavi ZET-a linija danas ne vozi."
    )
    const epiphany = page("2027-01-06T00:00:00")
    expect(epiphany).not.toContain("Prema objavi ZET-a")
    expect(epiphany).toContain("Linija danas ne vozi.")
    expect(page("2027-01-07T06:30:00")).toContain("za 30 min")
  })
})

describe("a line ZET has shortened", () => {
  // A-B-C and back, with the bus turning at B.
  const unserved = ["C"]
  const both: LineCalls = {
    ...line,
    stopTimes: {
      ...line.stopTimes,
      patterns: ["0:0 1 2", "1:2 1 0"],
      runs: ["0:2 3", "1:3 2"],
      tables: ["0:420 20;1:430", ""],
    },
    directions: [
      { headsign: "C", end: "C" },
      { headsign: "A", end: "A" },
    ],
    suspensions: [
      {
        broj: "128",
        first: "2026-12-05",
        last: null,
        review: "2027-01-07",
        source: "https://www.example.hr/objava",
        partial: {
          note: "128 vozi samo A - B.",
          timetables: [
            { broj: "128", url: "https://www.example.hr/128.pdf" },
            { broj: "128A", url: "https://www.example.hr/128A.pdf" },
          ],
          unserved,
        },
      },
    ],
  }

  const shown = (dir: number, stop: string) =>
    shortenedAt(both, unserved, dir, stop)

  it("says per direction what the bus does at a stop", () => {
    expect(shown(0, "A")).toBe("vremena su u ZET-ovu voznom redu")
    expect(shown(0, "B")).toBe("ovdje je zadnja stanica")
    expect(shown(1, "B")).toBe("vremena su u ZET-ovu voznom redu")
    expect(shown(0, "C")).toBe("privremeno ne staje ovdje")
    expect(shown(1, "C")).toBe("privremeno ne staje ovdje")
  })

  it.each([null, ...["A", "B", "C"].map((stop) => stopBoard(both, stop))])(
    "shows the note and no times, after the review date too (%#)",
    (board) => {
      for (const iso of ["2026-12-28T06:30:00", "2027-02-01T06:30:00"]) {
        const html = renderToStaticMarkup(
          <NextDepartures
            schedule={{ ...schedule, suspensions: both.suspensions }}
            terminals={["A", "C"]}
            line={both}
            board={board}
            clock={at(iso)}
            picker={null}
          />
        )
        expect(html).toContain("128 vozi samo A - B.")
        expect(html).toContain('href="https://www.example.hr/128.pdf"')
        expect(html.replace("06:30</time>", "")).not.toMatch(
          /\d\d:\d\d<\/span>/u
        )
      }
    }
  )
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
