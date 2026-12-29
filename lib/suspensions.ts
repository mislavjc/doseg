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
 * `notice` is for a line that keeps its times but goes another way, skips
 * stops, or has trips under another number: the page keeps the feed's times,
 * says what ZET says, and gives no times where the bus does not stop. /karta
 * directions do not use those stops.
 *
 * The /karta reach area leaves out suspended lines and the stops in `unserved`:
 * transit/src/otp.rs reads this list when the service starts.
 *
 * scripts/compare-zet-timetables.ts finds lines whose times differ from ZET's.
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
    unserved: Array<UnservedStop>
    timetables: Array<ShortTimetable>
  }
  notice?: {
    note: string
    /** Line that runs the departures on days on which this one has none. */
    standIn?: string
    unserved: Array<UnservedStop>
  }
}

/** A stop the line does not call at. `toward` is the last stop of the
 *  direction, for one that is closed one way only. As the feed names them. */
interface UnservedStop {
  stop: string
  toward?: string
}

/** One ZET timetable of what runs instead: departures from both ends, which
 *  are the only stops ZET gives times for. */
export interface ShortTimetable {
  broj: string
  url: string
  /** As ZET names them; `stop` where the feed's name differs. One end when
   *  the bus runs in a circle. */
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
