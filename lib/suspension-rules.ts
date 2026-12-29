import type { Effect } from "./changes"

/** What a change does to one line that the feed does not say. With neither
 *  `partial` nor `notice` the line does not run. */
export interface Suspension extends Effect {
  broj: string
  first: string
  last: string | null
}

/** How a line runs on a date, as the data-service attribute that hides the
 *  ordinary copy: see app/linije/ordinary-copy.tsx. */
export function serviceOn(
  suspensions: ReadonlyArray<Suspension>,
  date: string
): "ordinary" | "suspended" | "shortened" {
  const suspension = suspensionOn(suspensions, date)
  return suspension
    ? suspension.partial
      ? "shortened"
      : "suspended"
    : "ordinary"
}

/** The suspension in force on a service date, if any and if the date is known. */
export function suspensionOn(
  suspensions: ReadonlyArray<Suspension>,
  date: string | null
): Suspension | undefined {
  return date === null
    ? undefined
    : suspensions.find((s) => !s.notice && inForce(s, date))
}

const inForce = ({ first, last }: Suspension, date: string) =>
  first <= date && (last === null || date <= last)

/** What ZET says about a line that still runs its timetable on a date. */
export function noticeOn(
  suspensions: ReadonlyArray<Suspension>,
  date: string | null
): Suspension | undefined {
  return date === null
    ? undefined
    : suspensions.find((s) => s.notice && inForce(s, date))
}

/** The interval ZET gives for a date instead of times, if it does. */
export function intervalOn(
  suspensions: ReadonlyArray<Suspension> | undefined,
  date: string | null
): string | undefined {
  return noticeOn(suspensions ?? [], date)?.notice?.interval
}

/** Whether the line skips `stop` in the direction whose last stop is `end`;
 *  without `end`, whether it skips it both ways. */
export function passesBy(
  { partial, notice }: Suspension,
  stop: string,
  end?: string
): boolean {
  return (
    (partial ?? notice)?.unserved.some(
      (u) => u.stop === stop && (u.toward === undefined || u.toward === end)
    ) === true
  )
}
