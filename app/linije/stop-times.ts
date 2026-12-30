import type { FeedDates } from "@/lib/generated/FeedDates"
import type { ServiceDates } from "@/lib/generated/ServiceDates"
import type { StopTimes } from "@/lib/generated/StopTimes"
import type { MissedStop } from "@/lib/missed-stop"
import { passesBy } from "@/lib/suspension-rules"
import type { ShortTimetable } from "@/lib/suspensions"
import type { Suspension } from "@/lib/suspension-rules"

import { addDays, ordinaryKey, tableKeyOn, tableRows } from "./service-day"
import type { LineSchedule, OrdinaryKey, TimetableRow } from "./service-day"

/** What the page knows about the line around its packed stop times. */
export interface LineCalls {
  stopTimes: StopTimes
  /** Headsign and last stop of each direction. */
  directions: Array<{ headsign: string; end: string }>
  feedDates: FeedDates
  serviceDates: ServiceDates
  published?: string
  suspensions?: Array<Suspension>
  missed?: MissedStop
}

/** What to know before waiting for the line at `stop` towards `end`. */
export function missedNote(
  { missed }: Pick<LineCalls, "missed">,
  stop: string,
  end: string
): string | undefined {
  return missed?.stop === stop && missed.toward === end
    ? missed.note
    : undefined
}

/** One way to board at a stop. `next` tells apart the calls of a line that
 *  passes the same stop twice in one direction. */
export interface Boarding {
  dir: number
  next?: string
}

export interface StopBoard {
  stop: string
  boardings: Array<Boarding>
  /** Whether each direction ends here, leaves from here or passes elsewhere. */
  service: Array<"boards" | "ends" | "skips">
  /** Departures from this stop, one "direction" per boarding. */
  schedule: LineSchedule
}

interface Call {
  boarding: number
  /** Minutes from the trip's first stop. */
  offset: number
  end?: string
}

const DAY_MS = 24 * 60 * 60 * 1000

function numbers(packed: string): Array<number> {
  return packed === "" ? [] : packed.split(" ").map(Number)
}

function keyed(packed: string): [number, Array<number>] {
  const [key, values] = packed.split(":")
  return [Number(key), numbers(values)]
}

/** Positions at which a trip with these calls can be boarded at `stop`. Two
 *  platforms of one stop in a row are one call, and arriving at the last stop
 *  is none. */
function boardable(calls: Array<number>, stop: number): Array<number> {
  return calls.flatMap((call, i) =>
    call === stop &&
    calls[i - 1] !== stop &&
    calls.slice(i).some((later) => later !== stop)
      ? [i]
      : []
  )
}

function nextStop(calls: Array<number>, position: number): number {
  return calls.slice(position).find((call) => call !== calls[position]) ?? -1
}

function boardingsAt(
  patterns: Array<[number, Array<number>]>,
  stop: number,
  names: Array<string>
) {
  const twice = new Set(
    patterns.flatMap(([dir, calls]) =>
      boardable(calls, stop).length > 1 ? [dir] : []
    )
  )
  const boardings: Array<Boarding> = []
  const find = (dir: number, calls: Array<number>, position: number) => {
    const next = twice.has(dir) ? names[nextStop(calls, position)] : undefined
    const known = boardings.findIndex((b) => b.dir === dir && b.next === next)
    return known === -1
      ? boardings.push({ dir, ...(next && { next }) }) - 1
      : known
  }
  // Patterns come sorted by direction, longest first.
  const byPattern = patterns.map(([dir, calls]) =>
    boardable(calls, stop).map((position) => ({
      position,
      boarding: find(dir, calls, position),
    }))
  )
  return { boardings, byPattern }
}

/** Hour rows of one boarding from [minute, end] departures. */
function hourRows(
  departures: Array<[number, string | undefined]>
): Array<TimetableRow> {
  const rows = new Map<number, TimetableRow>()
  for (const [t] of departures.toSorted((a, b) => a[0] - b[0])) {
    const hour = Math.floor(t / 60)
    const row = rows.get(hour) ?? { hour, minutes: [] }
    row.minutes.push(t % 60)
    rows.set(hour, row)
  }
  const through = new Set(departures.flatMap(([t, end]) => (end ? [] : [t])))
  for (const [t, end] of departures) {
    const row = rows.get(Math.floor(t / 60))
    if (row && end && !through.has(t)) {
      row.ends = { ...row.ends, [t % 60]: end }
    }
  }
  return [...rows.values()]
}

