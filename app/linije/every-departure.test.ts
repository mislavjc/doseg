import { describe, expect, it } from "vitest"

import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { suspensionsOf } from "@/lib/suspensions"

import { currentNow, nextDepartures } from "./departures"
import type { Answer } from "./departures"
import type { LineSchedule } from "./service-day"
import { stopBoard, terminalSchedule } from "./stop-times"
import type { LineCalls } from "./stop-times"

/**
 * nextDepartures() against a second, slower way to the same answer: write down
 * the instant of every departure of the whole feed, then read off the first
 * ones. It shares only currentNow() and the suspension list with the code it
 * checks. See .claude/skills/verify-departures.
 *
 * A third of the stops and terminals of every line are asked on one day of the
 * feed, which differs from stop to stop. DEPARTURES=all asks at every stop on
 * every day, which takes over an hour.
 */

const ALL = process.env.DEPARTURES === "all"
const TIMEOUT = ALL ? 6 * 3_600_000 : 120_000
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const index = loadLineIndex()
const ordinal = (date: string) => Date.parse(date) / DAY
const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)
const FIRST = ordinal(index.feedDates.first)
const LAST = ordinal(index.feedDates.last)

/** 31 weeks on, the feed's spring clock change falls on the autumn one. */
const AUTUMN = 31 * 7

/** Real instants at which clocks in Zagreb show this minute of this day. */
const instants = new Map<number, Map<number, Array<number>>>()
function instantsOf(day: number, minute: number): Array<number> {
  let clock = instants.get(day)
  if (!clock) {
    clock = new Map()
    for (
      let t = day * DAY - 3 * 60 * MINUTE;
      t < (day + 1) * DAY;
      t += MINUTE
    ) {
      const now = currentNow(new Date(t))
      if (now.date === dateOf(day)) {
        clock.set(now.minute, [...(clock.get(now.minute) ?? []), t])
      }
    }
    instants.set(day, clock)
  }
  return clock.get(minute) ?? []
}
const startOf = (day: number) => instantsOf(day, 0)[0]

interface Leaves {
  day: number
  serviceDate: string
  serviceMinute: number
  /** Earliest and latest it can leave. */
  from: number
  to: number
}

function leaves(service: number, serviceMinute: number): Leaves {
  const day = service + Math.floor(serviceMinute / 1440)
  const minute = serviceMinute % 1440
  const elapsed = startOf(day) + minute * MINUTE
  const wall = instantsOf(day, minute)
  const night = serviceMinute >= 1440 || minute < 240
  const changes = startOf(day + 1) - startOf(day) !== DAY
  // At night after a change, by the clock on the wall or by hours passed. A
  // minute the spring change skips is read as if the clock had not moved.
  const skipped = elapsed - 60 * MINUTE
  const possible =
    changes && night && minute >= 120
      ? [elapsed, ...(wall.length > 0 ? wall : [skipped])].map((t) =>
          Math.max(t, startOf(day) + 120 * MINUTE)
        )
      : wall.slice(0, 1)
  return {
    day,
    serviceDate: dateOf(service),
    serviceMinute,
    from: Math.min(...possible),
    to: Math.max(...possible),
  }
}

/** Service-day minutes at which a trip of the feed leaves `stop`, per day of
 *  the feed, direction and, when the line passes twice, next stop. */
function trips(line: LineCalls, stop: string, dir: number, next?: string) {
  const { stops, patterns, runs, tables, days } = line.stopTimes
  const perTable = tables.map((table): Array<number> => {
    const minutes = new Set<number>()
    for (const [run, first] of table.split(";").map((x) => x.split(":"))) {
      if (run === "") {
        continue
      }
      const [pattern, gaps] = runs[Number(run)].split(":")
      const [direction, calls] = patterns[Number(pattern)].split(":")
      if (Number(direction) !== dir) {
        continue
      }
      const names = calls.split(" ").map((call) => stops[Number(call)])
      const travel = gaps.split(" ").map(Number)
      const starts = first.split(" ").map(Number)
      for (let i = 0; i < names.length; i++) {
        const after = names.slice(i).find((name) => name !== stop)
        if (
          names[i] !== stop ||
          names[i - 1] === stop ||
          after === undefined ||
          (next !== undefined && after !== next)
        ) {
          continue
        }
        let at = travel.slice(0, i).reduce((a, b) => a + b, 0)
        for (const gap of starts) {
          at += gap
          minutes.add(at)
        }
      }
    }
    return Array.from(minutes)
  })
  return Array.from(days, (digit) => perTable[Number.parseInt(digit, 36)])
}

