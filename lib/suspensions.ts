import list from "./suspensions.json"

/**
 * What ZET says about its lines that its GTFS feed leaves out.
 *
 * To add a line, append an entry to suspensions.json: `first` and `last` are
 * the first and last day it applies, `source` is a page quoting ZET. Line
 * pages, line lists and /karta directions follow it from `first` and go back
 * to the feed's timetable by themselves the day after `last`. When ZET gives no
 * end, `last` is null and `review` is the day to check again: the health
 * watchdog raises an alert from then on, until the entry goes or `review` moves.
 *
 * `partial` is for a line that still runs, on part of its route or split in
 * two. The feed's times describe the whole route, so the page shows ZET's own
 * timetables instead, copied from its PDFs (pdftotext -layout).
 *
 * Nothing here is generated, so timetable refreshes neither read nor rewrite
 * it. Entries in the past have no effect and can go.
 */
export interface Suspension {
  broj: string
  /** "2026-12-24" */
  first: string
  last: string | null
  review?: string
  source: string
  partial?: {
    /** What runs instead. Links to `timetables` follow it. */
    note: string
    /** Stops of the line, as the feed names them, that it does not reach. */
    unserved: Array<string>
    timetables: Array<ShortTimetable>
  }
}

/** One ZET timetable of what runs instead: departures from both ends, which
 *  are the only stops ZET gives times for. */
export interface ShortTimetable {
  broj: string
  url: string
  /** As ZET names them; `stop` where the feed's name differs. */
  ends: Array<{ name: string; stop?: string }>
  /** Stops of the line that this bus reaches and the line itself does not. */
  stops?: Array<string>
  /** Per end, "hour: minutes" as printed. Holidays run the Sunday table. */
  tables: Record<"radniDan" | "subota" | "nedjelja", Array<string>>
}

export const SUSPENSIONS: ReadonlyArray<Suspension> = list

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
    : suspensions.find(
        (s) => s.first <= date && (s.last === null || date <= s.last)
      )
}