/** Departures of one packed table, per boarding. */
function tableOf(
  packed: string,
  callsOfRun: Array<Array<Call>>,
  boardings: number
): Array<Array<TimetableRow>> {
  const departures = Array.from(
    { length: boardings },
    (): Array<[number, string | undefined]> => []
  )
  for (const entry of packed === "" ? [] : packed.split(";")) {
    const [run, gaps] = keyed(entry)
    let start = 0
    for (const gap of gaps) {
      start += gap
      for (const { boarding, offset, end } of callsOfRun[run]) {
        departures[boarding].push([start + offset, end])
      }
    }
  }
  return departures.map((d) => hourRows(d))
}

/** Sort the feed's days into the ordinary tables and the dates that differ. */
function scheduleOf(
  tables: Array<Array<Array<TimetableRow>>>,
  { stopTimes, feedDates, serviceDates, published, suspensions }: LineCalls
): LineSchedule {
  const tableOn = (date: string) =>
    Number.parseInt(
      stopTimes.days.charAt(
        (Date.parse(date) - Date.parse(feedDates.first)) / DAY_MS
      ),
      36
    )
  const ordinary: Record<OrdinaryKey, number> = {
    radniDan: tableOn(serviceDates.radniDan),
    subota: tableOn(serviceDates.subota),
    nedjelja: tableOn(serviceDates.nedjelja),
  }
  // Lines differ by day in trips that never reach this stop: compare departures.
  const text = tables.map((table) => JSON.stringify(table))
  const same = (a: number, b: number) => text[a] === text[b]
  const variants: Array<number> = []
  const dates: Record<string, string> = {}
  for (
    let date = feedDates.first;
    date <= feedDates.last;
    date = addDays(date, 1)
  ) {
    const table = tableOn(date)
    const usual = ordinaryKey(date)
    if (same(table, ordinary[usual])) {
      continue
    }
    const other = (["radniDan", "subota", "nedjelja"] as const).find((key) =>
      same(table, ordinary[key])
    )
    if (other) {
      dates[date] = other
      continue
    }
    const seen = variants.findIndex((v) => same(v, table))
    dates[date] = String(seen === -1 ? variants.push(table) - 1 : seen)
  }
  return {
    timetable: {
      radniDan: tables[ordinary.radniDan] ?? [],
      subota: tables[ordinary.subota] ?? [],
      nedjelja: tables[ordinary.nedjelja] ?? [],
    },
    specialDays: { dates, variants: variants.map((v) => tables[v]) },
    feedDates,
    ...(published && { published }),
    ...(suspensions && { suspensions }),
  }
}

/** Departures from one stop: per table of the line, then per boarding. */
function departuresFrom({ stopTimes, directions }: LineCalls, stop: number) {
  const patterns = stopTimes.patterns.map((packed) => keyed(packed))
  const { boardings, byPattern } = boardingsAt(patterns, stop, stopTimes.stops)
  const callsOfRun = stopTimes.runs.map((packed): Array<Call> => {
    const [pattern, gaps] = keyed(packed)
    const [dir, calls] = patterns[pattern]
    const last = stopTimes.stops[calls[calls.length - 1]]
    const end = last === directions[dir].end ? undefined : last
    return byPattern[pattern].map(({ position, boarding }) => ({
      boarding,
      offset: gaps.slice(0, position).reduce((sum, gap) => sum + gap, 0),
      end,
    }))
  })
  return {
    patterns,
    boardings,
    tables: stopTimes.tables.map((packed) =>
      tableOf(packed, callsOfRun, boardings.length)
    ),
  }
}

