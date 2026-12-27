"use client"

import { cn } from "@/lib/utils"

import {
  currentNow,
  hhmm,
  serviceDateAt,
  TIME_ZONE,
  upcomingDepartures,
  whenLabel,
} from "./departures"
import type { Now } from "./departures"
import { serviceDayNote } from "./service-day"
import type { LineSchedule } from "./service-day"
import { useClock } from "./use-clock"

/**
 * Next departures from each terminal, the first thing under the line title
 * (Paper "Linije · sljedeći polasci prvi"). The server cannot know the time,
 * so it renders the same rows with placeholder chips; after hydration they
 * fill in without changing height (every row is one fixed-height line).
 */

const WEEKDAY = new Intl.DateTimeFormat("hr-HR", {
  weekday: "long",
  timeZone: TIME_ZONE,
})

function TerminalRow({
  terminal,
  dir,
  schedule,
  now,
}: {
  terminal: string
  dir: number
  schedule: LineSchedule
  now: Now | null
}) {
  const up = now ? upcomingDepartures(schedule, dir, now) : null
  const showTime = (t: number) =>
    `${hhmm(t)}${up?.depotTimes?.includes(t) ? "S" : ""}`
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 border-b border-hairline-strong py-3">
      <p className="font-mono text-label text-ink-faint">
        s terminala {terminal}
      </p>
      <p className="flex h-6 items-center gap-3 whitespace-nowrap">
        <span
          className={cn(
            "px-1.5 font-mono text-body font-bold tabular-nums",
            up ? "bg-zg-blue text-white" : "bg-surface text-ink-ghost"
          )}
        >
          {up ? showTime(up.times[0]) : "--:--"}
        </span>
        {now && up && (
          <>
            <span className="font-heros text-body text-ink-2">
              {whenLabel(now, up)}
            </span>
            <span className="min-w-0 truncate pl-1 font-mono text-label text-ink-muted tabular-nums">
              {up.times
                .slice(1)
                .map((t) => showTime(t))
                .join("  ")}
            </span>
          </>
        )}
        {now && !up && (
          <span className="font-heros text-body text-ink-muted">
            nema polazaka
          </span>
        )}
      </p>
    </div>
  )
}

export function SljedeciPolasci({
  schedule,
  terminals,
}: {
  schedule: LineSchedule
  /** Departure terminal display name per direction. */
  terminals: Array<string>
}) {
  const clock = useClock()
  const now = clock ? currentNow(clock) : null
  const note =
    now && serviceDayNote(schedule, serviceDateAt(schedule, now), now.date)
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
      <div className="flex flex-col sm:flex-row sm:gap-6">
        {terminals.map((t, i) => (
          <TerminalRow
            key={t}
            terminal={t}
            dir={i}
            schedule={schedule}
            now={now}
          />
        ))}
      </div>
      {note && <p className="mt-3 font-heros text-body text-ink-2">{note}</p>}
      <a
        href="#vozni-red"
        className="mt-3 inline-block font-mono text-label text-zg-blue transition-colors hover:text-navy"
      >
        cijeli vozni red
      </a>
    </div>
  )
}
