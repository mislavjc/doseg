/**
 * Compares the departures our line pages show with ZET's own printed timetables.
 *
 *   bun scripts/compare-zet-timetables.ts [--from 2026-12-29] [--days 14]
 *     [--lines 6,109] [--cache .cache/zet-timetables] [--site https://doseg.hr]
 *     [--data] [--json out.json]
 *
 * Follows only the sheets ZET's own index pages link to now: ZET leaves old
 * sheets up under other names. Files already in the cache are reused, so delete
 * the folder for a fresh check. ZET answers only from Croatia and through
 * Cloudflare, and refuses quick requests; ZET_VIA can name a Worker that takes
 * ?p=<path on www.zet.hr>, with ZET_VIA_KEY sent as x-key. `--data` reads
 * data/linije instead of the live pages.
 *
 * A sheet also prints trips that start partway or run under another number. When
 * the feed holds such a trip at that minute the result says which, as
 * "objašnjeno". Needs pdftotext (poppler-utils). Exits 1 when a line differs
 * without such a reason, 2 when a line could not be checked.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"

import {
  addDays,
  ordinaryKey,
  shortSchedule,
  tableKeyOn,
  tableRows,
} from "@/app/linije/service-day"
import type { LineSchedule, TimetableRow } from "@/app/linije/service-day"
import { terminalSchedule } from "@/app/linije/stop-times"
import type { LineCalls } from "@/app/linije/stop-times"
import { parseJson } from "@/lib/json"
import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { suspensionOn } from "@/lib/suspension-rules"
import { suspensionsOf } from "@/lib/suspensions"

import { readTimetables } from "./lib/zet-pdf"
import type { DayType, PrintedTable, PrintedTimetable } from "./lib/zet-pdf"

const ZET = "https://www.zet.hr"
const INDEX_PAGES = [
  "/tramvajski-prijevoz/dnevne-linije/249",
  "/tramvajski-prijevoz/nocne-linije/250",
  "/autobusni-prijevoz/dnevne-linije-8155/8155",
  "/autobusni-prijevoz/nocne-linije-252/252",
]
/** School-holiday sheets replace the ordinary ones on ZET's site, so they say
 *  nothing about the days after. ZET's notice 633, Dec 23. */
const SCHOOL_HOLIDAY = {
  first: "2026-12-28",
  last: "2027-01-06",
  lines: new Set(
    "2 3 6 7 11 12 17 110 112 115 117 118 119 120 127 128 128A 133 161 172 208 209 215 216 227 230 269 276".split(
      " "
    )
  ),
}
/** ZET runs the Sunday table on these weekdays, and the Saturday table on night
 *  trams in the night before them. */
const HOLIDAYS = new Set([
  "2026-12-25",
  "2026-12-26",
  "2027-01-01",
  "2027-01-06",
])
const NIGHT_TRAMS = new Set(["31", "32", "33", "34", "35"])
const SPACING_MS = 5000
const RETRIES = 3

const { values: args } = parseArgs({
  options: {
    from: { type: "string", default: new Date().toISOString().slice(0, 10) },
    days: { type: "string", default: "14" },
    lines: { type: "string" },
    cache: { type: "string", default: ".cache/zet-timetables" },
    site: { type: "string", default: "https://doseg.hr" },
    data: { type: "boolean", default: false },
    json: { type: "string" },
  },
})

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** A file of ZET's site, from the cache or asked for slowly. */
async function zetFile(path: string, name: string): Promise<string> {
  const file = join(args.cache, name)
  if (existsSync(file)) {
    return file
  }
  const via = process.env.ZET_VIA
  const url = via ? `${via}?p=${encodeURIComponent(path)}` : `${ZET}${path}`
  const headers = { "x-key": process.env.ZET_VIA_KEY ?? "" }
  for (let attempt = 1; ; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one request at a time
    await sleep(SPACING_MS * attempt)
    // oxlint-disable-next-line no-await-in-loop -- one request at a time
    const answer = await fetch(url, {
      ...(via && { headers }),
      signal: AbortSignal.timeout(20_000),
    }).catch(String)
    if (typeof answer !== "string" && answer.status === 200) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const body = Buffer.from(await answer.arrayBuffer())
      if (!name.endsWith(".pdf") || body.subarray(0, 4).toString() === "%PDF") {
        writeFileSync(file, body)
        return file
      }
    }
    if (attempt === RETRIES) {
      throw new Error(
        `${path}: ${typeof answer === "string" ? answer : answer.status}`
      )
    }
  }
}

