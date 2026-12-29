import {
  addDays,
  dayMonth,
  INTERVAL,
  tableKeyOn,
  tableRows,
  timesKeyOn,
  UNKNOWN,
  WEEKDAY_ACC,
  weekdayOf,
} from "./service-day"
import type { LineSchedule, TableKey, TimetableRow } from "./service-day"

/**
 * The one place that decides which departure a rider sees next. Everything
 * shown as "next" on line pages comes from nextDepartures(): a departure with
 * the table and service day it was read from, "none", or "unknown". What must
 * hold is listed and checked by .claude/skills/verify-departures.
 */

export interface Now {
  /** Zagreb calendar date, "2026-12-28". */
  date: string
  minute: number
  instant: number
}

const DAY = 24 * 60
const MINUTE_MS = 60_000
/** Days without a departure after which a line counts as not running, not as
 *  a line whose next timetable we lack. */
const WEEK = 7
/** On both days the clocks change, times until 2:00 are certain. */
const CLOCKS_CHANGE = 2 * 60
/** The first trams and buses of the day service leave from 4:00. */
const NIGHT_ENDS = 4 * 60
export const TIME_ZONE = "Europe/Zagreb"
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})

export function currentNow(d: Date = new Date()): Now {
  const parts = Object.fromEntries(
    clock.formatToParts(d).map(({ type, value }) => [type, value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    instant: d.getTime(),
  }
}

/**
 * The service day riders are on: yesterday's while it still has a departure
 * after midnight and today's first one has not come, else today's.
 */
export function serviceDateAt(schedule: LineSchedule, now: Now): string {
  const yesterday = addDays(now.date, -1)
  const minutesOn = (date: string) =>
    tableRows(schedule, tableKeyOn(schedule, date)).flatMap((rows) =>
      rows.flatMap((r) => r.minutes.map((m) => r.hour * 60 + m))
    )
  const stillOut = minutesOn(yesterday).some((t) => t >= DAY + now.minute)
  const started = minutesOn(now.date).some((t) => t <= now.minute)
  return stillOut && !started ? yesterday : now.date
}

/** Now on the clock of table `key`'s row `hour`, or null when that table is
 *  not running. */
export function tableMinute(
  schedule: LineSchedule,
  now: Now,
  key: TableKey,
  hour: number,
  lastHour: number
): number | null {
  if (
    hour >= 24 &&
    key === timesKeyOn(schedule, addDays(now.date, -1)) &&
    DAY + now.minute < (lastHour + 1) * 60
  ) {
    return DAY + now.minute
  }
  return key === timesKeyOn(schedule, now.date) ? now.minute : null
}

/** The instant a day begins in Zagreb, which is one or two hours ahead of UTC. */
function midnight(date: string): number {
  const summer = Date.parse(`${date}T00:00:00Z`) - 2 * 60 * MINUTE_MS
  return currentNow(new Date(summer)).date === date
    ? summer
    : summer + 60 * MINUTE_MS
}

export interface Departure {
  /** Minutes on the wall clock of the day it leaves. */
  time: number
  /** Minutes until then. */
  ahead: number
  /** Calendar days until then. */
  dayOffset: number
  /** Where it was read: the service day, its table and the minutes in it. */
  serviceDate: string
  table: TableKey
  serviceMinute: number
  /** Runs to the Dubrava depot. */
  depot?: true
  /** Last stop, when it is not the end of the line. */
  end?: string
}

export type Answer =
  | { kind: "next"; departures: Array<Departure> }
  /** The timetable is known and has no departure. */
  | { kind: "none" }
  /** No timetable for that day, only an interval, or a night on which the
   *  clocks change. */
  | { kind: "unknown"; why: "timetable" | "clocks" }

interface Candidate extends Pick<
  Departure,
  "time" | "serviceDate" | "table" | "serviceMinute"
> {
  row: TimetableRow
  /** Real minutes from midnight: the earliest and the latest it can leave. */
  from: number
  to: number
}

/**
 * Departures of one direction that leave on calendar day `date`: those of its
 * own service day before 24:00 and those of the previous one after it.
 *
 * On the two days a year with 23 or 25 hours, ZET adjusts night departures on
 * the spot and does not publish them ("bit će prilagođeni sukladno uputama
 * nadležne prometne službe", March 2025), so after the change they can leave
 * by either clock. Day service keeps to the clock on the wall.
 */
function departuresOn(
  schedule: LineSchedule,
  dir: number,
  date: string,
  shift: number
): Array<Candidate> {
  const from = (serviceDate: string, spill: number) => {
    const table = timesKeyOn(schedule, serviceDate)
    return (tableRows(schedule, table)[dir] ?? []).flatMap((row) =>
      row.minutes.flatMap((m): Array<Candidate> => {
        const serviceMinute = row.hour * 60 + m
        const time = serviceMinute - spill
        if (time < 0 || (spill === 0 && time >= DAY)) {
          return []
        }
        const wall = time + shift
        const atNight = spill > 0 || time < NIGHT_ENDS
        return [
          {
            time,
            serviceDate,
            table,
            serviceMinute,
            row,
            ...(shift === 0 || time < CLOCKS_CHANGE
              ? { from: time, to: time }
              : atNight
                ? {
                    from: Math.max(CLOCKS_CHANGE, Math.min(time, wall)),
                    to: Math.max(time, wall),
                  }
                : { from: wall, to: wall }),
          },
        ]
      })
    )
  }
  return [...from(addDays(date, -1), DAY), ...from(date, 0)].toSorted(
    (a, b) => a.from - b.from || b.to - a.to
  )
}

function departureOf(
  { time, serviceDate, table, serviceMinute, row }: Candidate,
  ahead: number,
  dayOffset: number
): Departure {
  const minute = time % 60
  const end = row.ends?.[minute]
  return {
    time,
    ahead,
    dayOffset,
    serviceDate,
    table,
    serviceMinute,
    ...(row.dubravaDepot?.includes(minute) && { depot: true }),
    ...(end !== undefined && { end }),
  }
}

/** The next departures of one direction: up to `count`, all on the first
 *  calendar day that has one, since later ones are shown without their day. */
export function nextDepartures(
  schedule: LineSchedule,
  dir: number,
  now: Now,
  count = 3
): Answer {
  const noTimetable: Answer = { kind: "unknown", why: "timetable" }
  if (
    now.minute < NIGHT_ENDS &&
    [UNKNOWN, INTERVAL].includes(timesKeyOn(schedule, addDays(now.date, -1)))
  ) {
    return noTimetable
  }
  let begins = midnight(now.date)
  for (let dayOffset = 0; ; dayOffset++) {
    const date = addDays(now.date, dayOffset)
    if (tableKeyOn(schedule, date) === UNKNOWN) {
      return dayOffset > WEEK ? { kind: "none" } : noTimetable
    }
    if (date > schedule.feedDates.last) {
      // Only a suspension without a known end gets here.
      return { kind: "none" }
    }
    const ends = midnight(addDays(date, 1))
    const shift = (ends - begins) / MINUTE_MS - DAY
    // Whole minutes: a departure stays "sada" until its minute is over.
    const passed = Math.floor((now.instant - begins) / MINUTE_MS)
    // Two trips in the same minute are one time to a rider.
    const left = departuresOn(schedule, dir, date, shift).filter(
      ({ to, time }, i, all) =>
        to >= passed && all.findIndex((d) => d.time === time) === i
    )
    const unsure = left.findIndex(({ from, to }) => from !== to)
    if (unsure === 0) {
      return { kind: "unknown", why: "clocks" }
    }
    if (left.length > 0) {
      const sure = left.slice(
        0,
        unsure === -1 ? count : Math.min(count, unsure)
      )
      return {
        kind: "next",
        departures: sure.map((d) => departureOf(d, d.from - passed, dayOffset)),
      }
    }
    if (timesKeyOn(schedule, date) === INTERVAL) {
      return dayOffset > WEEK ? { kind: "none" } : noTimetable
    }
    begins = ends
  }
}

/** "za 4 min", "za 1 h 20 min", "noćas", "sutra", "u ponedjeljak",
 *  "7. siječnja" from a week ahead on. */
export function whenLabel(
  now: Now,
  up: Pick<Departure, "ahead" | "dayOffset" | "serviceMinute">
): string {
  const { ahead } = up
  if (ahead === 0) {
    return "sada"
  }
  if (ahead < 60) {
    return `za ${ahead} min`
  }
  if (ahead < 180) {
    const m = ahead % 60
    return `za ${Math.floor(ahead / 60)} h${m > 0 ? ` ${m} min` : ""}`
  }
  if (up.dayOffset === 0) {
    return "danas"
  }
  if (up.dayOffset === 1 && up.serviceMinute >= DAY) {
    return "noćas"
  }
  if (up.dayOffset === 1) {
    return "sutra"
  }
  const date = addDays(now.date, up.dayOffset)
  return up.dayOffset < 7 ? `u ${WEEKDAY_ACC[weekdayOf(date)]}` : dayMonth(date)
}

/** Service-day minutes as a zero-padded clock ("00:11" for 24:11). */
export function hhmm(t: number): string {
  const h = Math.floor(t / 60) % 24
  return `${String(h).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
}
