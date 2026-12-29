import type { Change, ChangeList } from "./changes"
import type { Suspension } from "./suspension-rules"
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

/** For lists drawn in the browser, which cannot read this file without taking
 *  the whole list along: when the line does not run, or not all of it. Nothing
 *  for most lines. */
export function listedSuspensions(broj: string): Array<Suspension> | undefined {
  const suspensions = suspensionsOf(broj).filter((s) => !s.notice)
  return suspensions.length > 0 ? suspensions : undefined
}
