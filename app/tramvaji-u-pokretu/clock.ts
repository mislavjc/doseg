import { addDays } from "@/app/linije/service-day"
import { currentNow } from "@/app/linije/departures"
import type { Now } from "@/app/linije/departures"

/**
 * The map's own clock. It is the real one until someone moves it or changes
 * its pace.
 */

export const PACES = [0, 1, 20, 120] as const
export type Pace = (typeof PACES)[number]

const MINUTE_MS = 60_000
const DAY = 24 * 60
/** The bar runs from 3:00 to 3:00, like a day of tram service. */
export const DAY_STARTS = 3 * 60

export class MapClock {
  live = true
  pace: Pace = 1
  private at = 0
  private since = 0

  now(): number {
    return this.live
      ? Date.now()
      : this.at + (performance.now() - this.since) * this.pace
  }

  set(time: number) {
    this.at = time
    this.since = performance.now()
    this.live = false
  }

  setPace(pace: Pace) {
    this.set(this.now())
    this.pace = pace
  }

  goLive() {
    this.live = true
    this.pace = 1
  }
}

export interface ServiceMoment {
  now: Now
  /** The service day the bar shows, and the minute on it (180 to 1619). */
  date: string
  minute: number
}

export function serviceMoment(time: number): ServiceMoment {
  const now = currentNow(new Date(time))
  return now.minute < DAY_STARTS
    ? { now, date: addDays(now.date, -1), minute: now.minute + DAY }
    : { now, date: now.date, minute: now.minute }
}

/** The moment `minutes` later on the same bar. */
export function shifted(time: number, minutes: number): number {
  return Math.floor(time / MINUTE_MS) * MINUTE_MS + minutes * MINUTE_MS
}
