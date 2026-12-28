import { kvartSlug } from "@/lib/kvart-slug"

import type { LineCalls } from "./stop-times"

export const STOP_PARAM = "stanica"

export function stopKey(broj: string): string {
  return `doseg:stanica:${broj}`
}

/** A line without a single trip in the feed has nothing to show at a stop. */
export function canPickStop({ stopTimes }: LineCalls): boolean {
  return stopTimes.patterns.length > 0
}

// Storage throws when the browser blocks it; the page then just forgets.
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** The rider's stop on this line: the one in the address, else the one this
 *  device remembers. */
export function chosenStop(broj: string, line: LineCalls): string | null {
  const named = (slug: string | null) =>
    canPickStop(line)
      ? line.stopTimes.stops.find((name) => kvartSlug(name) === slug)
      : undefined
  const shared = new URLSearchParams(window.location.search).get(STOP_PARAM)
  return named(shared) ?? named(remembered(stopKey(broj))) ?? null
}
