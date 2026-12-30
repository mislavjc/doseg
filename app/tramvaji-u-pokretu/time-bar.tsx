"use client"

import { IconPause } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconPause"
import { clsx } from "clsx"
import Link from "next/link"

import { plural } from "@/app/linije/copy"
import { hhmm } from "@/app/linije/departures"
import type { Now } from "@/app/linije/departures"
import { longDay } from "@/app/linije/service-day"

import { DAY_STARTS, PACES } from "./clock"
import type { Pace, ServiceMoment } from "./clock"
import type { Service } from "./schedule"

const DAY = 24 * 60
const HOURS = [6, 12, 18, 24]

/** The day is a street too, and the time is the plate that runs on it. */
function DayStreet({
  moment,
  onChange,
}: {
  /** Null until the page is running. */
  moment: ServiceMoment | null
  onChange: (minute: number) => void
}) {
  const minute = moment?.minute ?? DAY_STARTS
  const at = ((minute - DAY_STARTS) / DAY) * 100
  return (
    <div className="relative h-11 touch-none has-focus-visible:outline-2 has-focus-visible:outline-zg-blue">
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 bg-blue-pale"
      />
      {HOURS.map((hour) => (
        <span
          key={hour}
          aria-hidden
          className="absolute -bottom-3 -translate-x-1/2 font-mono text-label text-ink-faint tabular-nums"
          style={{ left: `${((hour * 60 - DAY_STARTS) / DAY) * 100}%` }}
        >
          {hour}
        </span>
      ))}
      {moment && (
        <span
          aria-hidden
          className="absolute top-1/2 flex h-6 w-13 -translate-1/2 items-center justify-center bg-zg-blue font-mono text-label font-bold text-ground tabular-nums"
          style={{ left: `clamp(26px, ${at}%, 100% - 26px)` }}
        >
          {hhmm(moment.now.minute)}
        </span>
      )}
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
    <div role="group" aria-label="brzina" className="ml-auto flex">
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

/** How many trams the map shows and where it knows them from; or, when it
 *  shows none, why. */
function Status({ service, now }: { service: Service; now: Now }) {
  if (service.kind === "loading") {
    return "učitavam vozni red"
  }
  if (service.kind === "unknown") {
    return "Za taj dan još nemamo vozni red."
  }
  if (service.kind === "none") {
    const { date, minute } = service.next
    const day = date === now.date ? "" : " sutra"
    return (
      <>
        <span className="text-ink">
          Dnevni tramvaji sada ne voze. Prvi kreće{day} u {hhmm(minute)}.
        </span>{" "}
        <Link
          href="/linije"
          prefetch={false}
          className="text-zg-blue hover:text-navy"
        >
          Noćne linije
        </Link>
      </>
    )
  }
  const { trams } = service
  return `${trams} ${plural(trams, "tramvaj", "tramvaja", "tramvaja")} po voznom redu ZET-a, ne po GPS-u`
}

export function TimeBar({
  moment,
  live,
  pace,
  service,
  onMinute,
  onPace,
  onLive,
}: {
  /** Null until the page is running. */
  moment: ServiceMoment | null
  live: boolean
  pace: Pace
  service: Service
  onMinute: (minute: number) => void
  onPace: (pace: Pace) => void
  onLive: () => void
}) {
  return (
    <div className="flex flex-col">
      <DayStreet moment={moment} onChange={onMinute} />
      <div className="mt-3 flex h-11 items-center">
        <span className="min-w-0 truncate font-mono text-label text-ink-muted">
          {moment && longDay(moment.date)}
        </span>
        {!live && (
          <button
            type="button"
            onClick={onLive}
            className="h-11 px-3 font-mono text-label font-bold text-zg-blue hover:text-navy"
          >
            sada
          </button>
        )}
        <Paces pace={pace} onPace={onPace} />
      </div>
      <p className="min-h-4 font-mono text-label text-ink-muted">
        {moment && <Status service={service} now={moment.now} />}
      </p>
    </div>
  )
}
