"use client"

import { IconCrossMedium } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconCrossMedium"
import Link from "next/link"
import { useMemo } from "react"
import type { ReactNode } from "react"

import { plural } from "@/app/linije/copy"
import { hhmm, nextDepartures } from "@/app/linije/departures"
import type { Now } from "@/app/linije/departures"
import { EndsNote, NextTimes, shownEnds } from "@/app/linije/next-times"
import { atStop } from "@/app/linije/stop-choice"
import { boardingLabel, stopBoard } from "@/app/linije/stop-times"
import type { LineCalls } from "@/app/linije/stop-times"

import { isLight } from "./labels"
import type { Timetable } from "./trips"

/** What a tapped stop or line has to say, at the moment the map shows. */

function LineChip({ broj, colour }: { broj: string; colour: string }) {
  return (
    <span
      className={`flex h-6 min-w-8 shrink-0 items-center justify-center font-mono text-label font-bold ${isLight(colour) ? "text-ink" : "text-ground"}`}
      style={{ background: colour }}
    >
      {broj}
    </span>
  )
}

function Frame({
  title,
  chip,
  note,
  onClose,
  children,
}: {
  title: string
  chip?: ReactNode
  note: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className="flex max-h-[38svh] flex-col bg-ground shadow-panel md:max-h-[52svh]"
    >
      <div className="flex items-start gap-3 pt-3 pl-4">
        {chip}
        <div className="min-w-0 flex-1">
          <h2 className="font-heros text-head font-bold text-ink">{title}</h2>
          <p className="font-mono text-label text-ink-muted">{note}</p>
        </div>
        <button
          type="button"
          aria-label="zatvori"
          onClick={onClose}
          className="-mt-3 flex size-11 shrink-0 items-center justify-center text-ink-muted hover:text-ink"
        >
          <IconCrossMedium size={18} />
        </button>
      </div>
      <div className="[touch-action:pan-y] overflow-y-auto overscroll-contain px-4 pt-2 pb-3">
        {children}
      </div>
    </section>
  )
}

const whenNote = (now: Now, live: boolean) =>
  live ? "sljedeći polasci" : `polasci od ${hhmm(now.minute)}`

/** Next departures of one line from one stop, a row per direction. */
function Departures({
  line,
  stop,
  now,
  from,
}: {
  line: LineCalls
  stop: string
  now: Now
  /** Only this direction. */
  from?: number
}) {
  const board = useMemo(() => stopBoard(line, stop), [line, stop])
  const rows = board
    ? board.boardings.flatMap((boarding, i) =>
        from === undefined || boarding.dir === from
          ? [
              {
                label: boardingLabel(line, boarding),
                answer: nextDepartures(board.schedule, i, now),
              },
            ]
          : []
      )
    : []
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {rows.map(({ label, answer }) => (
        <div key={label}>
          <p className="font-heros text-body text-ink-2">{label}</p>
          <NextTimes now={now} answer={answer} />
        </div>
      ))}
      <EndsNote ends={rows.flatMap(({ answer }) => shownEnds(answer))} />
    </div>
  )
}

export function StopDetails({
  stop,
  name,
  lines,
  timetable,
  colours,
  now,
  live,
  onClose,
}: {
  stop: string
  name: string
  lines: Array<string>
  timetable: Timetable
  colours: Record<string, string>
  now: Now
  live: boolean
  onClose: () => void
}) {
  return (
    <Frame title={name} note={whenNote(now, live)} onClose={onClose}>
      <ul>
        {lines.map((broj) => (
          <li
            key={broj}
            className="flex gap-3 border-t border-hairline py-2.5 first:border-t-0"
          >
            <Link
              href={atStop(broj, stop)}
              prefetch={false}
              aria-label={`linija ${broj}, cijeli vozni red`}
              className="-m-2.5 self-start p-2.5"
            >
              <LineChip broj={broj} colour={colours[broj]} />
            </Link>
            <Departures line={timetable[broj]} stop={stop} now={now} />
          </li>
        ))}
      </ul>
    </Frame>
  )
}

export function LineDetails({
  broj,
  line,
  trams,
  colour,
  now,
  live,
  onClose,
}: {
  broj: string
  line: LineCalls
  trams: number
  colour: string
  now: Now
  live: boolean
  onClose: () => void
}) {
  return (
    <Frame
      title={line.directions
        .map(({ headsign }) => headsign)
        .toReversed()
        .join(" - ")}
      chip={<LineChip broj={broj} colour={colour} />}
      note={`${trams} ${plural(trams, "tramvaj", "tramvaja", "tramvaja")} na pruzi, ${whenNote(now, live)}`}
      onClose={onClose}
    >
      {[0, 1].map((dir) => (
        <div key={dir} className="flex border-t border-hairline py-2.5">
          <Departures
            line={line}
            stop={line.directions[1 - dir].end}
            now={now}
            from={dir}
          />
        </div>
      ))}
      <Link
        href={`/linije/${broj}`}
        prefetch={false}
        className="flex h-11 items-center font-heros text-body text-zg-blue hover:text-navy"
      >
        Sve stanice i vozni red linije {broj}
      </Link>
    </Frame>
  )
}
