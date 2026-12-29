import type { Change, ChangeList, Effect } from "./changes"
import list from "./suspensions.json"

export type { ShortTimetable } from "./changes"

/**
 * The one list of what ZET changes on its lines: /promjene, line pages, line
 * lists and /karta directions all read it, and so does the /karta reach area
 * (transit/src/otp.rs, when the service starts). lib/changes.ts has its fields,
 * docs/changes-list.md how to add and end an entry.
 *
 * This file answers what the GTFS feed leaves out: a line that does not run, runs
 * on part of its route, or skips stops, from the first day to the last. After
 * that the feed's timetable is back by itself. Without an end, the health
 * watchdog raises an alert from the `review` date until the entry goes or the
 * date moves.
 *
 * scripts/compare-zet-timetables.ts finds lines whose times differ from ZET's.
 *
 * Nothing here is generated, so timetable refreshes neither read nor rewrite it.
 */
export const { checked: CHECKED, changes: CHANGES }: ChangeList = list

/** What a change does to one line that the feed does not say. With neither
 *  `partial` nor `notice` the line does not run. */
export interface Suspension extends Effect {
  broj: string
  first: string
  last: string | null
}

function suspensionsIn(changes: Array<Change>): Array<Suspension> {
  return changes.flatMap(({ first, last, lines }) =>
    lines.flatMap(({ broj, suspended, partial, notice }) =>
      suspended === true || partial !== undefined || notice !== undefined
        ? [
            {
              broj,
              first,
              last,
              ...(partial && { partial }),
              ...(notice && { notice }),
            },
          ]
        : []
    )
  )
}

export const SUSPENSIONS: ReadonlyArray<Suspension> = suspensionsIn(CHANGES)

export function suspensionsOf(broj: string): Array<Suspension> {
  return SUSPENSIONS.filter((s) => s.broj === broj)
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
