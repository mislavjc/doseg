import { searchKey } from "@/lib/normalize"
import { STOP_ALIASES } from "@/lib/stop-aliases"

export interface DirectoryLine {
  broj: string
  terminals: Array<string>
  /** How often it runs, read in order. Phones show it without `wide`. */
  fact: { count?: string; wide?: string; unit: string }
}

export interface LineMatch {
  line: DirectoryLine
  /** The stop that matched, when neither end stop did. */
  stop?: string
}

/** Words people put around a number ("zet 109 vozni red", "tramvaj 8"). */
const AROUND_NUMBER =
  /^(?:zet|bus|autobus|tram|tramvaj|linija|broj|vozni|red|stanice)$/u

const words = (s: string) =>
  searchKey(s)
    .split(/[^a-z0-9]+/u)
    .filter(Boolean)

/** Every query word starts a word of the name: "trg jelacic" finds
 *  "Trg bana J. Jelačića". */
function nameMatches(name: string, query: Array<string>): boolean {
  const parts = words(name)
  return query.every((q) => parts.some((p) => p.startsWith(q)))
}

function findByNumber(lines: Array<DirectoryLine>, broj: string) {
  return lines
    .filter((l) => l.broj.startsWith(broj))
    .toSorted(
      (a, b) => a.broj.length - b.broj.length || Number(a.broj) - Number(b.broj)
    )
    .map((line): LineMatch => ({ line }))
}

/**
 * Lines for a typed number or place. A place matches end stops first, then
 * any stop on the way. Null means the query names nothing yet ("", "zet"), so
 * the whole directory stays.
 */
export function findLines(
  lines: Array<DirectoryLine>,
  stopsByLine: Map<string, Array<string>> | null,
  rawQuery: string
): Array<LineMatch> | null {
  const query = words(rawQuery)
  const rest = query.filter((w) => !AROUND_NUMBER.test(w))
  if (rest.length === 1 && /^\d+$/u.test(rest[0])) {
    return findByNumber(lines, rest[0])
  }

  const joined = query.join(" ")
  const queries = [
    query,
    ...STOP_ALIASES.filter(
      (a) => joined.length >= 3 && a.alias.startsWith(joined)
    ).map((a) => words(a.name)),
  ]
  const matches = (name: string) => queries.some((q) => nameMatches(name, q))

  const byTerminal: Array<LineMatch> = []
  const byStop: Array<LineMatch> = []
  for (const line of query.length > 0 ? lines : []) {
    if (line.terminals.some(matches)) {
      byTerminal.push({ line })
      continue
    }
    const stop = stopsByLine?.get(line.broj)?.find((s) => matches(s))
    if (stop) {
      byStop.push({ line, stop })
    }
  }
  const found = [...byTerminal, ...byStop]
  return rest.length === 0 && found.length === 0 ? null : found
}

/** Where Enter goes: the exact number or the only match. */
export function directHit(
  found: Array<LineMatch>,
  rawQuery: string
): string | null {
  const exact = found.find((m) => words(rawQuery).includes(m.line.broj))
  return (exact ?? (found.length === 1 ? found[0] : null))?.line.broj ?? null
}