/** Sheets ZET's index pages link to now, by line. */
async function sheetsOnZet(): Promise<Map<string, Set<string>>> {
  const sheets = new Map<string, Set<string>>()
  for (const [i, page] of INDEX_PAGES.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one request at a time
    const html = readFileSync(await zetFile(page, `index-${i}.html`), "utf8")
    const links = html
      .replaceAll(/<!--.*?-->/gsu, "")
      .matchAll(/href="([^"]+\.pdf[^"]*)"/gu)
    for (const [, href] of links) {
      const path = decodeURI(href.replaceAll("&amp;", "&")).replace(ZET, "")
      const line =
        /\/(?:Autobusne linije - rasporedi|Tramvajske linije - vozni red)\/(\d+A?)[^/]*$/u.exec(
          path
        )?.[1]
      if (line) {
        sheets.set(line, (sheets.get(line) ?? new Set()).add(path))
      }
    }
  }
  if (sheets.size < 100) {
    throw new Error(`ZET's index pages name only ${sheets.size} lines`)
  }
  return sheets
}

type Json =
  | string
  | number
  | boolean
  | null
  | Array<Json>
  | { [key: string]: Json }

/** Replaces "$3d:props:line", which points at a value the page already shipped
 *  elsewhere, with that value. */
function resolved(value: Json, flight: string): Json {
  if (typeof value === "string") {
    const reference = /^\$([0-9a-f]+):(.+)$/u.exec(value)
    return reference ? shippedAt(reference[1], reference[2], flight) : value
  }
  if (Array.isArray(value)) {
    return value.map((v) => resolved(v, flight))
  }
  return value !== null && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, resolved(v, flight)])
      )
    : value
}

function shippedAt(row: string, path: string, flight: string): Json {
  const start = flight.search(new RegExp(`(?:^|\\n)${row}:\\[`, "u"))
  const from = flight.indexOf("[", start)
  let at = parseJson<Json>(flight.slice(from, flight.indexOf("\n", from)))
  for (const key of path.split(":")) {
    if (Array.isArray(at)) {
      // An element is ["$", type, key, props].
      at = at[at[0] === "$" && key === "props" ? 3 : Number(key)]
    } else if (at !== null && typeof at === "object") {
      at = at[key]
    }
    if (typeof at === "string") {
      at = resolved(at, flight)
    }
  }
  return resolved(at, flight)
}

/** The value after `"key":` in the data a page ships to the browser. */
function shipped(flight: string, key: string): string {
  const start = flight.indexOf(`"${key}":{`)
  if (start === -1) {
    throw new Error("no timetable found in our page")
  }
  const from = start + key.length + 3
  let depth = 0
  let quoted = false
  for (let i = from; i < flight.length; i += 1) {
    const c = flight[i]
    if (quoted) {
      i += c === "\\" ? 1 : 0
      quoted = c !== '"'
    } else if (c === '"') {
      quoted = true
    } else if (c === "{") {
      depth += 1
    } else if (c === "}") {
      depth -= 1
      if (depth === 0) {
        const value = parseJson<Json>(flight.slice(from, i + 1))
        return JSON.stringify(resolved(value, flight))
      }
    }
  }
  throw new Error("our page's data ends early")
}

/** What a line page computes its departures from. */
interface Page {
  schedule: LineSchedule
  line: Pick<
    LineCalls,
    "stopTimes" | "feedDates" | "suspensions" | "directions"
  >
}

