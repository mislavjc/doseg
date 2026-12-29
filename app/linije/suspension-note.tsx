import { passesBy } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"

import { dayMonth, WEEKDAY_GEN, weekdayOf } from "./service-day"

/** For a row in a list of lines: "ne vozi do 5. siječnja". `stop` is the stop
 *  whose lines are listed, `end` the last stop of the direction. */
export function suspendedLabel(
  suspension: Suspension,
  date: string,
  stop?: string,
  end?: string
): string {
  const { last, partial, notice } = suspension
  if (notice) {
    return "privremeno ne staje"
  }
  if (partial) {
    if (stop === undefined || !passesBy(suspension, stop, end)) {
      return "skraćena trasa"
    }
    const other = partial.timetables.find((t) => t.stops?.includes(stop))
    return other ? `vozi ${other.broj}` : "privremeno ne staje"
  }
  if (last === null) {
    return "privremeno ne vozi"
  }
  return date === last ? "danas ne vozi" : `ne vozi do ${dayMonth(last)}`
}

const LINK =
  "text-zg-blue underline underline-offset-2 transition-colors hover:text-navy"

/** In the timetable, instead of the tables that do not hold: that the line does
 *  not run, or ZET's sheets of what runs instead. */
export function SuspensionNote({
  suspension: { last, partial },
  date,
}: {
  suspension: Suspension
  date: string
}) {
  const sheets = [...new Map(partial?.timetables.map((t) => [t.url, t.broj]))]
  return (
    <p className="font-heros text-body text-ink-2">
      {partial
        ? "Polasci su iz ZET-ovih voznih redova: "
        : last === null
          ? "Linija privremeno ne vozi."
          : date === last
            ? "Linija danas ne vozi."
            : `Linija ne vozi do ${WEEKDAY_GEN[weekdayOf(last)]} ${dayMonth(last).replace(" ", "\u00A0")}.`}
      {sheets.map(([url, broj], i) => (
        <span key={url}>
          <a href={url} className={LINK}>
            {broj}
          </a>
          {i === sheets.length - 1 ? "." : ", "}
        </span>
      ))}
    </p>
  )
}
