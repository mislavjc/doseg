import { cap, plural } from "@/app/linije/copy"
import { dayMonth, WEEKDAY_GEN, weekdayOf } from "@/app/linije/service-day"
import { freshUntil, plusDays } from "@/lib/changes"
import type { Agenda, Change, Moment } from "@/lib/changes"

import { hrWord } from "./lib"

/** Croatian around the list of changes: days, counts and what we checked. */

const WEEKDAY_SHORT = ["ned", "pon", "uto", "sri", "čet", "pet", "sub"]
const WEEKDAY = [
  "nedjelja",
  "ponedjeljak",
  "utorak",
  "srijeda",
  "četvrtak",
  "petak",
  "subota",
]
const glue = (text: string) => text.replaceAll(" ", "\u00A0")

/** "5. 1." */
export function dayNumeric(date: string): string {
  return glue(`${Number(date.slice(8))}. ${Number(date.slice(5, 7))}.`)
}

/** "uto 5. 1." */
export const shortDay = (date: string) =>
  glue(`${WEEKDAY_SHORT[weekdayOf(date)]} ${dayNumeric(date)}`)

/** "utorak", or "noć" for a change that applies at night. */
export const startName = (change: Change, date: string) =>
  change.night ? "noć" : WEEKDAY[weekdayOf(date)]

/** "5. siječnja", with the year when it is not `today`'s. */
export function fullDate(date: string, today: string): string {
  const year = date.slice(0, 4)
  return glue(
    `${dayMonth(date)}${Math.abs(Date.parse(date) - Date.parse(today)) > 300 * 86_400_000 ? ` ${year}.` : ""}`
  )
}

/** "utorka 5. siječnja" */
export const longDayGen = (date: string, today: string) =>
  `${WEEKDAY_GEN[weekdayOf(date)]} ${fullDate(date, today)}`

export function untilLabel(change: Change, length: "short" | "long"): string {
  const { last, night } = change
  if (last === null) {
    return "kraj nije objavljen"
  }
  const end = night ? plusDays(last, 1) : last
  const day = length === "short" ? shortDay(end) : longDayGen(end, last)
  return `do ${day}${night ? " ujutro" : ""}`
}

const izmjena = (n: number) => plural(n, "izmjena", "izmjene", "izmjena")

export function heading(checked: string, today: string): string {
  return freshUntil(checked) < today
    ? "ZET izmjene u prometu."
    : `ZET izmjene u prometu, ${dayMonth(today)}.`
}

/** The sentence under the title: how much changes today, or since when nobody
 *  has checked. */
export function lead(
  { current, earlier }: Agenda,
  checked: string,
  today: string
): string {
  if (freshUntil(checked) < today) {
    return `ZET-ove obavijesti zadnji smo put provjerili ${dayMonth(checked.slice(0, 10))}. Ovo je popis od tada, a novije izmjene možda nedostaju.`
  }
  const all = current.length + earlier.length
  const lasting = plural(earlier.length, "još traje", "još traju", "još traje")
  const count =
    all === 0
      ? "Danas nema izmjena na našem popisu."
      : current.length === 0
        ? `Danas nema novih izmjena. ${cap(hrWord(all))} od ranije ${lasting}.`
        : `Danas ${plural(all, "vrijedi", "vrijede", "vrijedi")} ${hrWord(all)} ${izmjena(all)}.`
  return [count, ...current.flatMap((c) => c.lead ?? [])].join(" ")
}

/** What the list holds for one line: the part before the count, the count in
 *  bold, and the rest. */
export function forLine(
  broj: string,
  { current, earlier, next }: Agenda,
  checked: string,
  today: string
): [string, string, string] {
  const now = current.length + earlier.length
  const later = next.length
  const since =
    freshUntil(checked) < today
      ? `Prema popisu od ${dayMonth(checked.slice(0, 10))} liniju`
      : "Liniju"
  const more =
    later === 0
      ? "."
      : `, a ${plural(later, "slijedi", "slijede", "slijedi")} ${now > 0 ? "još " : ""}${hrWord(later)}.`
  return now === 0
    ? [`${since} ${broj} danas ne mijenja `, "nijedna izmjena", more]
    : [
        `${since} ${broj} danas ${plural(now, "mijenja", "mijenjaju", "mijenja")} `,
        `${hrWord(now)} ${izmjena(now)}`,
        more,
      ]
}

export function checkedLabel(checked: string, { date }: Moment): string {
  const [day, time] = checked.split("T")
  const when =
    day === date ? "danas" : plusDays(day, 1) === date ? "jučer" : dayMonth(day)
  return `ZET-ove obavijesti provjerene ${when} u ${time}`
}
