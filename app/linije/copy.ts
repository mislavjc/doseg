import type { HourRow } from "@/lib/generated/HourRow"
import type { LineMode } from "@/lib/generated/LineMode"
import type { LinePageData } from "@/lib/generated/LinePageData"
import { formatHrDate } from "@/lib/hr-date"

/**
 * Croatian copy templating for the line pages. Terminal names stay in the
 * nominative everywhere ("s terminala Črnomerec") — automatic declension of
 * 300+ stop names would produce embarrassing mistakes, so templates are built
 * to avoid needing it.
 */

export const MODE_NOUN: Record<LineMode, string> = {
  tram: "tramvaj",
  bus: "autobus",
}
export const MODE_ADJ: Record<LineMode, string> = {
  tram: "tramvajske",
  bus: "autobusne",
}

/** "4:55" — GTFS time string "04:55"/"24:11" → display clock time. */
export function clockTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) {
    return hhmm
  }
  return `${h % 24}:${String(m).padStart(2, "0")}`
}

/** Croatian plural form picker: paukal(2-4) vs genitive plural. */
export function plural(
  n: number,
  one: string,
  few: string,
  many: string
): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) {
    return one
  }
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) {
    return few
  }
  return many
}

const NUMBER_WORDS = [
  "nula",
  "jedan",
  "dva",
  "tri",
  "četiri",
  "pet",
  "šest",
  "sedam",
  "osam",
  "devet",
  "deset",
  "jedanaest",
  "dvanaest",
  "trinaest",
  "četrnaest",
  "petnaest",
  "šesnaest",
  "sedamnaest",
  "osamnaest",
  "devetnaest",
  "dvadeset",
]

/** 7 → "sedam"; falls back to digits above 20. Masculine ("jedan", "dva") —
 *  use for masculine nouns like "polazak". */
export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n)
}

/** Feminine cardinals diverge from the masculine list only at 1 and 2. */
const NUMBER_WORDS_F = NUMBER_WORDS.map((w, i) =>
  i === 1 ? "jedna" : i === 2 ? "dvije" : w
)

/** Capitalize the first letter — pairs with numberWordF at sentence starts. */
export function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Feminine "jedna"/"dvije"/... — use for feminine nouns like "linija" and
 *  "stanica" (gluing the masculine "jedan linija"/"dva linije" reads broken). */
export function numberWordF(n: number): string {
  return NUMBER_WORDS_F[n] ?? String(n)
}

/** All weekday departure minutes-of-day for one direction, sorted. */
function flatDepartures(rows: Array<HourRow>): Array<number> {
  return rows.flatMap((r) => r.minutes.map((m) => r.hour * 60 + m))
}

/**
 * Typical peak interval as a [lo, hi] minute range (06:30–09:30 gaps,
 * 20th–80th percentile). Null when there are too few departures to call it
 * a rhythm.
 */
export function peakRange(
  { timetable }: { timetable: Pick<LinePageData["timetable"], "radniDan"> },
  direction = 0
): [number, number] | null {
  const deps = flatDepartures(timetable.radniDan[direction] ?? []).filter(
    (t) => t >= 6.5 * 60 && t <= 9.5 * 60
  )
  if (deps.length < 4) {
    return null
  }
  const gaps = deps
    .slice(1)
    .map((t, i) => t - deps[i])
    .toSorted((a, b) => a - b)
  const lo = Math.round(gaps[Math.floor(gaps.length * 0.2)])
  const hi = Math.round(gaps[Math.floor(gaps.length * 0.8)])
  return [lo, hi]
}

/** Minutes between the longer peak gaps of the two directions from which one
 *  direction's interval no longer stands for the line. */
const UNEVEN_MIN = 8

/** "15 minuta" / "30 do 45 minuta" */
function peakMinutes([lo, hi]: [number, number]): string {
  return lo === hi
    ? `${lo} ${plural(lo, "minutu", "minute", "minuta")}`
    : `${lo} do ${hi} minuta`
}

/** Peak interval of each direction, for a line that runs much more often one
 *  way than the other; null where one interval describes both. */
export function unevenPeak(
  data: Pick<LinePageData, "timetable" | "directions">
): Array<{ headsign: string; range: [number, number] }> | null {
  const peaks = data.directions.flatMap(({ headsign }, i) => {
    const range = peakRange(data, i)
    return range ? [{ headsign, range }] : []
  })
  return peaks.length === 2 &&
    Math.abs(peaks[0].range[1] - peaks[1].range[1]) >= UNEVEN_MIN
    ? peaks
    : null
}

