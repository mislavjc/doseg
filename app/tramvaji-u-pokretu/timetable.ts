import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { suspensionsOf } from "@/lib/suspensions"

import type { Timetable } from "./trips"

/** Every scheduled call of the day trams, as the line pages know it. */
export function loadTimetable(): Timetable {
  const index = loadLineIndex()
  return Object.fromEntries(
    index.lines
      .filter(({ mode, isNight }) => mode === "tram" && !isNight)
      .flatMap(({ broj }) => {
        const data = loadLineData(broj)
        const suspensions = suspensionsOf(broj)
        return data
          ? [
              [
                broj,
                {
                  stopTimes: data.stopTimes,
                  directions: data.directions.map(({ headsign, stops }) => ({
                    headsign,
                    end: stops[stops.length - 1].name,
                  })),
                  feedDates: index.feedDates,
                  serviceDates: index.serviceDates,
                  published: index.generatedAt.slice(0, 10),
                  ...(suspensions.length > 0 && { suspensions }),
                },
              ],
            ]
          : []
      })
  )
}
