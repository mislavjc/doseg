import type { FeedDates } from "@/lib/generated/FeedDates"
import type { HourRow } from "@/lib/generated/HourRow"
import type { LineTimetable } from "@/lib/generated/LineTimetable"
import type { SpecialDays } from "@/lib/generated/SpecialDays"
import { intervalOn, suspensionOn } from "@/lib/suspension-rules"
import type { ShortTimetable } from "@/lib/suspensions"
import type { Suspension } from "@/lib/suspension-rules"

/** One hour of departures. `ends` names the last stop of the trips, by minute,
 *  that do not run to the end of the line. */
export interface TimetableRow extends HourRow {
  ends?: Record<number, string>
}

/** Everything needed to tell what a line runs on a given date. */
export interface LineSchedule {
  timetable: Record<keyof LineTimetable, Array<Array<TimetableRow>>>
  specialDays: {
    dates: SpecialDays["dates"]
    variants: Array<Array<Array<TimetableRow>>>
  }
  /** The days this schedule speaks for. On any other day it knows nothing. */
  feedDates: FeedDates
  /** Date the timetable was read from ZET, "2026-12-27". */
  published?: string
  /** Days ZET has cancelled outside the feed; they win over it. */
  suspensions?: Array<Suspension>
}

export type OrdinaryKey = keyof LineTimetable
/** A table: one of the ordinary three, or an index into the variants. */
export type TableKey = string
/** The empty table of a suspended day. */
const SUSPENDED: TableKey = "obustava"
/** No table: the day is outside the feed, or ZET runs the line in another way. */
export const UNKNOWN: TableKey = "nepoznato"
/** No table: ZET gives an interval instead of times. */
export const INTERVAL: TableKey = "razmak"

/** Calendar date `days` after an ISO date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function ordinaryKey(date: string): OrdinaryKey {
  const weekday = weekdayOf(date)
  return weekday === 0 ? "nedjelja" : weekday === 6 ? "subota" : "radniDan"
}

function isOrdinary(key: TableKey): key is OrdinaryKey {
  return key === "radniDan" || key === "subota" || key === "nedjelja"
}

export function suspensionOf(
  { suspensions = [] }: LineSchedule,
  date: string | null
): Suspension | undefined {
  return suspensionOn(suspensions, date)
}

/** Which table runs on a date. Never guesses: a day nobody gave us a timetable
 *  for is UNKNOWN, not an ordinary one. */
export function tableKeyOn(schedule: LineSchedule, date: string): TableKey {
  const suspension = suspensionOf(schedule, date)
  if (suspension) {
    return suspension.partial ? UNKNOWN : SUSPENDED
  }
  const { first, last } = schedule.feedDates
  return date < first || date > last
    ? UNKNOWN
    : (schedule.specialDays.dates[date] ?? ordinaryKey(date))
}

/** The table whose times hold on a date: that of tableKeyOn, unless ZET gives
 *  only an interval. */
export function timesKeyOn(schedule: LineSchedule, date: string): TableKey {
  return intervalOn(schedule.suspensions, date) === undefined
    ? tableKeyOn(schedule, date)
    : INTERVAL
}

/** Departures of one table, per direction. */
export function tableRows(
  { timetable, specialDays }: LineSchedule,
  key: TableKey
): Array<Array<TimetableRow>> {
  return isOrdinary(key)
    ? timetable[key]
    : (specialDays.variants[Number(key)] ?? [])
}

export function runs(rows: Array<Array<HourRow>>): boolean {
  return rows.some((dir) => dir.length > 0)
}

export function isSpecial(schedule: LineSchedule, date: string): boolean {
  return (
    date in schedule.specialDays.dates ||
    suspensionOf(schedule, date) !== undefined ||
    intervalOn(schedule.suspensions, date) !== undefined
  )
}

const DAY_MONTH = new Intl.DateTimeFormat("hr-HR", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})
const WEEKDAY_NOM = new Intl.DateTimeFormat("hr-HR", {
  weekday: "long",
  timeZone: "UTC",
})
export const WEEKDAY_ACC = [
  "nedjelju",
  "ponedjeljak",
  "utorak",
  "srijedu",
  "četvrtak",
  "petak",
  "subotu",
]
export const WEEKDAY_GEN = [
  "nedjelje",
  "ponedjeljka",
  "utorka",
  "srijede",
  "četvrtka",
  "petka",
  "subote",
]

/** "28. prosinca" */
export function dayMonth(date: string): string {
  return DAY_MONTH.format(new Date(`${date}T00:00:00Z`))
}

/** "ponedjeljak 28. prosinca" */
export function longDay(date: string): string {
  return `${WEEKDAY_NOM.format(new Date(`${date}T00:00:00Z`))} ${dayMonth(date)}`
}

/** Whether a line runs its Sunday timetable on `date`, the ordinary one or that
 *  of the Sunday next to it: how ZET runs public holidays. Compares departures,
 *  since equal tables share one key. */
function runsLikeSunday(schedule: LineSchedule, date: string): boolean {
  const departures = (key: TableKey) => JSON.stringify(tableRows(schedule, key))
  const before = addDays(date, -weekdayOf(date))
  const own = departures(tableKeyOn(schedule, date))
  return [
    "nedjelja",
    tableKeyOn(schedule, before),
    tableKeyOn(schedule, addDays(before, 7)),
  ].some((key) => departures(key) === own)
}

