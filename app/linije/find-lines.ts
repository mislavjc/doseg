import { matchesWords, searchWords } from "@/lib/normalize"
import { STOP_ALIASES } from "@/lib/stop-aliases"
import type { Suspension } from "@/lib/suspension-rules"

export interface DirectoryLine {
  broj: string
  terminals: Array<string>
  /** How often it runs, read in order. Phones show it without `wide`. */
  fact: { count?: string; wide?: string; unit: string }
  suspensions?: Array<Suspension>
}

export interface LineMatch {
  line: DirectoryLine
  /** The stop that matched, when neither end stop did. */
  stop?: string
}

/** Words people put around a number ("zet 109 vozni red", "tramvaj 8"). */
const AROUND_NUMBER =
  /^(?:zet|bus|autobus|tram|tramvaj|linija|broj|vozni|red|stanice)$/u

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
  const query = searchWords(rawQuery)
  const rest = query.filter((w) => !AROUND_NUMBER.test(w))
  if (rest.length === 1 && /^\d+$/u.test(rest[0])) {
    return findByNumber(lines, rest[0])
  }

  const joined = query.join(" ")
  const queries = [
    query,
    ...STOP_ALIASES.filter(
      (a) => joined.length >= 3 && a.alias.startsWith(joined)
    ).map((a) => searchWords(a.name)),
  ]
  const matches = (name: string) => {
    const parts = searchWords(name)
    return queries.some((q) => matchesWords(parts, q))
  }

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
  const exact = found.find((m) => searchWords(rawQuery).includes(m.line.broj))
  return (exact ?? (found.length === 1 ? found[0] : null))?.line.broj ?? null
}
