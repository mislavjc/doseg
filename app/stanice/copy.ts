import type { StopLine } from "@/lib/generated/StopLine"
import type { StopPageData } from "@/lib/generated/StopPageData"
import { serviceWindow } from "@/lib/stop-data"
import { suspensionsOf } from "@/lib/suspensions"

import { numberWordF, plural, withBrand } from "../linije/copy"

/**
 * Croatian copy templating for the /stanice/[slug] pages. Stop names stay in the
 * nominative everywhere — the common noun ("stanica", "na stanici") declines, the
 * proper name does not — so templates are built to avoid declining it. Departure
 * times arrive pre-formatted from the generator (wall clock, e.g. "5:08"); never
 * imply a live "next departure" (headway only).
 */

/** "3, 9, 12 i 17" — comma list with Croatian "i" before the last item. */
function joinHr(items: Array<string>): string {
  if (items.length <= 1) {
    return items.join("")
  }
  return `${items.slice(0, -1).join(", ")} i ${items.at(-1)}`
}

/** "tramvaji 3, 9, 12 i 17" / "tramvaj 3" — null when none of that mode. */
function modeGroup(
  singular: string,
  plural_: string,
  brojevi: Array<string>
): string | null {
  if (brojevi.length === 0) {
    return null
  }
  return `${brojevi.length === 1 ? singular : plural_} ${joinHr(brojevi)}`
}

/** "tramvaji 3, 9, 12 i 17 te autobusi 102 i 137". */
export function lineListProse(data: StopPageData): string {
  const trams = modeGroup("tramvaj", "tramvaji", data.tramLines)
  const buses = modeGroup("autobus", "autobusi", data.busLines)
  return [trams, buses].filter(Boolean).join(" te ")
}

/** "5" when lo == hi, else "5-8". The shared equal-vs-range branch. */
function rangeText([lo, hi]: [number, number]): string {
  return lo === hi ? `${lo}` : `${lo}-${hi}`
}

/**
 * The single most frequent calling line (lowest headway) — the honest "headline"
 * frequency. Pooling every line × both directions overstated it badly: at Elka
 * eleven lines averaging 20–80 min read as a fake "1–3 min", and a stop looked
 * busier the more rare lines were listed. This figure can't be gamed and names a
 * real direction. `headway` is the line's "svakih N min" string; `inPeak` is
 * false for a line that only runs outside the 07–09 window (all-day gap shown).
 */
export function mostFrequentLine(
  data: StopPageData
): { line: StopLine; headway: string; inPeak: boolean } | null {
  let best: StopLine | null = null
  let bestKey = Infinity
  for (const l of data.lines) {
    const key = l.peakHeadwayMin ?? l.allDayHeadwayMin
    if (key === null) {
      continue
    }
    if (key < bestKey) {
      bestKey = key
      best = l
    }
  }
  if (!best) {
    return null
  }
  const inPeak = best.peakRangeMin !== null || best.peakHeadwayMin !== null
  // Reuse lineHeadway for the range / all-day branches; add the peak-scalar tier
  // it doesn't cover. The selection above guarantees a non-null result.
  const headway =
    best.peakRangeMin === null && best.peakHeadwayMin !== null
      ? `svakih ${Math.round(best.peakHeadwayMin)} min`
      : lineHeadway(best)
  if (headway === null) {
    throw new Error("Selected line has no headway")
  }
  return { line: best, headway, inPeak }
}

/** one-way / two-way / multi-corridor by the distinct outbound directions the
 *  lines leave on. Classify the count once so the chip and the FAQ phrase can't
 *  drift apart. */
type DirectionKind = "one" | "two" | "multi"
function isArenaPlatform(data: StopPageData): boolean {
  return data.name === "Arena centar" && !data.bothDirections
}

export function arenaDirections(data: StopPageData | null): string | null {
  if (!data || !isArenaPlatform(data) || data.lines.length === 0) {
    return null
  }
  return data.lines
    .map(({ broj, headsign }) => `${broj} ${headsign.replace(/-okr\.$/u, "")}`)
    .join(", ")
}

function directionKind(data: StopPageData): DirectionKind {
  if (isArenaPlatform(data)) {
    return "one"
  }
  const g = data.directionGroups
  return g >= 3 ? "multi" : g === 2 ? "two" : "one"
}

/**
 * Direction chip for the subtitle/section: a normal two-way stop ("oba smjera"),
 * a small multi-corridor stop ("više smjerova"), or a genuine interchange with
 * many lines ("čvorište"). null for a one-way stop. Fixes "oba smjera" on hubs
 * like Glavni kolodvor, where the lines actually fan out several ways.
 */
export function directionLabel(data: StopPageData): string | null {
  const kind = directionKind(data)
  if (kind === "multi") {
    return data.lineCount >= 5 ? "čvorište" : "više smjerova"
  }
  if (kind === "two") {
    return "oba smjera"
  }
  return null
}

/** FAQ fragment for the line-count sentence, derived from the same direction
 *  kind as the chip (not by string-matching directionLabel's output). */