/** The schedule a live line page computes its departures from. */
async function liveSchedule(broj: string): Promise<Page> {
  const answer = await fetch(`${args.site}/linije/${broj}`)
  if (!answer.ok) {
    throw new Error(`our page answered ${answer.status}`)
  }
  const flight = [
    ...(await answer.text()).matchAll(
      /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/gu
    ),
  ]
    .map(([, text]) => parseJson<string>(text))
    .join("")
  const schedule = parseJson<LineSchedule>(shipped(flight, "schedule"))
  const line = parseJson<Page["line"]>(shipped(flight, "line"))
  const { feedDates, suspensions } = line
  return { schedule: { ...schedule, feedDates, suspensions }, line }
}

const pages = new Map<string, Page>()

function dataSchedule(broj: string): Page {
  const known = pages.get(broj)
  if (known) {
    return known
  }
  const data = loadLineData(broj)
  if (!data) {
    throw new Error("no such line in data/linije")
  }
  const { feedDates, serviceDates } = loadLineIndex()
  const suspensions = suspensionsOf(broj)
  const line: LineCalls = {
    stopTimes: data.stopTimes,
    directions: data.directions.map(({ headsign, stops }) => ({
      headsign,
      end: stops[stops.length - 1].name,
    })),
    feedDates,
    serviceDates,
    ...(suspensions.length > 0 && { suspensions }),
  }
  const schedule = terminalSchedule(
    line,
    data.directions.map(({ stops }) => stops[0].name),
    { timetable: data.timetable, specialDays: data.specialDays, feedDates }
  )
  pages.set(broj, { schedule, line })
  return { schedule, line }
}

interface Trip {
  dir: number
  /** Stops in order, with the minute the bus leaves each. */
  calls: Array<{ stop: string; at: number }>
}

/** Trips of a line in the day a sheet prints, on the sheet's clock. */
function tripsOn(
  { stopTimes, feedDates }: Page["line"],
  date: string,
  start: number
): Array<Trip> {
  const { stops, patterns, runs, tables, days } = stopTimes
  return [-1, 0, 1]
    .flatMap((offset) => {
      const day =
        (Date.parse(date) - Date.parse(feedDates.first)) / 86_400_000 + offset
      const table = tables[Number.parseInt(days.charAt(day), 36)] ?? ""
      return table.split(";").flatMap((entry) => {
        const [run, gaps] = entry.split(":")
        if (!gaps) {
          return []
        }
        const [pattern, between] = runs[Number(run)].split(":")
        const [dir, calls] = patterns[Number(pattern)].split(":")
        let first = offset * DAY
        return gaps.split(" ").map((gap) => {
          first += Number(gap)
          let at = first
          const legs = between.split(" ").map(Number)
          return {
            dir: Number(dir),
            calls: calls.split(" ").map((stop, i) => {
              at += i === 0 ? 0 : legs[i - 1]
              return { stop: stops[Number(stop)], at }
            }),
          }
        })
      })
    })
    .filter(
      ({ calls }) =>
        calls[0].at < start + DAY && calls[calls.length - 1].at >= start
    )
}

/** Position at which a trip leaves `stop` at `t`, or -1. */
const leaves = (trip: Trip, stop: string, t: number) =>
  trip.calls.slice(0, -1).findIndex((c) => c.stop === stop && c.at === t)

/** Why a sheet and our page list a departure differently, in Croatian for the
 *  results, or undefined when the feed holds no reason. */
interface Reasons {
  /** A departure only on the sheet. */
  zet: (t: number, dir: number) => string | undefined
  /** A departure only on our page. */
  doseg: (t: number, dir: number) => string | undefined
}

