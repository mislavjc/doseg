/**
 * What ZET changes on its lines, as lib/suspensions.json lists it. This file
 * holds the shape of the list and what follows from it on a given day; the list
 * itself is exported by lib/suspensions.ts, so that a page can pass on the few
 * changes it needs without shipping all of them.
 *
 * How to add, end and check an entry: docs/changes-list.md.
 */
export interface ChangeList {
  /** When a person last compared the whole list with ZET's notices, in Zagreb:
   *  "2026-12-29T14:35". */
  checked: string
  /** In the order /promjene shows them. */
  changes: Array<Change>
}

export interface Change {
  id: string
  /** First and last day it applies. `last` is null when ZET gives no end; then
   *  `review` is the day to check again. */
  first: string
  last: string | null
  review?: string
  /** Applies in the nights that begin on these days. */
  night?: boolean
  /** Applies only on some days between `first` and `last`: weekdays with 0 for
   *  Sunday, and single dates. Needs a `last`. */
  on?: { weekdays: Array<number>; dates: Array<string> }
  /** ZET's page, and a second source where it says something else. */
  source: string
  also?: string
  /** The day ZET published it, and the day we compared this entry with it. */
  published: string
  checked: string
  /** The sentence in the list: bold, then plain. */
  title: string
  text?: string
  /** The same for one line, when the sentence speaks of several. */
  one?: { title: string; text?: string }
  /** On line pages after the title, instead of `text`. A line can have its own. */
  note?: string
  /** The opened item. */
  full?: { title: string; text: string }
  /** The end in words, when a date does not say it all. */
  until?: string
  /** Stops ZET closes, as shown to riders. What our times and directions skip
   *  is in `lines`. */
  closed?: Array<string>
  /** What kind of change, on line pages. */
  kind?: string
  /** Sentence about it under the page title while it applies. */
  lead?: string
  /** Name of its first day on the time track. */
  mark?: string
  /** What happens when it is over, listed as coming next. */
  returns?: { date: string; text: string; mark?: string }
  /** False keeps it off /promjene: a standing remark in a line's timetable. */
  listed?: boolean
  /** Changes every line. */
  all?: boolean
  lines: Array<ChangedLine>
}

/** A line, and what the change does to it that the GTFS feed does not say. With
 *  none of the three the feed's times are right and the line only gets the note. */
export interface ChangedLine extends Effect {
  broj: string
  note?: string
  /** The line does not run at all. */
  suspended?: boolean
  /** The line runs, or may run, another way than our times and stops say, and
   *  only the note tells: it stands above the departures. */
  detour?: boolean
}