/** "4: 30 45; 5: 00 15" as hour rows. */
function printedRows(table: string): Array<TimetableRow> {
  return table.split("; ").map((row) => {
    const [hour, minutes] = row.split(": ")
    return { hour: Number(hour), minutes: minutes.split(" ").map(Number) }
  })
}

/** The schedule of a ZET timetable that stands in for the line's own while
 *  `suspension` lasts. Its Sunday table runs on the weekdays on which `line`
 *  runs like on Sunday. */
export function shortSchedule(
  { tables }: ShortTimetable,
  line: LineSchedule,
  { first, last }: Suspension
): LineSchedule {
  const feed = { ...line, suspensions: undefined }
  const days = line.feedDates
  return {
    timetable: {
      radniDan: tables.radniDan.map((table) => printedRows(table)),
      subota: tables.subota.map((table) => printedRows(table)),
      nedjelja: tables.nedjelja.map((table) => printedRows(table)),
    },
    specialDays: {
      dates: Object.fromEntries(
        Object.keys(line.specialDays.dates)
          .filter((date) => weekdayOf(date) !== 0 && runsLikeSunday(feed, date))
          .map((date) => [date, "nedjelja"])
      ),
      variants: [],
    },
    feedDates: {
      first: first > days.first ? first : days.first,
      last: last !== null && last < days.last ? last : days.last,
    },
    published: line.published,
  }
}

/** Last date in a row on which `date`'s kind of day keeps running its table.
 *  Other kinds of day in between do not end it: a school holiday's weekday
 *  timetable carries on after the weekend, and after a public holiday. */
function lastDateLike(schedule: LineSchedule, date: string): string {
  const key = tableKeyOn(schedule, date)
  let last = date
  for (
    let next = addDays(date, 1);
    next <= schedule.feedDates.last;
    next = addDays(next, 1)
  ) {
    if (ordinaryKey(next) !== ordinaryKey(date)) {
      continue
    }
    if (tableKeyOn(schedule, next) === key) {
      last = next
    } else if (!isSpecial(schedule, next) || !runsLikeSunday(schedule, next)) {
      break
    }
  }
  return last
}

/** "nedjeljnom voznom redu" when the line runs a Sunday table on another day,
 *  the ordinary one or that of the Sunday next to it. Same for Saturday. */
function timetableName(schedule: LineSchedule, date: string): string {
  const key = tableKeyOn(schedule, date)
  const weekday = weekdayOf(date)
  for (const [day, ordinary, name] of [
    [0, "nedjelja", "nedjeljnom voznom redu"],
    [6, "subota", "subotnjem voznom redu"],
  ] as const) {
    const before = addDays(date, -((weekday - day + 7) % 7))
    const near = [before, addDays(before, 7)]
    if (
      weekday !== day &&
      (key === ordinary || near.some((d) => tableKeyOn(schedule, d) === key))
    ) {
      return name
    }
  }
  return key === "radniDan"
    ? "voznom redu za radni dan"
    : "izmijenjenom voznom redu"
}

/** Days after which a timetable we have not replaced is likely an old one: in
 *  late 2026 ZET issued a new one about every two weeks. */
const OLD_AFTER = 35

function oldTimetableNote(
  { published }: LineSchedule,
  today: string
): string | null {
  return published !== undefined && addDays(published, OLD_AFTER) < today
    ? `Raspored je od ${dayMonth(published)}, ZET ga je otad mogao promijeniti.`
    : null
}

/**
 * What a rider should know about the timetable of service day `date`, or null
 * when it is the ordinary one. `today` is the calendar date: after midnight
 * the previous service day is still running.
 */
export function serviceDayNote(
  schedule: LineSchedule,
  date: string,
  today: string
): string | null {
  const { first, last } = schedule.feedDates
  if (today < first || today > last) {
    return `Za danas nemamo ZET-ov raspored${today > last ? `. Zadnji je vrijedio do ${dayMonth(last)}` : ""}.`
  }
  if (!runs(tableRows(schedule, tableKeyOn(schedule, date)))) {
    return "Linija danas ne vozi."
  }
  if (!isSpecial(schedule, date)) {
    return oldTimetableNote(schedule, today)
  }
  const name = timetableName(schedule, date)
  if (date !== today) {
    return `Noćas još vozi po ${name} za ${WEEKDAY_ACC[weekdayOf(date)]} ${dayMonth(date)}.`
  }
  const until = lastDateLike(schedule, date)
  if (until === date) {
    return `Samo danas vozi po ${name}.`
  }
  // On a weekend "do nedjelje 3. siječnja" would read as every day until then.
  const weekend = { subota: "subotom", nedjelja: "nedjeljom", radniDan: null }[
    ordinaryKey(date)
  ]
  if (weekend) {
    const next =
      until === addDays(date, 7)
        ? `u ${WEEKDAY_ACC[weekdayOf(until)]} ${dayMonth(until)}`
        : `${weekend} do ${dayMonth(until)}`
    return `Danas i ${next} vozi po ${name}.`
  }
  return `Danas vozi po ${name}, do ${WEEKDAY_GEN[weekdayOf(until)]} ${dayMonth(until)}.`
}