export function directionNote(data: StopPageData): string {
  const kind = directionKind(data)
  if (kind === "multi") {
    return ", iz više smjerova"
  }
  if (kind === "two") {
    return ", u oba smjera"
  }
  return ""
}

/** The one line of a stop, when ZET has suspended or shortened it. Its
 *  ordinary times and intervals are then hidden by date, as on line pages. */
export function onlyChangedLine(data: StopPageData): string | null {
  const [line] = data.lines
  return data.lines.length === 1 && suspensionsOf(line.broj).length > 0
    ? line.broj
    : null
}

/** First sentence under the title: which lines stop here. */
export function introLines(data: StopPageData): string {
  const n = data.lineCount
  const linije = `${numberWordF(n)} ${plural(n, "linija", "linije", "linija")}`
  return `Ovdje ${plural(n, "staje", "staju", "staje")} ${linije}: ${lineListProse(data)}.`
}

/** The rest of it: how often and from when to when. */
export function introService(data: StopPageData): string {
  const parts: Array<string> = []
  const mf = mostFrequentLine(data)
  if (mf) {
    parts.push(
      `Najčešća linija, ${lineModeNoun(mf.line)} ${mf.line.broj}, ${
        mf.inPeak ? "u špici " : ""
      }vozi ${mf.headway}.`
    )
  }
  const window = serviceWindow(data)
  if (window) {
    parts.push(
      `${serviceScope(data)}: radnim danom od ${window.first} do ${window.last}.`
    )
  }
  return parts.join(" ")
}

export function serviceScope(data: StopPageData): string {
  return data.lines.some((line) => line.isNight) &&
    data.lines.some((line) => !line.isNight)
    ? "Dnevni promet"
    : "Promet"
}

/** Lede paragraph under the title. */
export function introText(data: StopPageData): string {
  return `${introLines(data)} ${introService(data)}`.trim()
}

/** The search snippet: one text for months, so without times that ZET has
 *  since changed. */
export function stopDescription(data: StopPageData): string {
  return onlyChangedLine(data) ? introLines(data) : introText(data)
}

/** Subtitle under the h1: "Tramvajska i autobusna stanica u kvartu Trešnjevka · oba smjera". */
export function subtitle(data: StopPageData): string {
  const kind =
    data.mode === "both"
      ? "Tramvajska i autobusna stanica"
      : data.mode === "tram"
        ? "Tramvajska stanica"
        : "Autobusna stanica"
  const where = data.kvart ? ` u kvartu ${data.kvart}` : " u Zagrebu"
  const dir = directionLabel(data)
  const smjer = dir ? ` · ${dir}` : ""
  return `${kind}${where}${smjer}`
}

/** Lines a stop title names before it counts the rest. */
const TITLE_LINES = 4

/** <title> that answers "voltino bus" / "kvaternikov trg tramvaj": the stop
 *  name, then the lines serving it, trams first. */
export function stopTitle(data: StopPageData): string {
  const directions = arenaDirections(data)
  if (directions) {
    return withBrand(`${data.name}: ZET ${directions}`)
  }
  const trams = data.tramLines.slice(0, TITLE_LINES)
  const buses = data.busLines.slice(0, TITLE_LINES - trams.length)
  const groups = [
    trams.length > 0 && `tramvaj ${trams.join(", ")}`,
    buses.length > 0 && `bus ${buses.join(", ")}`,
  ].filter(Boolean)
  const rest = data.lineCount - trams.length - buses.length
  const more =
    rest > 0
      ? ` i još ${rest} ${plural(rest, "linija", "linije", "linija")}`
      : ""
  return withBrand(
    `${data.name}: ${groups.join(", ")}${more}, polasci i vozni red (ZET)`
  )
}

/** "tramvaj" / "autobus" for one line's row. */
export function lineModeNoun(line: Pick<StopLine, "mode">): string {
  return line.mode === "tram" ? "tramvaj" : "autobus"
}

/** Headway for one line's row — peak range, else all-day interval. */
export function lineHeadway(
  line: Pick<StopLine, "peakRangeMin" | "allDayHeadwayMin">
): string | null {
  if (line.peakRangeMin) {
    return `svakih ${rangeText(line.peakRangeMin)} min`
  }
  if (line.allDayHeadwayMin !== null) {
    return `svakih ${Math.round(line.allDayHeadwayMin)} min`
  }
  return null
}

const stanica = (n: number) =>
  `${n} ${plural(n, "stanicu", "stanice", "stanica")}`

/** Doseg hook + lede, templated from the real 15/30/45 station counts. */
export function dosegCopy(
  data: Pick<StopPageData, "reach">
): { hook: string; lede: string } | null {
  const r = data.reach
  if (!r) {
    return null
  }
  return {
    hook: `Za pola sata dosegneš ${stanica(r.stations30)}.`,
    lede: `Odavde javnim prijevozom i pješice za 15 minuta dosegneš ${stanica(
      r.stations15
    )}, za pola sata ${stanica(r.stations30)}, a za 45 minuta ${stanica(
      r.stations45
    )}. Otvori kartu da vidiš dokle točno stigneš.`,
  }
}
