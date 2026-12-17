import type { HourRow } from "@/lib/generated/HourRow"
import type { LineTimetable } from "@/lib/generated/LineTimetable"

type DayKey = keyof LineTimetable

export interface Now {
  dayKey: DayKey
  minute: number
  weekday: number
  instant: number
}

const DAY = 24 * 60
export const TIME_ZONE = "Europe/Zagreb"
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
})
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function dayKeyOf(weekday: number): DayKey {
  return weekday === 0 ? "nedjelja" : weekday === 6 ? "subota" : "radniDan"
}

export function currentNow(d: Date = new Date()): Now {
  const parts = Object.fromEntries(
    clock.formatToParts(d).map(({ type, value }) => [type, value])
  )
  const weekday = weekdays.indexOf(parts.weekday)
  const minute = Number(parts.hour) * 60 + Number(parts.minute)
  return { dayKey: dayKeyOf(weekday), minute, weekday, instant: d.getTime() }
}

export function tableMinute(
  now: Now,
  key: DayKey,
  hour: number,
  lastHour: number
): number | null {
  if (
    hour >= 24 &&
    key === dayKeyOf((now.weekday + 6) % 7) &&
    DAY + now.minute < (lastHour + 1) * 60
  ) {
    return DAY + now.minute
  }
  return key === now.dayKey ? now.minute : null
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
  dayOffset: number
  serviceDay: DayKey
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
  timetable: LineTimetable,
  dir: number,
  now: Now,
  count = 3
): Upcoming | null {
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const weekday = (now.weekday + dayOffset) % 7
    const previous = dayKeyOf((weekday + 6) % 7)
    const today = dayKeyOf(weekday)
    const from = dayOffset === 0 ? now.minute : 0
    const overnight = departureMinutes(timetable[previous][dir] ?? [])
      .filter((t) => t >= DAY + from)
      .map((t) => t - DAY)
    const regular = departureMinutes(timetable[today][dir] ?? []).filter(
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
      const depotTimes = times.filter((t) => {
        const spill = overnight.includes(t)
        const hour = Math.floor(t / 60) + (spill ? 24 : 0)
        return timetable[spill ? previous : today][dir]?.some(
          (r) => r.hour === hour && r.dubravaDepot?.includes(t % 60)
        )
      })
      return {
        times,
        ...(depotTimes.length > 0 && { depotTimes }),
        ahead,
        dayOffset,
        serviceDay: spilled ? previous : today,
        serviceMinute: times[0] + (spilled ? DAY : 0),
      }
    }
  }
  return null
}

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
  return `u ${WEEKDAY_ACC[(now.weekday + up.dayOffset) % 7]}`
}

/** Service-day minutes as a zero-padded clock ("00:11" for 24:11). */
export function hhmm(t: number): string {
  const h = Math.floor(t / 60) % 24
  return `${String(h).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
}
