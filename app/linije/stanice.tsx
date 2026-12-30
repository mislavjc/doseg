"use client"

import Link from "next/link"
import { useState } from "react"
import type { KeyboardEvent, MouseEvent, ReactNode } from "react"
import { cn } from "@/lib/utils"

import type { LineStop } from "@/lib/generated/LineStop"
import { noticeOn, passesBy, suspensionOn } from "@/lib/suspension-rules"

import { currentNow, nextDepartures, serviceDateAt } from "./departures"
import { useMyStop } from "./my-stop"
import { EndsNote, NextTimes, shownEnds } from "./next-times"
import { shortSchedule, suspensionOf } from "./service-day"
import { ordinaryCopy } from "./ordinary-copy"
import { SmjerToggle } from "./smjer-toggle"
import { canPickStop } from "./stop-choice"
import {
  boardingAt,
  boardingLabel,
  missedNote,
  shortenedAt,
  shortLabel,
} from "./stop-times"
import { suspendedLabel } from "./suspension-note"

/**
 * Stop lists per direction (Paper "Linija 109 · moja stanica", odabir), and the
 * picker for the rider's stop: tapping a row shows its next departures in place
 * and at the top of the page. Desktop shows both directions side by side;
 * mobile collapses to one column with a smjer toggle.
 * Rows form fixed lanes: 40px offset · 32px rail · name with transfers below.
 * A tram is named where the connection FIRST appears along the route: one that
 * runs parallel for ten stops is named once, not ten times.
 */

export interface ListedDirection {
  headsign: string
  stops: Array<Pick<LineStop, "name" | "offsetMin" | "tramInterchange">>
}

/** Next departures at one boarding of the picked stop. */
function Departures({ boarding }: { boarding: number }) {
  const { line, board, clock } = useMyStop()
  const now = clock && currentNow(clock)
  const answer = now && board && nextDepartures(board.schedule, boarding, now)
  const date = now && board && serviceDateAt(board.schedule, now)
  const suspension = board ? suspensionOf(board.schedule, date) : undefined
  const notice = noticeOn(line.suspensions ?? [], date)
  if (board && notice) {
    const { end } = line.directions[board.boardings[boarding].dir]
    if (passesBy(notice, board.stop, end)) {
      return (
        <p className="font-heros text-body text-ink-muted">
          privremeno ne staje ovdje
        </p>
      )
    }
    if (notice.notice?.interval !== undefined) {
      return (
        <p className="font-heros text-body text-ink-muted">
          {notice.notice.interval}
        </p>
      )
    }
  }
  if (board && suspension?.partial) {
    const at = shortenedAt(
      line,
      { ...suspension, partial: suspension.partial },
      board.boardings[boarding].dir,
      board.stop
    )
    return typeof at === "string" ? (
      <p className="font-heros text-body text-ink-muted">{at}</p>
    ) : (
      <>
        <p className="pb-1.5 font-mono text-label text-ink-muted">
          {shortLabel(at.timetable, at.end)}
        </p>
        <NextTimes
          now={now}
          answer={
            now &&
            nextDepartures(
              shortSchedule(at.timetable, board.schedule, suspension),
              at.end,
              now
            )
          }
        />
      </>
    )
  }
  return (
    <>
      {suspension && date !== null && (
        <p className="pb-1.5 font-mono text-label text-ink-muted">
          {suspendedLabel(suspension, date)}
        </p>
      )}
      <NextTimes now={now} answer={answer} />
      <EndsNote ends={shownEnds(answer)} />
    </>
  )
}

/**
 * The stop's name. Without JS, and when opened in a new tab, it leads to the
 * stop's own page; a plain tap picks the stop instead.
 */