const covers = (
  { first, last }: { first: string; last: string | null },
  day: number
) => ordinal(first) <= day && (last === null || day <= ordinal(last))

function reference(perDay: Array<Array<number>>, broj: string, shift: number) {
  const suspensions =
    shift === 0 ? suspensionsOf(broj).filter((s) => !s.notice) : []
  const cancelled = (day: number) => suspensions.find((s) => covers(s, day))
  /** Days for which ZET gives an interval and no times. */
  const vague = (day: number) =>
    shift === 0 &&
    suspensionsOf(broj).some(
      (s) => s.notice?.interval !== undefined && covers(s, day)
    )
  const first = FIRST + shift
  const last = LAST + shift
  const unknown = (day: number) => {
    const suspension = cancelled(day)
    return suspension
      ? suspension.partial !== undefined
      : day < first || day > last || vague(day)
  }
  const all = perDay
    .flatMap((minutes, i) =>
      cancelled(first + i) || vague(first + i)
        ? []
        : minutes.map((m) => leaves(first + i, m))
    )
    .toSorted((a, b) => a.from - b.from || b.to - a.to)
  // Past the last day only a suspension keeps the answer known.
  const stops = Array.from(
    { length: last + 2 - first + 1 },
    (_, i) => first - 1 + i
  ).filter((day) => unknown(day))

  return (day: number) => {
    const stop = stops.find((d) => d >= day) ?? Number.POSITIVE_INFINITY
    const next = all.find((d) => d.day > day)?.day
    const near = all.filter(
      (d) =>
        // What is left of the night before an interval still holds.
        (d.day < stop || (d.day === stop && vague(stop))) &&
        (d.day === day || d.day === next)
    )
    return (instant: number): Answer | object => {
      const wall = (instant - startOf(day)) / MINUTE
      if ((wall < 240 && unknown(day - 1)) || (stop === day && !vague(day))) {
        return { kind: "unknown", why: "timetable" }
      }
      const ahead = near.filter(
        (d, i) =>
          d.to >= instant &&
          d.serviceMinute % 1440 !==
            (near[i - 1]?.day === d.day ? near[i - 1].serviceMinute % 1440 : -1)
      )
      if (ahead.length === 0) {
        return stop - day > 7
          ? { kind: "none" }
          : { kind: "unknown", why: "timetable" }
      }
      const unsure = ahead.findIndex((d) => d.from !== d.to)
      return unsure === 0
        ? { kind: "unknown", why: "clocks" }
        : {
            kind: "next",
            departures: ahead
              .slice(0, unsure === -1 ? 3 : Math.min(3, unsure))
              .flatMap((d) =>
                d.day === ahead[0].day
                  ? {
                      serviceDate: d.serviceDate,
                      serviceMinute: d.serviceMinute,
                      time: d.serviceMinute % 1440,
                      ahead: (d.from - instant) / MINUTE,
                      dayOffset: d.day - day,
                    }
                  : []
              ),
          }
    }
  }
}

/** Answers change only as a departure's minute starts or ends, at midnight, at
 *  4:00 and as the clocks change, so those minutes stand for all others. */
function* moments(schedule: LineSchedule, dir: number, day: number) {
  const start = startOf(day)
  const end = startOf(day + 1)
  const hours = [0, 1, 2, 3, 4, 5, 12]
  const minutes = new Set(hours.flatMap((h) => [h * 60, h * 60 + 59]))
  const { timetable, specialDays } = schedule
  for (const table of [...Object.values(timetable), ...specialDays.variants]) {
    for (const { hour, minutes: at } of table[dir] ?? []) {
      for (const m of at) {
        for (const shift of end - start === DAY ? [0] : [-60, 0, 60]) {
          minutes.add(((hour % 24) * 60 + m + shift + 1440) % 1500)
          minutes.add(((hour % 24) * 60 + m + shift + 1441) % 1500)
        }
      }
    }
  }
  for (const minute of minutes) {
    if (start + minute * MINUTE < end) {
      yield start + minute * MINUTE
    }
  }
}

function lineCalls(broj: string, shift: number) {
  const data = loadLineData(broj)!
  const moved = (date: string) => dateOf(ordinal(date) + shift)
  const suspensions = suspensionsOf(broj)
  const calls: LineCalls = {
    stopTimes: data.stopTimes,
    directions: data.directions.map(({ headsign, stops }) => ({
      headsign,
      end: stops[stops.length - 1].name,
    })),
    feedDates: {
      first: moved(index.feedDates.first),
      last: moved(index.feedDates.last),
    },
    serviceDates: {
      radniDan: moved(index.serviceDates.radniDan),
      subota: moved(index.serviceDates.subota),
      nedjelja: moved(index.serviceDates.nedjelja),
    },
    ...(shift === 0 && suspensions.length > 0 && { suspensions }),
  }
  return { data, calls }
}

