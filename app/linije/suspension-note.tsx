import type { Suspension } from "@/lib/suspensions"

import { dayMonth, WEEKDAY_GEN, weekdayOf } from "./service-day"

/** "ne vozi do 5. siječnja", for a row in a list of lines. */
export function suspendedLabel({ last }: Suspension, date: string): string {
  return date === last ? "danas ne vozi" : `ne vozi do ${dayMonth(last)}`
}

/** Says that ZET, not the timetable, stopped the line, and where that is
 *  written. No hooks: see NextDepartures. */
export function SuspensionNote({
  suspension: { last, source },
  date,
}: {
  suspension: Suspension
  date: string
}) {
  const until =
    date === last
      ? "danas ne vozi"
      : `ne vozi do ${WEEKDAY_GEN[weekdayOf(last)]} ${dayMonth(last).replace(" ", "\u00A0")}`
  return (
    <p className="font-heros text-body text-ink-2">
      {`Prema objavi ZET-a linija ${until}. Izvor: `}
      <a
        href={source}
        className="text-zg-blue underline underline-offset-2 transition-colors hover:text-navy"
      >
        {new URL(source).hostname.replace("www.", "")}
      </a>
    </p>
  )
}
