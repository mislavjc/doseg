import { describe, expect, it } from "vitest"

import { currentNow, hhmm, upcomingDepartures } from "./departures"
import { distanceLabel, nearestStop } from "./nearest-stop"
import { pinnedLine } from "./pinned-line"
import { tableKeyOn, tableRows } from "./service-day"
import {
  boardingAt,
  boardingLabel,
  stopBoard,
  terminalSchedule,
} from "./stop-times"
import type { LineCalls } from "./stop-times"

/**
 * A made-up week, Thu Jan 7 to Wed Jan 13 2027. Out A-B-C-D and back D-C-A,
 * with a short trip to C, a loop E-F-G-F-E on direction 0 and two platforms
 * of A in a row on the way back.
 */
const line: LineCalls = {
  stopTimes: {
    stops: ["A", "B", "C", "D", "E", "F", "G"],
    extraStops: [],
    patterns: ["0:4 5 6 5 4", "0:0 1 2 3", "0:0 1 2", "1:3 2 0 0"],
    runs: ["0:2 2 3 3", "1:5 5 5", "1:6 6 6", "2:5 5", "3:4 4 1"],
    tables: [
      // Weekday: a full, a slower and a short trip, one past midnight.
      "0:600;1:300 60;2:480;3:1434;4:310",
      "1:420",
      "",
      // Friday: the loop runs at another time, everything else as on weekdays.
      "0:660;1:300 60;2:480;3:1434;4:310",
    ],
    days: "0312000",
  },
  directions: [
    { headsign: "Istok", end: "D" },
    { headsign: "Zapad", end: "A" },
  ],
  feedDates: { first: "2027-01-07", last: "2027-01-13" },
  serviceDates: {
    radniDan: "2027-01-07",
    subota: "2027-01-09",
    nedjelja: "2027-01-10",
  },
}

const at = (iso: string) => currentNow(new Date(`${iso}+01:00`))
const board = (name: string) => stopBoard(line, name)!

describe("stopBoard()", () => {
  it("adds up each trip's own times, not a typical offset", () => {
    expect(board("C").schedule.timetable.radniDan).toEqual([
      [
        { hour: 5, minutes: [10] },
        { hour: 6, minutes: [10] },
        { hour: 8, minutes: [12] },
      ],
      [{ hour: 5, minutes: [14] }],
    ])
  })

  it("names where short trips end, except where they cannot be boarded", () => {
    const { schedule } = board("B")
    expect(schedule.timetable.radniDan[0].at(-1)).toEqual({
      hour: 23,
      minutes: [59],
      ends: { 59: "C" },
    })
    expect(board("C").schedule.timetable.radniDan[0].at(-1)!.hour).toBe(8)
  })

  it("tells the two calls of a loop apart by the next stop", () => {
    const { boardings, schedule } = board("F")
    expect(boardings.map((b) => boardingLabel(line, b))).toEqual([
      "smjer Istok, sljedeća G",
      "smjer Istok, sljedeća E",
    ])
    expect(schedule.timetable.radniDan.map((rows) => rows[0].minutes)).toEqual([
      [2],
      [7],
    ])
    const list = ["E", "F", "G", "F", "E"].map((name) => ({ name }))
    expect([1, 3].map((i) => boardingAt(board("F"), 0, list, i))).toEqual([
      0, 1,
    ])
    expect(boardingAt(board("E"), 0, list, 4)).toBe(-1)
  })

  it("says where the line ends and which way it does not stop", () => {
    expect(board("D").service).toEqual(["ends", "boards"])
    expect(board("A").service).toEqual(["boards", "ends"])
    expect(board("B").service).toEqual(["boards", "skips"])
    expect(stopBoard(line, "X")).toBeNull()
  })

  it("follows the date, and only where it differs at this stop", () => {
    expect(board("B").schedule.specialDays.dates).toEqual({})
    const { schedule } = board("G")
    expect(tableKeyOn(schedule, "2027-01-08")).toBe("0")
    expect(tableRows(schedule, "0")).toEqual([
      [{ hour: 11, minutes: [4], ends: { 4: "E" } }],
    ])
  })

  it("carries a trip that passes midnight on its way to the stop", () => {
    const line2: LineCalls = {
      ...line,
      stopTimes: {
        ...line.stopTimes,
        patterns: ["0:0 1 2 3"],
        runs: ["0:5 5 5"],
        tables: ["0:1434", "", ""],
        days: "0012000",
      },
    }
    const { schedule } = stopBoard(line2, "C")!
    const up = upcomingDepartures(schedule, 0, at("2027-01-08T00:01:00"))
    expect(up).toMatchObject({ times: [4], ahead: 3, serviceMinute: 1444 })
  })
})