function reasonsFor(
  broj: string,
  page: Page,
  date: string,
  start: number
): Reasons {
  const trips = tripsOn(page.line, date, start)
  const firstStops =
    loadLineData(broj)?.directions.map(({ stops }) => stops[0].name) ?? []
  return {
    zet: (t, dir) => {
      const partway = trips.find(
        (x) =>
          x.dir === dir &&
          x.calls[0].at === t &&
          x.calls[0].stop !== firstStops[dir]
      )
      if (partway) {
        return `polazi sa stanice ${partway.calls[0].stop}`
      }
      const { end } = page.line.directions[dir]
      const other = loadLineIndex().lines.find(
        (l) =>
          l.broj !== broj &&
          tripsOn(dataSchedule(l.broj).line, date, start).some((trip) => {
            const at = leaves(trip, firstStops[dir], t)
            return at !== -1 && trip.calls.slice(at).some((c) => c.stop === end)
          })
      )
      return other && `kod nas je linija ${other.broj}`
    },
    doseg: (t, dir) => {
      const trip = trips.find(
        (x) => x.dir === dir && leaves(x, firstStops[dir], t) !== -1
      )
      const from = trip?.calls[0].stop
      const to = trip?.calls.at(-1)?.stop
      if (from !== undefined && from !== firstStops[dir]) {
        return `dolazi sa stanice ${from}`
      }
      return to === undefined || to === page.line.directions[dir].end
        ? undefined
        : `vozi do stanice ${to}`
    },
  }
}

const DAY = 24 * 60

const minutesOf = (rows: Array<TimetableRow>) =>
  rows.flatMap((row) => row.minutes.map((m) => row.hour * 60 + m))

/** Minute at which a sheet starts its day: it prints the night at the bottom,
 *  usually up to 4:00, on night trams until they stop. */
function dayStart(tables: Array<PrintedTable>): number {
  const times = tables.flatMap((t) => t.departures)
  const night = Math.max(...times, 0) - DAY
  return night >= 4 * 60 ? night + 1 : Math.min(4 * 60, ...times)
}

/** What our page shows in the day a sheet prints, per direction. Our tables may
 *  have the night in the next day's table, or an early trip in the one before. */
function shownFrom(
  broj: string,
  bus: string,
  page: Page,
  date: string,
  start: number
): Array<Array<number>> {
  const near = [-1, 0, 1].map((offset) =>
    (shownOn(broj, page.schedule, addDays(date, offset)).get(bus) ?? []).map(
      (times) => times.map((t) => t + offset * DAY)
    )
  )
  const directions = Math.max(...near.map((day) => day.length))
  return Array.from({ length: directions }, (_, dir) =>
    near
      .flatMap((day) => day[dir] ?? [])
      .filter((t) => t >= start && t < start + DAY)
  )
}

/** What our page shows on a date, per direction, by the number on the bus. */
function shownOn(
  broj: string,
  schedule: LineSchedule,
  date: string
): Map<string, Array<Array<number>>> {
  const partial = suspensionOn(schedule.suspensions ?? [], date)?.partial
  const show = (s: LineSchedule) =>
    tableRows(s, tableKeyOn(s, date)).map((rows) => minutesOf(rows))
  return partial
    ? new Map(
        partial.timetables.map(({ broj: bus }) => [
          bus,
          partial.timetables
            .filter((t) => t.broj === bus)
            .flatMap((t) => show(shortSchedule(t, schedule))),
        ])
      )
    : new Map([[broj, show(schedule)]])
}

function printedDay(broj: string, date: string): DayType {
  if (HOLIDAYS.has(date)) {
    return "nedjelja"
  }
  return NIGHT_TRAMS.has(broj) && HOLIDAYS.has(addDays(date, 1))
    ? "subota"
    : ordinaryKey(date)
}

/** Times in `a` that `b` lacks, counting repeats. */
function without(a: Array<number>, b: Array<number>): Array<number> {
  const left = [...b]
  return a.filter((t) => {
    const at = left.indexOf(t)
    if (at === -1) {
      return true
    }
    left.splice(at, 1)
    return false
  })
}

const clock = (t: number) =>
  `${Math.floor(t / 60) % 24}:${String(t % 60).padStart(2, "0")}`