export interface Effect {
  /** The line runs on part of its route or split in two. The feed's times
   *  describe the whole route, so the page shows ZET's own timetables instead,
   *  copied from its PDFs (pdftotext -layout). */
  partial?: {
    unserved: Array<UnservedStop>
    timetables: Array<ShortTimetable>
  }
  /** The line keeps its times but skips stops or has trips under another
   *  number: the page gives no times where it does not stop, and /karta
   *  directions do not use those stops. */
  notice?: {
    /** Line that runs the departures on days on which this one has none. */
    standIn?: string
    /** ZET gives only an interval, so the feed's times do not hold on these
     *  days. Shown instead of departures: "u novogodišnjoj noći svakih 20
     *  minuta". */
    interval?: string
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

/** The time track covers two weeks. */
export const WINDOW = 14
/** An open-ended change older than this is listed under "od ranije". */
const OLD_AFTER = 30
/** Without a check for this many days the page stops speaking of today. */
const STALE_AFTER = 2
/** A night belongs to the day before until the first trams of the morning. */
const NIGHT_ENDS = 5 * 60
const NEVER = "9999-12-31"
const DAY_MS = 86_400_000

/** Days since 1970, to subtract dates. */
export const dayNumber = (date: string) => Date.parse(date) / DAY_MS

export function plusDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Zagreb's date and minute of the day. */
export interface Moment {
  date: string
  minute: number
}

/** The day a change is judged by. */
export function dayFor(change: Pick<Change, "night">, now: Moment): string {
  return change.night && now.minute < NIGHT_ENDS
    ? plusDays(now.date, -1)
    : now.date
}

/** The part of a day in which the list stays as it is: "2026-12-30 night" until
 *  the first trams, then "2026-12-30 day". */
export const partOf = ({ date, minute }: Moment) =>
  `${date} ${minute < NIGHT_ENDS ? "night" : "day"}`

export const minutesLeft = ({ minute }: Moment) =>
  (minute < NIGHT_ENDS ? NIGHT_ENDS : 24 * 60) - minute

interface Spell {
  first: string
  last: string
}

/** The stretches of days on which a change applies, from `from` on. */
function spells(change: Change, from: string): Array<Spell> {
  const { first, last, on } = change
  if (last !== null && last < from) {
    return []
  }
  if (!on || last === null) {
    return [{ first, last: last ?? NEVER }]
  }
  const found: Array<Spell> = []
  for (let day = first; day <= last; day = plusDays(day, 1)) {
    const weekday = new Date(day).getUTCDay()
    if (!on.weekdays.includes(weekday) && !on.dates.includes(day)) {
      continue
    }
    const open = found.at(-1)
    if (open && plusDays(open.last, 1) === day) {
      open.last = day
    } else {
      found.push({ first: day, last: day })
    }
  }
  return found.filter((spell) => spell.last >= from)
}

/** Line numbers as ZET signs them, with those that exist only meanwhile (128A). */
export function numbersOf({ lines }: Change): Array<string> {
  return [
    ...new Set(
      lines.flatMap(({ broj, partial }) => [
        broj,
        ...(partial?.timetables.map((t) => t.broj) ?? []),
      ])
    ),
  ]
}

export interface Upcoming {
  key: string
  date: string
  change: Change
  /** What happens then, when it is not the change itself: it ends. */
  returns?: string
}

export interface Agenda {
  current: Array<Change>
  /** Open-ended changes that began long ago. */
  earlier: Array<Change>
  next: Array<Upcoming>
}

function upcoming(change: Change, now: Moment): Array<Upcoming> {
  const today = dayFor(change, now)
  const spell = spells(change, today).at(0)
  const { id, returns } = change
  return [
    ...(spell && spell.first > today
      ? [{ key: id, date: spell.first, change }]
      : []),
    ...(returns && returns.date > now.date
      ? [
          {
            key: `${id}-kraj`,
            date: returns.date,
            change,
            returns: returns.text,
          },
        ]
      : []),
  ]
}

/** What applies now and what comes next, for all lines or for one. */
export function agenda(
  changes: Array<Change>,
  now: Moment,
  broj?: string
): Agenda {
  const listed = changes.filter(
    (c) =>
      c.listed !== false &&
      (broj === undefined || c.all === true || numbersOf(c).includes(broj))
  )
  const inForce = listed.filter((c) => {
    const today = dayFor(c, now)
    const [spell] = spells(c, today)
    return spell !== undefined && spell.first <= today
  })
  const old = (c: Change) =>
    c.last === null && c.first < plusDays(now.date, -OLD_AFTER)
  return {
    current: inForce.filter((c) => !old(c)),
    earlier: inForce.filter((c) => old(c)),
    next: listed
      .flatMap((c) => upcoming(c, now))
      .toSorted((a, b) => a.date.localeCompare(b.date)),
  }
}

/** The last day on which the list still speaks for the day itself. */
export function freshUntil(checked: string): string {
  return plusDays(checked.slice(0, 10), STALE_AFTER)
}

/** One line's view of a change and the days on which to show it. Line pages are
 *  built once, so they hold every view and hide those whose day it is not. */
export interface LineView {
  key: string
  from: string
  until: string
  change: Change
  /** The day it begins, for a view shown before that. */
  date?: string
}

export function lineViews(change: Change, from: string): Array<LineView> {
  let free = from
  return spells(change, from).flatMap(({ first, last }) => {
    const window = plusDays(first, -WINDOW)
    const before = {
      key: `${change.id}-${first}-prije`,
      from: window > free ? window : free,
      until: plusDays(first, -1),
      change,
      date: first,
    }
    const during = {
      key: `${change.id}-${first}`,
      from: first,
      until: last,
      change,
    }
    free = last === NEVER ? NEVER : plusDays(last, 1)
    return before.from <= before.until ? [before, during] : [during]
  })
}

/** Whether what a change does to the line belongs above its departures: the
 *  line does not run, runs otherwise, or skips stops. */
export function isMajor({
  suspended,
  detour,
  partial,
  notice,
}: ChangedLine): boolean {
  return (
    suspended === true ||
    detour === true ||
    partial !== undefined ||
    (notice !== undefined &&
      (notice.unserved.length > 0 || notice.standIn !== undefined))
  )
}
