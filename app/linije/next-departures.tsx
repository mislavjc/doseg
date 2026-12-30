import type { ReactNode } from "react"

import { intervalOn, noticeOn, passesBy } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"

import {
  currentNow,
  hhmm,
  nextDepartures,
  serviceDateAt,
  TIME_ZONE,
} from "./departures"
import type { Now } from "./departures"
import { EndsNote, NextTimes, shownEnds } from "./next-times"
import {
  runs,
  serviceDayNote,
  shortSchedule,
  suspensionOf,
  tableKeyOn,
  tableRows,
} from "./service-day"
import type { LineSchedule } from "./service-day"
import {
  boardingLabel,
  missedNote,
  shortenedAt,
  shortLabel,
} from "./stop-times"
import type { LineCalls, StopBoard } from "./stop-times"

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
  note,
}: {
  label: string
  now: Now | null
  schedule: LineSchedule
  dir: number
  note?: string
}) {
  const interval =
    now && intervalOn(schedule.suspensions, serviceDateAt(schedule, now))
  if (interval) {
    return <SentenceRow label={label}>{interval}</SentenceRow>
  }
  const answer = now && nextDepartures(schedule, dir, now)
  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-b border-hairline-strong py-3">
      <p className="font-mono text-label text-ink-faint">{label}</p>
      <NextTimes now={now} answer={answer} />
      <EndsNote ends={shownEnds(answer)} />
      {note && <p className="font-heros text-body text-ink-2">{note}</p>}
    </div>
  )
}

function SentenceRow({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex flex-col gap-1.5 border-b border-hairline-strong py-3">
      <p className="font-mono text-label text-ink-faint">{label}</p>
      <p className="font-heros text-body text-ink-muted">{children}</p>
    </div>
  )
}

/** One direction at the rider's stop on a shortened line. */
function ShortRow({
  line,
  board,
  now,
  dir,
  suspension,
}: {
  line: LineCalls
  board: StopBoard
  now: Now | null
  dir: number
  suspension: Parameters<typeof shortenedAt>[1]
}) {
  const at = shortenedAt(line, suspension, dir, board.stop)
  return typeof at === "string" ? (
    <SentenceRow label={`smjer ${line.directions[dir].headsign}`}>
      {at}
    </SentenceRow>
  ) : (
    <DepartureRow
      label={shortLabel(at.timetable, at.end)}
      now={now}
      schedule={shortSchedule(at.timetable, board.schedule, suspension)}
      dir={at.end}
    />
  )
}

/** Departures from the rider's stop, and what the line does here in the
 *  directions they cannot board. */
function StopRows({
  line,
  board,
  now,
  suspension,
  notice,
}: {
  line: LineCalls
  board: StopBoard
  now: Now | null
  suspension?: Suspension
  notice?: Suspension
}) {
  return line.directions.map(({ headsign, end }, dir) =>
    notice &&
    board.service[dir] !== "skips" &&
    passesBy(notice, board.stop, end) ? (
      <SentenceRow key={headsign} label={`smjer ${headsign}`}>
        privremeno ne staje ovdje
      </SentenceRow>
    ) : suspension?.partial && board.service[dir] === "boards" ? (
      <ShortRow
        key={headsign}
        line={line}
        board={board}
        now={now}
        dir={dir}
        suspension={{ ...suspension, partial: suspension.partial }}
      />
    ) : board.service[dir] === "boards" ? (
      board.boardings.map((boarding, i) =>
        boarding.dir === dir ? (
          <DepartureRow
            key={`${headsign}-${boarding.next}`}
            label={boardingLabel(line, boarding)}
            now={now}
            schedule={board.schedule}
            dir={i}
            note={missedNote(line, board.stop, end)}
          />
        ) : null
      )
    ) : (
      <SentenceRow key={headsign} label={`smjer ${headsign}`}>
        {board.service[dir] === "ends"
          ? "ovdje je zadnja stanica"
          : "ne staje na ovoj stanici"}
      </SentenceRow>
    )
  )
}

/** What is unusual about the timetable of a day, unless ZET's own words above
 *  the departures already say it. */
function dayNote(schedule: LineSchedule, date: string, today: string) {
  const suspension = suspensionOf(schedule, date)
  if (suspension) {
    const sheet = suspension.partial?.timetables[0]
    return sheet
      ? serviceDayNote(shortSchedule(sheet, schedule, suspension), date, today)
      : null
  }
  const notice = noticeOn(schedule.suspensions ?? [], date)?.notice
  const idle = !runs(tableRows(schedule, tableKeyOn(schedule, date)))
  return notice?.interval !== undefined ||
    (idle && notice?.standIn !== undefined)
    ? null
    : serviceDayNote(schedule, date, today)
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
  const partial = suspension?.partial
  const notice = noticeOn(schedule.suspensions ?? [], date)
  const note = now && date !== null ? dayNote(schedule, date, now.date) : null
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
      {picker}
      <div className="sm:grid sm:grid-cols-2 sm:gap-x-6 noscript:hidden">
        {board ? (
          <StopRows
            line={line}
            board={board}
            now={now}
            suspension={suspension}
            notice={notice}
          />
        ) : suspension && partial ? (
          partial.timetables.flatMap((timetable) =>
            timetable.ends.map(({ name }, i) => (
              <DepartureRow
                key={`${timetable.broj} ${name}`}
                label={`${timetable.broj} · s terminala ${name}`}
                now={now}
                schedule={shortSchedule(timetable, schedule, suspension)}
                dir={i}
              />
            ))
          )
        ) : (
          terminals.map((t, i) => (
            <DepartureRow
              key={t}
              label={`s terminala ${t}`}
              now={now}
              schedule={schedule}
              dir={i}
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
