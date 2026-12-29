import { useEffect, useState } from "react"

import { addDays } from "@/app/linije/service-day"
import { responseJson } from "@/lib/json"

import { DAY_STARTS, serviceMoment } from "./clock"
import type { TramLight } from "./renderer"
import { activity, DAY, tramsAt, tripsOn } from "./trips"
import type { StopPlaces, Timetable, Trip } from "./trips"

const MINUTE_MS = 60_000
/** Trips of the day before can still be out until this minute. */
const LAST_NIGHT = 4 * 60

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

  /** Trams under way through service day `date`, every ten minutes. */
  curve(date: string): Array<number> {
    return this.timetable
      ? activity(this.on(date), DAY_STARTS, DAY_STARTS + DAY, 10)
      : []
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