/** The last weekday hour from A. */
function lastFromA(calls: LineCalls) {
  return terminalSchedule(calls, ["A", "D"]).timetable.radniDan[0].at(-1)
}

describe("terminalSchedule()", () => {
  // Line 284 from Ivanja Reka, 7:09 on a weekday: the trip starts in Dumovec.
  it("includes trips that start before the terminal and pass through it", () => {
    const { timetable } = terminalSchedule(line, ["B", "C"])
    expect(timetable.radniDan).toEqual([
      [
        { hour: 5, minutes: [5] },
        { hour: 6, minutes: [5] },
        { hour: 8, minutes: [6] },
        { hour: 23, minutes: [59] },
      ],
      [{ hour: 5, minutes: [14] }],
    ])
  })

  it("marks trips to the Dubrava depot and no other short ones", () => {
    const stops = ["A", "B", "Mandlova", "D", "E", "F", "G"]
    expect(lastFromA(line)).toEqual({ hour: 23, minutes: [54] })
    expect(
      lastFromA({ ...line, stopTimes: { ...line.stopTimes, stops } })
    ).toEqual({
      hour: 23,
      minutes: [54],
      dubravaDepot: [54],
    })
  })
})

describe("departures from Selska on line 109", () => {
  const data = pinnedLine("109")
  const pinned = stopBoard(
    {
      stopTimes: data.stopTimes,
      directions: data.directions.map(({ headsign, stops }) => ({
        headsign,
        end: stops.at(-1)!.name,
      })),
      feedDates: { first: "2026-11-23", last: "2027-03-31" },
      serviceDates: {
        radniDan: "2026-12-22",
        subota: "2026-12-19",
        nedjelja: "2026-12-20",
      },
    },
    "Selska"
  )!

  it("covers both directions", () => {
    const now = at("2026-11-24T08:00:00")
    expect(
      [0, 1].map((dir) =>
        upcomingDepartures(pinned.schedule, dir, now)!.times.map((t) => hhmm(t))
      )
    ).toEqual([
      ["08:07", "08:15", "08:40"],
      ["08:14", "08:30", "08:46"],
    ])
  })
})

describe("nearestStop()", () => {
  const places = [
    { name: "A", lat: 45.8, lon: 15.95 },
    { name: "B", lat: 45.81, lon: 15.95 },
    { name: "X", lat: 45.805, lon: 15.95, extra: true },
  ]
  const near = (latitude: number, accuracy = 20) =>
    nearestStop(places, { latitude, longitude: 15.95, accuracy })

  it("prefers a stop every trip calls at unless another is much closer", () => {
    expect(near(45.8015)).toMatchObject({ name: "A", sure: true })
    expect(near(45.8045)).toMatchObject({ name: "X" })
  })
  it("asks first when the rider is far away or the position is rough", () => {
    expect(near(45.9)).toMatchObject({ name: "B", sure: false })
    expect(near(45.8, 5000)).toMatchObject({ name: "A", sure: false })
  })
  it("writes distances the Croatian way", () => {
    expect([0.002, 0.237, 3.44].map((km) => distanceLabel(km))).toEqual([
      "10 m",
      "240 m",
      "3,4 km",
    ])
  })
})