interface Difference {
  /** Printed name of the end, or its place on the sheet. */
  end: string
  onlyZet: Array<string>
  onlyDoseg: Array<string>
  /** Whether a departure above has no reason next to it. */
  unexplained: boolean
}

/** Our directions, joined where the sheet prints two ends in one column. */
function byColumn(
  shown: Array<Array<number>>,
  printed: Array<PrintedTable>
): Array<Array<number>> {
  if (printed.length === 0 || shown.length <= Math.max(2, printed.length)) {
    return shown
  }
  const columns = shown.map((ours) => {
    const missing = printed.map((t) => without(ours, t.departures).length)
    return missing.indexOf(Math.min(...missing))
  })
  return printed.map((_, i) =>
    shown.filter((_ours, dir) => columns[dir] === i).flat()
  )
}

/** Best pairing of our directions with the ends on the sheet. Sheets also list
 *  stops halfway, which pair with nothing. */
function compareDay(
  shown: Array<Array<number>>,
  printed: Array<PrintedTable>,
  ends: Array<string>,
  reasons: Reasons
): Array<Difference> {
  const used = new Set<number>()
  const pairs = shown
    .flatMap((ours, dir) =>
      printed.map((table, i) => {
        const a = ours.toSorted((x, y) => x - y)
        const b = table.departures
        const onlyDoseg = without(a, b)
        const onlyZet = without(b, a)
        return { dir, i, table, onlyDoseg, onlyZet }
      })
    )
    .toSorted(
      (a, b) =>
        a.onlyDoseg.length +
        a.onlyZet.length -
        (b.onlyDoseg.length + b.onlyZet.length)
    )
  const paired = new Set<number>()
  const found: Array<Difference> = []
  for (const { dir, i, table, onlyDoseg, onlyZet } of pairs) {
    if (paired.has(dir) || used.has(i)) {
      continue
    }
    paired.add(dir)
    used.add(i)
    if (onlyDoseg.length + onlyZet.length > 0) {
      const zet = onlyZet.map((t) => ({
        text: `${clock(t)}${table.marks[t] ?? ""}`,
        why: reasons.zet(t, dir),
      }))
      const doseg = onlyDoseg.map((t) => ({
        text: clock(t),
        why: reasons.doseg(t, dir),
      }))
      const listed = (times: typeof zet) =>
        times.map(({ text, why }) => (why ? `${text} (${why})` : text))
      found.push({
        end: table.end || ends[table.side] || `strana ${table.side + 1}`,
        onlyZet: listed(zet),
        onlyDoseg: listed(doseg),
        unexplained: [...zet, ...doseg].some(({ why }) => !why),
      })
    }
  }
  for (const [dir, ours] of shown.entries()) {
    if (!paired.has(dir) && ours.length > 0) {
      found.push({
        end: `smjer ${dir + 1}, nije na ZET-ovu listu`,
        onlyZet: [],
        onlyDoseg: ours.map((t) => clock(t)),
        unexplained: true,
      })
    }
  }
  return found
}

interface LineResult {
  broj: string
  validFrom: string | null
  sheet: string
  footnotes: Array<string>
  unread: Array<string>
  /** Dates checked that match. */
  same: Array<string>
  different: Array<{ dates: Array<string>; ends: Array<Difference> }>
  /** Dates ZET's current sheet does not cover, or a reason. */
  unchecked: Array<string>
  problem?: string
}