function StopButton({
  name,
  slug,
  children,
}: {
  name: string
  slug?: string
  children: ReactNode
}) {
  const { line, stop, choose, clock } = useMyStop()
  const canPick = clock !== null && canPickStop(line)
  const toggle = (target: Element) => {
    choose(stop === name ? null : name)
    // The times open below the name: keep them on screen at its lower edge.
    const row = target.closest("li")
    requestAnimationFrame(() => row?.scrollIntoView({ block: "nearest" }))
  }
  const className =
    "flex min-h-11 w-full flex-col items-start py-3 text-left text-ink transition-colors hover:text-zg-blue"
  if (!slug) {
    return (
      <button
        type="button"
        disabled={!canPick}
        aria-pressed={stop === name}
        onClick={(e) => toggle(e.currentTarget)}
        className={className}
      >
        {children}
      </button>
    )
  }
  return (
    <Link
      href={`/stanice/${slug}`}
      prefetch={false}
      className={className}
      {...(canPick && { role: "button", "aria-pressed": stop === name })}
      onClick={(e: MouseEvent) => {
        if (canPick && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          e.preventDefault()
          toggle(e.currentTarget)
        }
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (canPick && e.key === " ") {
          e.preventDefault()
          toggle(e.currentTarget)
        }
      }}
    >
      {children}
    </Link>
  )
}

function StopPageLink({ slug }: { slug?: string }) {
  return slug ? (
    <Link
      href={`/stanice/${slug}`}
      prefetch={false}
      className="inline-flex h-11 items-center font-mono text-label text-zg-blue transition-colors hover:text-navy"
    >
      sve linije na ovoj stanici
    </Link>
  ) : null
}

function StopRow({
  stop,
  transfers,
  isFirst,
  isLast,
  slug,
  boarding,
  note,
}: {
  stop: ListedDirection["stops"][number]
  transfers?: string
  isFirst: boolean
  isLast: boolean
  slug?: string
  /** Which boarding of the picked stop this row is; undefined on other rows. */
  boarding?: number
  note?: string
}) {
  const { line } = useMyStop()
  const picked = boarding !== undefined
  const solid = isFirst || isLast || picked
  return (
    <li className={cn("flex", picked && "bg-blue-wash")}>
      <span className="w-10 shrink-0 pt-3 text-right font-mono text-body leading-5 text-ink-faint">
        <span className={ordinaryCopy("route", line.suspensions)}>
          {stop.offsetMin}&apos;
        </span>
      </span>
      <span className="relative w-8 shrink-0" aria-hidden>
        <span
          className={cn(
            "absolute left-3.5 w-1 bg-zg-blue",
            isFirst
              ? "top-[22px] bottom-0"
              : isLast
                ? "top-0 h-[22px]"
                : "inset-y-0"
          )}
        />
        <span
          className={cn(
            "absolute rounded-full",
            solid
              ? "top-[15px] left-[9px] size-3.5 bg-zg-blue"
              : "top-[17px] left-[11px] size-2.5 border-[3px] border-zg-blue bg-white"
          )}
        />
      </span>
      <div className="min-w-0 flex-1 pr-3 pl-3">
        <StopButton name={stop.name} slug={slug}>
          <span
            className={cn(
              "font-heros text-body leading-5",
              solid && "font-bold",
              picked && "text-zg-blue"
            )}
          >
            {stop.name}
          </span>
          {transfers && (
            <span className="font-mono text-label text-ink-muted">
              {transfers}
            </span>
          )}
        </StopButton>
        {note && <p className="pb-3 font-heros text-body text-ink-2">{note}</p>}
        {picked && (
          <>
            {boarding === -1 ? (
              <p className="font-heros text-body text-ink-muted">
                ovdje je zadnja stanica
              </p>
            ) : (
              <Departures boarding={boarding} />
            )}
            <StopPageLink slug={slug} />
          </>
        )}
      </div>
    </li>
  )
}

