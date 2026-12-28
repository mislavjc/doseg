import type { ReactNode } from "react"

import {
  currentNow,
  hhmm,
  serviceDateAt,
  TIME_ZONE,
  upcomingDepartures,
} from "./departures"
import type { Now } from "./departures"
import { EndsNote, NextTimes } from "./next-times"
import { serviceDayNote, suspensionOf } from "./service-day"
import type { LineSchedule } from "./service-day"
import { boardingLabel, shortenedAt } from "./stop-times"
import type { LineCalls, StopBoard } from "./stop-times"
import { SuspensionNote } from "./suspension-note"

/**
 * Next departures from the rider's stop, or from each terminal until they pick
 * one: the first thing under the line title (Paper "Linija 109 · moja
 * stanica"). Without a clock the rows hold placeholder chips of the same
 * height. Without JS there is no "next", so the rows go and the link to the
 * timetable stays. No hooks here or below: React and EarlyDepartures both
 * render these components.
 */

const WEEKDAY = new Intl.DateTimeFormat("hr-HR", {
  weekday: "long",
  timeZone: TIME_ZONE,
})

function DepartureRow({
  label,
  now,
  schedule,
  dir,
  instead,
}: {
  label: string
  now: Now | null
  schedule: LineSchedule
  dir: number
  /** Shown in place of times on a shortened line. */
  instead?: string
}) {
  const up = now && upcomingDepartures(schedule, dir, now)
  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-b border-hairline-strong py-3">
      <p className="font-mono text-label text-ink-faint">{label}</p>
      {instead === undefined ? (
        <NextTimes now={now} up={up} />
      ) : (
        <p className="h-6 font-heros text-body text-ink-muted">{instead}</p>
      )}
      <EndsNote ends={Object.values(up?.ends ?? {})} />
    </div>
  )
}

/** Departures from the rider's stop, and what the line does here in the
 *  directions they cannot board. */
function StopRows({
  line,
  board,
  now,
  unserved,
}: {
  line: LineCalls
  board: StopBoard
  now: Now | null
  unserved?: Array<string>
}) {
  return line.directions.map(({ headsign }, dir) =>
    board.service[dir] === "boards" ? (
      board.boardings.map((boarding, i) =>
        boarding.dir === dir ? (
          <DepartureRow
            key={`${headsign}-${boarding.next}`}
            label={boardingLabel(line, boarding)}
            now={now}
            schedule={board.schedule}
            dir={i}
            instead={unserved && shortenedAt(line, unserved, dir, board.stop)}
          />
        ) : null
      )
    ) : (
      <div
        key={headsign}
        className="flex flex-col gap-1.5 border-b border-hairline-strong py-3"
      >
        <p className="font-mono text-label text-ink-faint">smjer {headsign}</p>
        <p className="font-heros text-body text-ink-muted">
          {board.service[dir] === "ends"
            ? "ovdje je zadnja stanica"
            : "ne staje na ovoj stanici"}
        </p>
      </div>
    )
  )
}

export function NextDepartures({
  schedule,
  terminals,
  line,
  board,
  clock,
  picker,
}: {
  schedule: LineSchedule
  /** Departure terminal display name per direction. */
  terminals: Array<string>
  line: LineCalls
  board: StopBoard | null
  clock: Date | null
  picker: ReactNode
}) {
  const now = clock ? currentNow(clock) : null
  const date = now && serviceDateAt(schedule, now)
  const suspension = suspensionOf(schedule, date)
  const unserved = suspension?.partial?.unserved
  const note =
    now && date !== null && !suspension
      ? serviceDayNote(schedule, date, now.date)
      : null
  return (
    <div>
      <div className="flex justify-between border-b border-ink pb-2.5">
        <h2 className="font-mono text-label text-zg-blue">
          sljedeći polasci po voznom redu
        </h2>
        {clock && now && (
          <time
            dateTime={clock.toISOString()}
            className="font-mono text-label text-ink-faint tabular-nums"
          >
            {WEEKDAY.format(clock)} {hhmm(now.minute)}
          </time>
        )}
      </div>
      {suspension && date !== null && (
        <div className="border-b border-hairline-strong py-3">
          <SuspensionNote suspension={suspension} date={date} />
        </div>
      )}
      {picker}
      <div className="sm:grid sm:grid-cols-2 sm:gap-x-6 noscript:hidden">
        {board ? (
          <StopRows line={line} board={board} now={now} unserved={unserved} />
        ) : (
          terminals.map((t, i) => (
            <DepartureRow
              key={t}
              label={`s terminala ${t}`}
              now={now}
              schedule={schedule}
              dir={i}
              instead={unserved && shortenedAt(line, unserved, i, t)}
            />
          ))
        )}
      </div>
      {note && <p className="mt-3 font-heros text-body text-ink-2">{note}</p>}
      <a
        href="#vozni-red"
        className="mt-1 inline-flex h-11 items-center font-mono text-label text-zg-blue transition-colors hover:text-navy"
      >
        cijeli vozni red
      </a>
    </div>
  )
}
