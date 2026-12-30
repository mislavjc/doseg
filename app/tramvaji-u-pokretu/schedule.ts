import { useEffect, useState } from "react"

import { addDays } from "@/app/linije/service-day"
import { responseJson } from "@/lib/json"

import { serviceMoment } from "./clock"
import type { TramLight } from "./view"
import { DAY, tramsAt, tripsOn } from "./trips"
import type { StopPlaces, Timetable, Trip } from "./trips"

const MINUTE_MS = 60_000
/** Trips of the day before can still be out until this minute. */
const LAST_NIGHT = 4 * 60

export type Service =
  | { kind: "loading" }
  | { kind: "running"; trams: number }
  /** No day tram is out; the next one starts then. */
  | { kind: "none"; next: { date: string; minute: number } }
  | { kind: "unknown" }

/** Trips by service day, decoded when a day is first needed. */
export class Schedule {
  private days = new Map<string, Array<Trip>>()
  private moment = { stamp: -1, ...serviceMoment(0) }

  constructor(
    private places: StopPlaces,
    private timetable: Timetable | null
  ) {}

  private on(date: string): Array<Trip> {
    if (!this.timetable) {
      return []
    }
    const known = this.days.get(date)
    if (known) {
      return known
    }
    const trips = tripsOn(this.timetable, this.places, date)
    this.days.set(date, trips)
    return trips
  }

  tramsAt(time: number): Array<TramLight> {
    const stamp = Math.floor(time / MINUTE_MS)
    if (stamp !== this.moment.stamp) {
      this.moment = { ...serviceMoment(time), stamp }
    }
    const { now } = this.moment
    const at = now.minute + (time % MINUTE_MS) / MINUTE_MS
    const trams = tramsAt(this.on(now.date), at)
    return now.minute < LAST_NIGHT
      ? [...tramsAt(this.on(addDays(now.date, -1)), at + DAY), ...trams]
      : trams
  }

  /** Lines with a tram on service day `date`. */
  running(date: string): ReadonlySet<string> {
    return new Set(this.on(date).map(({ broj }) => broj))
  }

  /** What the map can say about a moment. */
  service(time: number): Service {
    if (!this.timetable) {
      return { kind: "loading" }
    }
    const trams = this.tramsAt(time).length
    if (trams > 0) {
      return { kind: "running", trams }
    }
    const { now } = serviceMoment(time)
    const today = this.on(now.date).find(({ times }) => times[0] >= now.minute)
    const date = today ? now.date : addDays(now.date, 1)
    const next = today ?? this.on(date).at(0)
    return next
      ? { kind: "none", next: { date, minute: next.times[0] } }
      : { kind: "unknown" }
  }
}

/** The timetable comes after the map is on screen; until it does, and again
 *  after a failure, the map simply has no trams. */
export function useTimetable(): Timetable | null {
  const [timetable, setTimetable] = useState<Timetable | null>(null)
  useEffect(() => {
    const gone = new AbortController()
    let retry: ReturnType<typeof setTimeout> | undefined
    const load = async (wait: number) => {
      try {
        const answer = await fetch("/tramvaji-u-pokretu/vozni-red", {
          signal: gone.signal,
        })
        if (!answer.ok) {
          throw new Error(`timetable ${answer.status}`)
        }
        setTimetable(await responseJson<Timetable>(answer))
      } catch {
        if (!gone.signal.aborted) {
          retry = setTimeout(() => void load(Math.min(30_000, wait * 2)), wait)
        }
      }
    }
    void load(1000)
    return () => {
      gone.abort()
      clearTimeout(retry)
    }
  }, [])
  return timetable
}
