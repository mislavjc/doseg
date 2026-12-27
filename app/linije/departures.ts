import type { HourRow } from "@/lib/generated/HourRow"

import {
  addDays,
  dayMonth,
  tableKeyOn,
  tableRows,
  WEEKDAY_ACC,
  weekdayOf,
} from "./service-day"
import type { LineSchedule, TableKey, TimetableRow } from "./service-day"

export interface Now {
  /** Zagreb calendar date, "2026-12-28". */
  date: string
  minute: number
  instant: number
}

const DAY = 24 * 60
/** How far to look for the next departure: past the longest school holiday a
 *  line can sit out inside one timetable. */
const HORIZON_DAYS = 31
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
      departureMinutes(rows)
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
    key === tableKeyOn(schedule, addDays(now.date, -1)) &&
    DAY + now.minute < (lastHour + 1) * 60
  ) {
    return DAY + now.minute
  }
  return key === tableKeyOn(schedule, now.date) ? now.minute : null
}

/** One direction's departures as service-day minutes, ascending. */
function departureMinutes(rows: Array<HourRow>): Array<number> {
  return rows
    .flatMap((r) => r.minutes.map((m) => r.hour * 60 + m))
    .toSorted((a, b) => a - b)
}

/** First departure at or after `fromMin` in one direction, or null. */
export function nextDeparture(
  rows: Array<HourRow>,
  fromMin: number
): number | null {
  return departureMinutes(rows).find((t) => t >= fromMin) ?? null
}

export interface Upcoming {
  times: Array<number>
  depotTimes?: Array<number>
  /** Last stop of the trips that do not run to the end of the line, by time. */
  ends?: Record<number, string>
  dayOffset: number
  serviceDay: TableKey
  serviceMinute: number
  ahead: number
}

function elapsedMinutes(now: Now, dayOffset: number, minute: number) {
  const ahead = dayOffset * DAY + minute - now.minute
  const after = (minutes: number) =>
    currentNow(new Date(now.instant + minutes * 60_000)).minute
  const projected = after(ahead)
  if (projected === minute) {
    return ahead
  }
  const drift = ((projected - minute + DAY * 1.5) % DAY) - DAY / 2
  const adjusted = ahead - drift
  return adjusted >= 0 && after(adjusted) === minute ? adjusted : null
}

export function upcomingDepartures(
  schedule: LineSchedule,
  dir: number,
  now: Now,
  count = 3
): Upcoming | null {
  for (let dayOffset = 0; dayOffset <= HORIZON_DAYS; dayOffset++) {
    const date = addDays(now.date, dayOffset)
    const previous = tableKeyOn(schedule, addDays(date, -1))
    const today = tableKeyOn(schedule, date)
    const previousRows = tableRows(schedule, previous)[dir] ?? []
    const todayRows = tableRows(schedule, today)[dir] ?? []
    const from = dayOffset === 0 ? now.minute : 0
    const overnight = departureMinutes(previousRows)
      .filter((t) => t >= DAY + from)
      .map((t) => t - DAY)
    const regular = departureMinutes(todayRows).filter(
      (t) => t >= from && t < DAY
    )
    const times: Array<number> = []
    let ahead = 0
    for (const t of [...overnight, ...regular].toSorted((a, b) => a - b)) {
      const elapsed = elapsedMinutes(now, dayOffset, t)
      if (elapsed === null) {
        continue
      }
      if (times.length === 0) {
        ahead = elapsed
      }
      times.push(t)
      if (times.length === count) {
        break
      }
    }
    if (times.length > 0) {
      const spilled = overnight.includes(times[0])
      const rowOf = (t: number): TimetableRow | undefined => {
        const spill = overnight.includes(t)
        const hour = Math.floor(t / 60) + (spill ? 24 : 0)
        return (spill ? previousRows : todayRows).find((r) => r.hour === hour)
      }
      const depotTimes = times.filter((t) =>
        rowOf(t)?.dubravaDepot?.includes(t % 60)
      )
      const ends = Object.fromEntries(
        times.flatMap((t) => {
          const end = rowOf(t)?.ends?.[t % 60]
          return end ? [[t, end]] : []
        })
      )
      return {
        times,
        ...(depotTimes.length > 0 && { depotTimes }),
        ...(Object.keys(ends).length > 0 && { ends }),
        ahead,
        dayOffset,
        serviceDay: spilled ? previous : today,
        serviceMinute: times[0] + (spilled ? DAY : 0),
      }
    }
  }
  return null
}

/** "za 4 min", "za 1 h 20 min", "noćas", "sutra", "u ponedjeljak",
 *  "7. siječnja" from a week ahead on. */
export function whenLabel(now: Now, up: Upcoming): string {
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