function compareLine(
  bus: string,
  onPage: string,
  page: Page,
  sheet: PrintedTimetable,
  path: string
): LineResult {
  const result: LineResult = {
    broj: bus,
    validFrom: sheet.validFrom,
    sheet: path,
    footnotes: sheet.footnotes,
    unread: sheet.unread,
    same: [],
    different: [],
    unchecked: [],
  }
  const ends = sheet.route.split(" - ").slice(0, 2)
  for (let i = 0; i < Number(args.days); i += 1) {
    const date = addDays(args.from, i)
    const holidaySheet = SCHOOL_HOLIDAY.lines.has(bus)
    if (
      (holidaySheet && date > SCHOOL_HOLIDAY.last) ||
      (sheet.validFrom !== null && date < sheet.validFrom)
    ) {
      result.unchecked.push(date)
      continue
    }
    const day = printedDay(bus, date)
    const printed = sheet.tables.filter((t) => t.day === day)
    const start = dayStart(sheet.tables)
    const found = compareDay(
      byColumn(shownFrom(onPage, bus, page, date, start), printed),
      printed,
      ends,
      reasonsFor(onPage, page, date, start)
    )
    if (found.length === 0) {
      result.same.push(date)
      continue
    }
    const key = JSON.stringify(found)
    const known = result.different.find((d) => JSON.stringify(d.ends) === key)
    if (known) {
      known.dates.push(date)
    } else {
      result.different.push({ dates: [date], ends: found })
    }
  }
  return result
}

const unexplained = (result: LineResult) =>
  result.different.some((d) => d.ends.some((e) => e.unexplained))

const short = (dates: Array<string>) =>
  dates.map((d) => `${Number(d.slice(8))}.${Number(d.slice(5, 7))}.`).join(" ")

function report(result: LineResult): string {
  const { broj, validFrom, different, same, unchecked, problem } = result
  const verdict = problem
    ? "nije provjereno"
    : unexplained(result)
      ? "razlika"
      : different.length > 0
        ? "objašnjeno"
        : "isto"
  const details = [
    problem,
    ...different.map(
      ({ dates, ends }) =>
        `${short(dates)}: ${ends
          .map(
            (e) =>
              `${e.end}: samo ZET ${e.onlyZet.join(" ") || "-"}; samo doseg ${e.onlyDoseg.join(" ") || "-"}`
          )
          .join(" / ")}`
    ),
    unchecked.length > 0 && `ZET-ov list ne pokriva ${short(unchecked)}`,
  ].filter(Boolean)
  return `| ${broj} | ${verdict} | ${validFrom ?? "-"} | ${short(same)} | ${details.join("<br>")} |`
}

async function checkLine(
  bus: string,
  onPage: string,
  paths: Array<string>
): Promise<LineResult> {
  if (paths.length !== 1) {
    throw new Error(`ZET links ${paths.length} timetables for this line`)
  }
  const filled = readTimetables(await zetFile(paths[0], `${bus}.pdf`)).filter(
    (t) => t.tables.length > 0
  )
  if (filled.length !== 1) {
    throw new Error("the sheet's layout is not one this script reads")
  }
  const page = args.data ? dataSchedule(onPage) : await liveSchedule(onPage)
  return compareLine(bus, onPage, page, filled[0], paths[0])
}

mkdirSync(args.cache, { recursive: true })
const wanted = args.lines?.split(",")
const sheets = await sheetsOnZet()
const results: Array<LineResult> = []
for (const { broj } of loadLineIndex().lines) {
  if (wanted && !wanted.includes(broj)) {
    continue
  }
  for (const bus of [broj, ...(sheets.has(`${broj}A`) ? [`${broj}A`] : [])]) {
    const paths = [...(sheets.get(bus) ?? [])]
    // oxlint-disable-next-line no-await-in-loop -- ZET refuses parallel requests
    const result = await checkLine(bus, broj, paths).catch(
      (error: unknown): LineResult => ({
        broj: bus,
        validFrom: null,
        sheet: paths.join(" "),
        footnotes: [],
        unread: [],
        same: [],
        different: [],
        unchecked: [],
        problem: error instanceof Error ? error.message : String(error),
      })
    )
    results.push(result)
  }
}
console.log("| linija | rezultat | ZET-ov list od | isto na dane | razlike |")
console.log("| --- | --- | --- | --- | --- |")
for (const result of results) {
  console.log(report(result))
}
if (args.json) {
  writeFileSync(args.json, JSON.stringify(results, null, 1))
}
process.exitCode = results.some((r) => unexplained(r))
  ? 1
  : results.some((r) => r.problem)
    ? 2
    : 0