/** "svakih 15 minuta u smjeru A, a svakih 30 minuta u smjeru B" */
export function unevenPeakText(data: LinePageData): string | null {
  return (
    unevenPeak(data)
      ?.map(
        ({ headsign, range }) =>
          `svakih ${peakMinutes(range)} u smjeru ${headsign}`
      )
      .join(", a ") ?? null
  )
}

/** minutes-of-day (GTFS, may exceed 1440 past midnight) → "H:MM" wall clock. */
function clockFromMin(min: number): string {
  const h = Math.floor(min / 60) % 24
  return `${h}:${String(min % 60).padStart(2, "0")}`
}

function hasService(rows: Array<Array<HourRow>>): boolean {
  return rows.some((dir) => dir.length > 0)
}

export type ServiceStatus = "weekday" | "weekendOnly" | "none"

interface RepresentativeDay {
  status: ServiceStatus
  rows: Array<Array<HourRow>>
}

/** The representative service day to describe — weekday if the line runs then,
 *  else the weekend — and its status. The day-priority rule lives here once;
 *  serviceStatus and serviceHistogram both read it. */
function representativeDay(data: LinePageData): RepresentativeDay {
  const tt = data.timetable
  if (hasService(tt.radniDan)) {
    return { status: "weekday", rows: tt.radniDan }
  }
  if (hasService(tt.subota)) {
    return { status: "weekendOnly", rows: tt.subota }
  }
  if (hasService(tt.nedjelja)) {
    return { status: "weekendOnly", rows: tt.nedjelja }
  }
  return { status: "none", rows: [] }
}

/** What service the line actually has, from the committed timetable. Lines
 *  suspended on the sampled weekday (summer track works are routine) otherwise
 *  render a misleading "0 polazaka / 0:00". */
export function serviceStatus(data: LinePageData): ServiceStatus {
  return representativeDay(data).status
}

/** Whether the line has any departure in the feed. A school line's ordinary
 *  timetable can be empty while a special day still runs. */
export function everRuns(data: LinePageData): boolean {
  return (
    serviceStatus(data) !== "none" ||
    data.specialDays.variants.some((rows) => hasService(rows))
  )
}

/** First/last departure (minutes-of-day) across the given day rows, or null. */
function firstLastOfRows(rows: Array<Array<HourRow>>): [number, number] | null {
  const mins = rows.flatMap((dir) => flatDepartures(dir))
  return mins.length > 0 ? [Math.min(...mins), Math.max(...mins)] : null
}

/** Departures before 3:00 belong to the night that is ending, whichever way
 *  the feed writes them (24:30, or 0:30 on the next service day). */
const DAY_START = 3 * 60

/** First and last weekday departure of one direction, as minutes from
 *  midnight; past midnight counts on from 1440. Null when it does not run. */
function weekdaySpan(
  weekday: Array<Array<HourRow>>,
  direction: number
): [number, number] | null {
  const mins = flatDepartures(weekday[direction] ?? []).map((t) =>
    t < DAY_START ? t + 1440 : t
  )
  return mins.length > 0 ? [Math.min(...mins), Math.max(...mins)] : null
}

/** "4:01" and "23:20" for the first direction, the one the page describes. */
export function firstAndLast(data: LinePageData): [string, string] {
  const { firstDeparture, lastDeparture } = data.stats
  const span = weekdaySpan(data.timetable.radniDan, 0)
  // The stats take a 0:30 run at the start of the service day for the first.
  return span && Number(firstDeparture.split(":")[0]) * 60 < DAY_START
    ? [clockFromMin(span[0]), clockFromMin(span[1])]
    : [clockTime(firstDeparture), clockTime(lastDeparture)]
}

/** Whether the line runs at night, from both ends: on a third of the lines the
 *  last departures of the two directions fall on different sides of midnight. */
export function nightAnswer(
  data: LinePageData,
  weekday: Array<Array<HourRow>> = data.timetable.radniDan
): string {
  const terminals = departureTerminals(data)
  const ends = data.directions.flatMap((_, i) => {
    const span = weekdaySpan(weekday, i)
    return span
      ? [{ terminal: terminals[i], first: span[0], last: span[1] }]
      : []
  })
  const times = (key: "first" | "last") =>
    ends
      .map((end) => `s terminala ${end.terminal} u ${clockFromMin(end[key])}`)
      .join(", a ")
  const lead = data.isNight
    ? "Da."
    : ends.some((end) => end.last >= 1440)
      ? "Ne cijelu noć."
      : "Ne."
  return `${lead} Radnim danom zadnji polazak je ${times("last")}. Prvi je ${times("first")}.`
}

