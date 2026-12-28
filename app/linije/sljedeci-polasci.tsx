"use client"

import { EarlyDepartures } from "./early-departures"
import { useMyStop } from "./my-stop"
import type { Place } from "./nearest-stop"
import { NextDepartures } from "./next-departures"
import type { LineSchedule } from "./service-day"
import { StopPicker } from "./stop-picker"

/** The next departures. The server cannot know the time, so an inline script
 *  shows them first and React takes over once it has a clock. */
export function SljedeciPolasci({
  broj,
  schedule,
  terminals,
  places,
}: {
  broj: string
  schedule: LineSchedule
  terminals: Array<string>
  places: Array<Place>
}) {
  const { line, board, clock } = useMyStop()
  return (
    <div>
      {clock === null && (
        <EarlyDepartures data={{ broj, line, schedule, terminals }} />
      )}
      <div className="peer-not-empty:hidden">
        <NextDepartures
          schedule={schedule}
          terminals={terminals}
          line={line}
          board={board}
          clock={clock}
          picker={<StopPicker places={places} />}
        />
      </div>
    </div>
  )
}