/** Every departure of the line from one stop, or null for an unknown stop. */
export function stopBoard(line: LineCalls, name: string): StopBoard | null {
  const stop = line.stopTimes.stops.indexOf(name)
  if (stop === -1) {
    return null
  }
  const { patterns, boardings, tables } = departuresFrom(line, stop)
  return {
    stop: name,
    boardings,
    service: line.directions.map((_, dir) =>
      boardings.some((b) => b.dir === dir)
        ? "boards"
        : patterns.some(([d, calls]) => d === dir && calls.includes(stop))
          ? "ends"
          : "skips"
    ),
    schedule: scheduleOf(tables, line),
  }
}

/** Every departure in each direction from its first stop, those of trips that
 *  start further back included. `starting` holds only trips that start there;
 *  its depot marks are kept. */
export function terminalSchedule(
  line: LineCalls,
  firstStops: Array<string>,
  starting: LineSchedule
): LineSchedule {
  const { stopTimes, feedDates } = line
  const terminals = firstStops.map((name, dir) => {
    const { boardings, tables } = departuresFrom(
      line,
      stopTimes.stops.indexOf(name)
    )
    return { at: boardings.findIndex((b) => b.dir === dir), tables }
  })
  const tables = stopTimes.tables.map((_, table) => {
    const day = stopTimes.days.indexOf(table.toString(36))
    const marked = tableRows(
      starting,
      tableKeyOn(starting, addDays(feedDates.first, day))
    )
    return terminals.map(({ at, tables: departures }, dir) =>
      (departures[table][at] ?? []).map(({ hour, minutes }) => {
        const depot = marked[dir]?.find((r) => r.hour === hour)?.dubravaDepot
        return depot
          ? { hour, minutes, dubravaDepot: depot }
          : { hour, minutes }
      })
    )
  })
  return scheduleOf(tables, line)
}

/** What a rider finds at a stop of a shortened line: the ZET timetable and the
 *  end of it that leaves from here, or a sentence in place of times. */
export function shortenedAt(
  { stopTimes: { stops, patterns }, directions }: LineCalls,
  suspension: Suspension & Required<Pick<Suspension, "partial">>,
  dir: number,
  stop: string
): { timetable: ShortTimetable; end: number } | string {
  const { timetables } = suspension.partial
  const skips = (name: string) =>
    passesBy(suspension, name, directions[dir].end)
  const reached = !skips(stop)
  const goesOn = patterns.some((packed) => {
    const [d, calls] = keyed(packed)
    const names = calls.map((call) => stops[call])
    return (
      d === dir &&
      names
        .slice(names.indexOf(stop) + 1)
        .some((name) => name !== stop && !skips(name))
    )
  })
  if (reached && !goesOn) {
    return "ovdje je zadnja stanica"
  }
  for (const timetable of timetables) {
    const end = timetable.ends.findIndex((e) => (e.stop ?? e.name) === stop)
    if (end !== -1) {
      return { timetable, end }
    }
  }
  if (reached) {
    return "staje ovdje, vremena samo s terminala"
  }
  const other = timetables.find((t) => t.stops?.includes(stop))
  return other
    ? `ovdje vozi ${other.broj}, vremena samo s terminala`
    : "privremeno ne staje ovdje"
}

/** "128A · smjer Prevoj" */
export function shortLabel({ broj, ends }: ShortTimetable, end: number) {
  return `${broj} · ${ends.length === 1 ? "kružno" : `smjer ${ends[1 - end].name}`}`
}

/** The boarding a rider gets at position `i` of a direction's stop list. */
export function boardingAt(
  board: StopBoard,
  dir: number,
  stops: Array<{ name: string }>,
  i: number
): number {
  const next = stops.slice(i).find((s) => s.name !== stops[i].name)?.name
  return next === undefined
    ? -1
    : board.boardings.findIndex(
        (b) => b.dir === dir && (b.next === undefined || b.next === next)
      )
}

/** "smjer Dugave", or with the next stop where the line passes here twice. */
export function boardingLabel(
  line: LineCalls,
  { dir, next }: Boarding
): string {
  const direction = `smjer ${line.directions[dir].headsign}`
  return next ? `${direction}, sljedeća ${next}` : direction
}