/** Every place of the line a rider can ask about, terminals included. */
function boards(broj: string, shift: number) {
  const { data, calls } = lineCalls(broj, shift)
  const terminals = data.directions.map(({ stops }) => stops[0].name)
  const starting = {
    timetable: data.timetable,
    specialDays: data.specialDays,
    feedDates: calls.feedDates,
  }
  return [
    ...calls.stopTimes.stops.flatMap((stop) => {
      const { boardings, schedule } = stopBoard(calls, stop)!
      return boardings.map(({ dir, next }, i) => ({
        name: `${stop}, smjer ${dir}${next === undefined ? "" : ` (${next})`}`,
        schedule,
        at: i,
        perDay: trips(calls, stop, dir, next),
      }))
    }),
    ...terminals.map((stop, dir) => ({
      name: `s terminala ${stop}`,
      schedule: terminalSchedule(calls, terminals, starting),
      at: dir,
      perDay: trips(calls, stop, dir),
    })),
  ]
}

function compare(
  broj: string,
  shift: number,
  daysOf: (n: number) => Array<number>
) {
  const wrong: Array<object> = []
  let asked = 0
  for (const [n, { name, schedule, at, perDay }] of boards(
    broj,
    shift
  ).entries()) {
    const expected = reference(perDay, broj, shift)
    for (const day of daysOf(n)) {
      const right = expected(day)
      for (const instant of moments(schedule, at, day)) {
        // Half a minute in: an answer may not depend on the second.
        const answer = nextDepartures(
          schedule,
          at,
          currentNow(new Date(instant + MINUTE / 2))
        )
        const shown =
          answer.kind === "next"
            ? {
                kind: "next",
                departures: answer.departures.map(
                  ({ serviceDate, serviceMinute, time, ahead, dayOffset }) => ({
                    serviceDate,
                    serviceMinute,
                    time,
                    ahead,
                    dayOffset,
                  })
                ),
              }
            : answer
        const truth = right(instant)
        asked++
        if (
          wrong.length < 3 &&
          JSON.stringify(shown) !== JSON.stringify(truth)
        ) {
          wrong.push({
            stop: name,
            at: new Date(instant).toLocaleString("hr", {
              timeZone: "Europe/Zagreb",
            }),
            shown,
            right: truth,
          })
        }
      }
    }
  }
  return { wrong, asked }
}

const lines = index.lines.map(({ broj }) => broj)
const feedDays = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i)

/** The days on which the n-th board of a line is asked. */
function sample(n: number, broj: string): Array<number> {
  if (ALL) {
    return [FIRST - 1, ...feedDays, LAST + 1]
  }
  const seed = n + Number.parseInt(broj, 10)
  return seed % 3 === 0 ? [FIRST + ((seed * 37) % feedDays.length)] : []
}
const some = (days: Array<number>) => (n: number) =>
  ALL || n % 7 === 0 ? days : []

const HOLIDAYS = [
  ["2026-12-20", "2026-12-21", "2026-12-24", "2026-12-25", "2026-12-31"],
  ["2027-01-01", "2027-01-05", "2027-01-06", "2027-01-07", "2027-03-27"],
  ["2027-03-28", "2027-03-29", "2027-03-31", "2027-04-01"],
].flatMap((dates) => dates.map((date) => ordinal(date)))
const AUTUMN_DAYS = ["2027-10-30", "2027-10-31", "2027-11-01"].map((date) =>
  ordinal(date)
)

describe("the next departure is the feed's next departure", () => {
  it.each(lines)(
    "linija %s",
    (broj) => {
      const { wrong } = compare(broj, 0, (n) => sample(n, broj))
      expect(wrong).toEqual([])
    },
    TIMEOUT
  )

  it.each(["6", "31", "109", "128", "172", "236", "268", "284"])(
    "linija %s on holidays, as the clocks change and at the feed's ends",
    (broj) => {
      const { wrong, asked } = compare(broj, 0, some(HOLIDAYS))
      expect(wrong).toEqual([])
      expect(asked).toBeGreaterThan(0)
      expect(compare(broj, AUTUMN, some(AUTUMN_DAYS)).wrong).toEqual([])
    },
    TIMEOUT
  )
})
