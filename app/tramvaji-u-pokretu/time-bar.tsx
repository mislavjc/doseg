"use client"

import { IconPause } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconPause"
import { clsx } from "clsx"

import { plural } from "@/app/linije/copy"
import { hhmm } from "@/app/linije/departures"
import { dayMonth } from "@/app/linije/service-day"

import { DAY_STARTS, PACES } from "./clock"
import type { Pace, ServiceMoment } from "./clock"

const DAY = 24 * 60
const HOURS = [6, 12, 18, 24]

/** The day as a hill of trams under way, with the moment shown on it. */
function DayCurve({
  counts,
  moment,
  onChange,
}: {
  counts: Array<number>
  /** Null until the page is running. */
  moment: ServiceMoment | null
  onChange: (minute: number) => void
}) {
  const top = Math.max(1, ...counts)
  const line = counts
    .map((n, i) => `L${i} ${(100 - (n / top) * 100).toFixed(1)}`)
    .join("")
  const minute = moment?.minute ?? DAY_STARTS
  const at = (minute - DAY_STARTS) / DAY
  return (
    <div className="relative h-11 touch-none has-focus-visible:outline-2 has-focus-visible:outline-zg-blue">
      <svg
        aria-hidden
        className="absolute inset-0 size-full"
        preserveAspectRatio="none"
        viewBox="0 0 144 100"
      >
        <path className="fill-track" d={`M0 100${line}L144 100Z`} />
        <path
          className="fill-ink-ghost"
          d={`M0 100${line}L144 100Z`}
          style={{ clipPath: `inset(0 ${(1 - at) * 100}% 0 0)` }}
        />
      </svg>
      {HOURS.map((hour) => (
        <span
          key={hour}
          aria-hidden
          className="absolute -bottom-4 -translate-x-1/2 font-mono text-label text-ink-faint"
          style={{ left: `${((hour * 60 - DAY_STARTS) / DAY) * 100}%` }}
        >
          {hour}
        </span>
      ))}
      <span
        aria-hidden
        className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-zg-blue"
        style={{ left: `${at * 100}%` }}
      />
      <input
        type="range"
        aria-label="vrijeme na karti"
        aria-valuetext={hhmm(minute)}
        min={DAY_STARTS}
        max={DAY_STARTS + DAY - 1}
        step={1}
        value={minute}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        className="absolute inset-0 size-full cursor-ew-resize touch-none opacity-0"
      />
    </div>
  )
}

function Paces({ pace, onPace }: { pace: Pace; onPace: (pace: Pace) => void }) {
  return (
    <div
      role="group"
      aria-label="brzina"
      className="flex not-first:ml-auto [button+&]:ml-0"
    >
      {PACES.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={p === pace}
          aria-label={
            p === 0 ? "stanka" : p === 1 ? "stvarna brzina" : `${p} puta brže`
          }
          onClick={() => onPace(p)}
          className={clsx(
            "flex h-11 min-w-11 items-center justify-center px-2 font-mono text-label tabular-nums",
            p === pace ? "font-bold text-ink" : "text-ink-muted hover:text-ink"
          )}
        >
          {p === 0 ? <IconPause size={16} /> : `${p}×`}
        </button>
      ))}
    </div>
  )
}

export function TimeBar({
  moment,
  live,
  pace,
  counts,
  trams,
  onMinute,
  onPace,
  onLive,
}: {
  /** Null until the page is running. */
  moment: ServiceMoment | null
  live: boolean
  pace: Pace
  counts: Array<number>
  /** Null until the timetable has arrived. */
  trams: number | null
  onMinute: (minute: number) => void
  onPace: (pace: Pace) => void
  onLive: () => void
}) {
  return (
    <div className="flex flex-col">
      <div className="flex h-11 items-center gap-2">
        <span className="min-w-[5ch] font-heros text-head font-bold text-ink tabular-nums">
          {moment && hhmm(moment.now.minute)}
        </span>
        <span
          className={clsx(
            "min-w-0 truncate font-mono text-label text-ink-muted",
            !live && "max-md:hidden"
          )}
        >
          {moment && dayMonth(moment.now.date)}
        </span>
        {!live && (
          <button
            type="button"
            onClick={onLive}
            className="ml-auto h-11 px-2 font-mono text-label font-bold text-zg-blue hover:text-navy"
          >
            sada
          </button>
        )}
        <Paces pace={pace} onPace={onPace} />
      </div>
      <DayCurve counts={counts} moment={moment} onChange={onMinute} />
      <p className="mt-5 min-h-4 font-mono text-label text-ink-muted">
        {trams === null
          ? "učitavam vozni red"
          : `${trams} ${plural(trams, "tramvaj", "tramvaja", "tramvaja")} po voznom redu ZET-a, ne po GPS-u`}
      </p>
    </div>
  )
}