function DirectionColumn({
  direction,
  dir,
  terminalChip,
  className,
  stopSlugs,
}: {
  direction: ListedDirection
  dir: number
  terminalChip?: string
  className?: string
  stopSlugs: Record<string, string>
}) {
  const { line, stop: picked, board, clock } = useMyStop()
  const date = clock && currentNow(clock).date
  const suspension = suspensionOn(line.suspensions ?? [], date)
  const notice = noticeOn(line.suspensions ?? [], date)
  const { stops } = direction
  const { end } = line.directions[dir]
  const total = stops.at(-1)?.offsetMin ?? 0
  const transfers = stops.map(({ name, tramInterchange }, i) => {
    const skipping = suspension ?? notice
    if (skipping && date !== null && passesBy(skipping, name, end)) {
      return name === picked
        ? undefined
        : suspendedLabel(skipping, date, name, end)
    }
    const trams = tramInterchange.filter(
      (t) => !stops[i - 1]?.tramInterchange.includes(t)
    )
    return trams.length > 0
      ? `tram ${trams.join(" · ")}`
      : i === stops.length - 1
        ? terminalChip
        : undefined
  })
  return (
    <div className={cn("min-w-0 flex-1", className)}>
      <p className="flex flex-wrap items-center gap-x-2 pb-3">
        <span className="font-mono text-body leading-6 text-zg-blue">
          smjer {direction.headsign}
        </span>
        <span
          className={cn(
            "font-mono text-body leading-6 text-ink-faint",
            ordinaryCopy("route", line.suspensions)
          )}
        >
          · {total} min ukupno
        </span>
      </p>
      <ul>
        {stops.map((stop, i) => (
          <StopRow
            // oxlint-disable-next-line react/no-array-index-key -- stop names repeat on loop lines; position in the ordered route is the identity
            key={`${stop.name}-${i}`}
            stop={stop}
            transfers={transfers[i]}
            isFirst={i === 0}
            isLast={i === stops.length - 1}
            slug={stopSlugs[stop.name]}
            note={missedNote(line, stop.name, end)}
            boarding={
              board && picked === stop.name
                ? boardingAt(board, dir, stops, i)
                : undefined
            }
          />
        ))}
      </ul>
    </div>
  )
}

/** Stops that only short, depot and diverted trips call at. */
function ExtraStops({ stopSlugs }: { stopSlugs: Record<string, string> }) {
  const { line, stop, board } = useMyStop()
  const { extraStops } = line.stopTimes
  if (extraStops.length === 0) {
    return null
  }
  return (
    <details className="pt-4">
      <summary className="flex min-h-11 cursor-pointer items-center font-mono text-label text-zg-blue transition-colors hover:text-navy">
        stanice na kojima staju samo neke vožnje ({extraStops.length})
      </summary>
      <ul className="sm:columns-2 sm:gap-[60px]">
        {extraStops.map(({ name }) => (
          <li
            key={name}
            className={cn(
              "break-inside-avoid px-3",
              name === stop && "bg-blue-wash"
            )}
          >
            <StopButton name={name} slug={stopSlugs[name]}>
              <span
                className={cn(
                  "font-heros text-body leading-5",
                  name === stop && "font-bold text-zg-blue"
                )}
              >
                {name}
              </span>
            </StopButton>
            {board && name === stop && (
              <>
                {board.boardings.map((boarding, i) => (
                  <div
                    key={boardingLabel(line, boarding)}
                    className="flex flex-col gap-1.5 pb-3"
                  >
                    <p className="font-mono text-label text-ink-faint">
                      {boardingLabel(line, boarding)}
                    </p>
                    <Departures boarding={i} />
                  </div>
                ))}
                <StopPageLink slug={stopSlugs[name]} />
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function Stanice({
  directions,
  terminalChips,
  stopSlugs,
}: {
  directions: Array<ListedDirection>
  /** Fallback transfers per direction's end terminal (e.g. "bus 220 · 221"). */
  terminalChips: Array<string | undefined>
  /** Stop name → /stanice/[slug] for names unique in the stop index. */
  stopSlugs: Record<string, string>
}) {
  const [active, setActive] = useState(0)

  return (
    <div>
      {directions.length > 1 && (
        <div className="pb-5">
          <SmjerToggle
            labels={directions.map((d) => `smjer ${d.headsign}`)}
            active={active}
            onSelect={setActive}
          />
        </div>
      )}

      <div className="flex flex-col gap-10 sm:flex-row sm:gap-[60px]">
        {directions.map((d, i) => (
          <DirectionColumn
            key={d.headsign}
            direction={d}
            dir={i}
            terminalChip={terminalChips[i]}
            className={cn(i !== active && "hidden sm:block")}
            stopSlugs={stopSlugs}
          />
        ))}
      </div>
      <ExtraStops stopSlugs={stopSlugs} />
    </div>
  )
}