/** Service hours for one-line summaries (the OG card), honest for lines with
 *  no weekday service: never "0:00 - 0:00". */
export function serviceSpan(data: LinePageData): string {
  const status = serviceStatus(data)
  if (status === "none") {
    return "trenutno ne prometuje"
  }
  if (status === "weekendOnly") {
    const fl = firstLastOfRows([
      ...data.timetable.subota,
      ...data.timetable.nedjelja,
    ])
    return fl
      ? `vikendom ${clockFromMin(fl[0])} - ${clockFromMin(fl[1])}`
      : "samo vikendom"
  }
  return firstAndLast(data).join(" - ")
}

/** Index of the direction with more departures on the representative day. */
export function busierDirection(data: LinePageData): number {
  const counts = representativeDay(data).rows.map(
    (dir) => flatDepartures(dir).length
  )
  return Math.max(counts.indexOf(Math.max(...counts)), 0)
}

/**
 * Departures-per-hour (0–23, GTFS hours past midnight folded) for the busier
 * single direction on the representative service day. The frequency hook/chart
 * describe THIS series — not `data.histogram`, which sums both directions and so
 * reads as ~2x the frequency a one-way rider actually gets.
 */
export function serviceHistogram(data: LinePageData): Array<number> {
  const best = representativeDay(data).rows[busierDirection(data)] ?? []
  const hist = Array.from({ length: 24 }, () => 0)
  for (const r of best) {
    hist[r.hour % 24] += r.minutes.length
  }
  return hist
}

/** Weekend service shape, so the three weekend-aware copy spots classify once. */
export type WeekendKind = "both" | "saturday" | "sunday" | "none"
export function weekendKind(data: LinePageData): WeekendKind {
  const subota = hasService(data.timetable.subota)
  const nedjelja = hasService(data.timetable.nedjelja)
  if (subota && nedjelja) {
    return "both"
  }
  if (subota) {
    return "saturday"
  }
  if (nedjelja) {
    return "sunday"
  }
  return "none"
}

/** "vozni red" sub-note, honest for weekend-only lines (no "radni dan" claim). */
export function vozniRedNote(data: LinePageData): string {
  if (serviceStatus(data) === "weekendOnly") {
    return {
      both: " Polasci za subotu i nedjelju.",
      saturday: " Polasci za subotu.",
      sunday: " Polasci za nedjelju.",
      none: "",
    }[weekendKind(data)]
  }
  return weekendKind(data) === "none"
    ? " Vozi samo radnim danom."
    : " Polasci za radni dan, subotu i nedjelju."
}

export function depotNote(data: LinePageData): string {
  const tables = [
    ...Object.values(data.timetable),
    ...data.specialDays.variants,
  ]
  return tables.some((day) =>
    day.some((rows) => rows.some((row) => row.dubravaDepot !== undefined))
  )
    ? " S označava polazak za spremište Dubrava, ne za krajnju stanicu."
    : ""
}

export function stopCounts(data: LinePageData): string {
  return [...new Set(data.directions.map((d) => d.stops.length))].join(" / ")
}

export function downstreamTerminal(data: LinePageData, i: number) {
  const { stops } = data.directions[i]
  const terminal = data.terminals[i]
  return stops[0].name === terminal
    ? undefined
    : stops.find((stop) => stop.name === terminal && stop.offsetMin > 0)
}

export function departureTerminals(data: LinePageData): Array<string> {
  return data.directions.map(({ stops }, i) =>
    downstreamTerminal(data, i) ? stops[0].name : data.terminals[i]
  )
}

export function routeHeading(data: LinePageData): string {
  const origins = departureTerminals(data)
  return routeName(
    data.terminals.map((name, i) =>
      origins[i] && origins[i] !== name ? `${name} (${origins[i]})` : name
    )
  )
}

/** Fallback chip per direction's end terminal: bus lines departing there. */
export function terminalChips(data: LinePageData): Array<string | undefined> {
  return data.directions.map((_, i) => {
    const endTerminal = i === 0 ? data.terminals[1] : data.terminals[0]
    const buses = data.related.sharedTerminal
      .filter((r) => r.terminal === endTerminal && r.mode === "bus")
      .slice(0, 3)
      .map((r) => r.broj)
    return buses.length > 0 ? `bus ${buses.join(" · ")}` : undefined
  })
}

/** Intro paragraph under the title. Doubles as the SEO/OG description, so the
 *  suspended-line cases must read honestly rather than "0 puta / 0:00 / 0 min". */
