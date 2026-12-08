import type { HourRow } from "@/lib/generated/HourRow"
import type { LineTimetable } from "@/lib/generated/LineTimetable"

/**
 * Clock maths shared by the timetable and the "sljedeći polasci" block. GTFS
 * service days run past midnight (hour 24 = 00 of the next calendar day), so
 * "now" is expressed as minutes into the service day that is still running.
 */

type DayKey = keyof LineTimetable

export interface Now {
  dayKey: DayKey
  /** Minutes into the GTFS service day (04:00 → 240; 01:30 → 1530). */
  serviceMin: number
  /** Weekday of the running service day, 0 = Sunday. */
  weekday: number
}

const NIGHT_CUTOFF_H = 4

function dayKeyOf(weekday: number): DayKey {
  return weekday === 0 ? "nedjelja" : weekday === 6 ? "subota" : "radniDan"
}

export function currentNow(d: Date = new Date()): Now {
  let weekday = d.getDay()
  let serviceMin = d.getHours() * 60 + d.getMinutes()
  if (d.getHours() < NIGHT_CUTOFF_H) {
    // Past-midnight departures belong to yesterday's service day.
    serviceMin += 24 * 60
    weekday = (weekday + 6) % 7
  }
  return { dayKey: dayKeyOf(weekday), serviceMin, weekday }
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
  /** Service-day minutes of the next departure and the ones after it. */
  times: Array<number>
  /** Service days ahead of now (0 = the running service day). */
  dayOffset: number
}

/** The next `count` departures from one terminal, looking up to a week ahead
 *  when the running service day has none left. */
export function upcomingDepartures(
  timetable: LineTimetable,
  dir: number,
  now: Now,
  count = 3
): Upcoming | null {
  for (let dayOffset = 0; dayOffset < 8; dayOffset++) {
    const key = dayKeyOf((now.weekday + dayOffset) % 7)
    const from = dayOffset === 0 ? now.serviceMin : 0
    const times = departureMinutes(timetable[key][dir] ?? []).filter(
      (t) => t >= from
    )
    if (times.length > 0) {
      return { times: times.slice(0, count), dayOffset }
    }
  }
  return null
}

const DAY = 24 * 60
const WEEKDAY_ACC = [
  "nedjelju",
  "ponedjeljak",
  "utorak",
  "srijedu",
  "četvrtak",
  "petak",
  "subotu",
]

/** "za 4 min", "za 1 h 20 min", "noćas", "sutra", "u ponedjeljak". */
export function whenLabel(now: Now, up: Upcoming): string {
  const t = up.times[0]
  const ahead = up.dayOffset * DAY + t - now.serviceMin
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
  const nowDay = Math.floor(now.serviceMin / DAY)
  const calDays = up.dayOffset + Math.floor(t / DAY) - nowDay
  if (calDays === 0) {
    return "danas"
  }
  if (up.dayOffset === 0) {
    // Still tonight's service, past midnight.
    return "noćas"
  }
  if (calDays === 1) {
    return "sutra"
  }
  return `u ${WEEKDAY_ACC[(now.weekday + up.dayOffset + Math.floor(t / DAY)) % 7]}`
}

/** Service-day minutes as a zero-padded clock ("00:11" for 24:11). */
export function hhmm(t: number): string {
  const h = Math.floor(t / 60) % 24
  return `${String(h).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
}
