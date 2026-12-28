/**
 * Lines ZET says will not run on dates its GTFS feed still schedules them.
 *
 * To add one, append an entry: `first` and `last` are the first and last day
 * without service, `source` is a page quoting ZET's announcement. Line pages,
 * line lists and /karta directions follow it from `first` and go back to the
 * feed's timetable by themselves the day after `last`. Nothing here is
 * generated, so timetable refreshes neither read nor rewrite it. Entries in the
 * past have no effect and can go.
 */
export interface Suspension {
  broj: string
  /** "2026-12-24" */
  first: string
  last: string
  source: string
}

export const SUSPENSIONS: ReadonlyArray<Suspension> = [
  {
    broj: "236",
    first: "2026-12-24",
    last: "2027-01-05",
    source:
      "https://www.tportal.hr/vijesti/clanak/zet-otkrio-raspored-tramvaja-tijekom-bozica-20261223",
  },
]

export function suspensionsOf(broj: string): Array<Suspension> {
  return SUSPENSIONS.filter((s) => s.broj === broj)
}

/** The suspension in force on a service date, if any and if the date is known. */
export function suspensionOn(
  suspensions: ReadonlyArray<Suspension>,
  date: string | null
): Suspension | undefined {
  return date === null
    ? undefined
    : suspensions.find((s) => s.first <= date && date <= s.last)
}