export function introText(data: LinePageData): string {
  const noun = MODE_NOUN[data.mode]
  const stops = data.directions[0].stops.length
  const travel = Math.round(data.stats.travelTimeMin)
  const km = data.stats.distanceKm.toLocaleString("hr-HR", {
    maximumFractionDigits: 1,
  })
  const krozStanica = `kroz ${stops} ${plural(stops, "stanicu", "stanice", "stanica")}`
  const trajanje = `${travel} ${plural(travel, "minutu", "minute", "minuta")}`
  const status = serviceStatus(data)

  if (status === "none") {
    return `Linija ${data.broj} trenutno ne prometuje. U aktualnom voznom redu nema nijednog polaska. Trasa je duga ${km} km ${krozStanica}.`
  }
  if (status === "weekendOnly") {
    const fl = firstLastOfRows([
      ...data.timetable.subota,
      ...data.timetable.nedjelja,
    ])
    const span = fl
      ? ` Prvi polazak je u ${clockFromMin(fl[0])}, zadnji u ${clockFromMin(fl[1])}.`
      : ""
    return `Linija ${data.broj} vozi samo vikendom, radnim danom ne.${span} Od kraja do kraja ${noun} vozi ${trajanje} ${krozStanica}.`
  }

  const uneven = unevenPeakText(data)
  const range = peakRange(data)
  const [first, last] = firstAndLast(data)
  const tail = `Prvi ${noun} s terminala ${departureTerminals(data)[0]} kreće u ${first}, zadnji u ${last}, a od kraja do kraja vozi ${trajanje} ${krozStanica}.`
  if (range) {
    return `U špici polazi ${uneven ?? `svakih ${peakMinutes(range)}`}. ${tail}`
  }
  const deps = data.stats.dailyDepartures
  return `Polazi ${deps} ${plural(deps, "put", "puta", "puta")} radnim danom. ${tail}`
}

/** "Borongaj - Sesvetski Kraljevec"; a loop names its one terminal. */
export function routeName(terminals: Array<string>): string {
  const [a, b] = terminals
  return a === b ? `${a}, kružna` : `${a} - ${b}`
}

/** Search results cut titles past about 60 characters, so the brand suffix
 *  goes first when a title runs long. */
export function withBrand(title: string): string {
  const branded = `${title} | Doseg`
  return branded.length <= 60 ? branded : title
}

/** <title> per GSC demand: trams are searched "tramvaj {N}", buses "zet {N}",
 *  and both by their end stops ("jelkovec dubec"). */
export function lineTitle(data: LinePageData): string {
  const lead =
    data.mode === "tram" ? `Tramvaj ${data.broj}` : `ZET ${data.broj}`
  if (data.mode === "bus" && ["136", "134", "146"].includes(data.broj)) {
    return withBrand(`${lead} vozni red i stanice: ${routeHeading(data)}`)
  }
  return withBrand(`${lead} ${routeHeading(data)}: vozni red i stanice`)
}

const MODE_GEN: Record<LineMode, string> = {
  tram: "tramvaja",
  bus: "autobusa",
}

const SERVICE_DAYS: Record<WeekendKind, string> = {
  both: "radnim danom, subotom i nedjeljom",
  saturday: "radnim danom i subotom",
  sunday: "radnim danom i nedjeljom",
  none: "radnim danom",
}

const WEEKEND_DAYS: Record<WeekendKind, string> = {
  both: "subotom i nedjeljom",
  saturday: "subotom",
  sunday: "nedjeljom",
  none: "",
}

/** Meta description written for the search snippet: line number and type,
 *  end stops, the hubs on the way and the data update date.
 *  The on-page intro (introText) stays the reading copy. */
export function lineMetaDescription(
  data: LinePageData,
  generatedAt: string
): string {
  const route = routeHeading(data)
  const stops = data.directions[0].stops.length
  const counts = stopCounts(data)
  const status = serviceStatus(data)
  const stanice =
    counts === String(stops) || status === "none"
      ? `${stops} ${plural(stops, "stanica", "stanice", "stanica")}`
      : `broj stanica po smjeru: ${counts}`
  const via = data.via.length > 0 ? `, među njima ${data.via.join(" i ")}` : ""
  const date = formatHrDate(generatedAt)
  if (status === "none") {
    return `Linija ${data.broj} (${MODE_NOUN[data.mode]}) ${route} trenutno ne prometuje. Podaci ažurirani ${date} Trasa ima ${stanice}${via}.`
  }
  const days = (status === "weekday" ? SERVICE_DAYS : WEEKEND_DAYS)[
    weekendKind(data)
  ]
  return `Vozni red ${MODE_GEN[data.mode]} ${data.broj} ${route}: svi polasci ${days}. ${cap(stanice)}${via}. Podaci ažurirani ${date}`
}
