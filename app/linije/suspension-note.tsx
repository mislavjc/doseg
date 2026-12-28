import type { Suspension } from "@/lib/suspensions"

import { dayMonth, WEEKDAY_GEN, weekdayOf } from "./service-day"

/** For a row in a list of lines: "ne vozi do 5. siječnja". `stop` is the stop
 *  whose lines are listed. */
export function suspendedLabel(
  { last, partial }: Suspension,
  date: string,
  stop?: string
): string {
  if (partial) {
    if (stop === undefined || !partial.unserved.includes(stop)) {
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

function sentence({ last }: Suspension, date: string): string {
  const until =
    last === null
      ? "privremeno ne vozi"
      : date === last
        ? "danas ne vozi"
        : `ne vozi do ${WEEKDAY_GEN[weekdayOf(last)]} ${dayMonth(last).replace(" ", "\u00A0")}`
  return `Prema objavi ZET-a linija ${until}.`
}

const LINK =
  "text-zg-blue underline underline-offset-2 transition-colors hover:text-navy"

/** Says that ZET, not the timetable, stopped or shortened the line, and where
 *  that is written. No hooks: see NextDepartures. */
export function SuspensionNote({
  suspension,
  date,
}: {
  suspension: Suspension
  date: string
}) {
  const { source, partial } = suspension
  return (
    <p className="font-heros text-body text-ink-2">
      {`${partial?.note ?? sentence(suspension, date)} `}
      {partial?.timetables.map(({ broj, url }, i) => (
        <span key={broj}>
          <a href={url} className={LINK}>
            {broj}
          </a>
          {i === partial.timetables.length - 1 ? ". " : ", "}
        </span>
      ))}
      {"Izvor: "}
      <a href={source} className={LINK}>
        {new URL(source).hostname.replace("www.", "")}
      </a>
    </p>
  )
}
