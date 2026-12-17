"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"

import type { HourRow } from "@/lib/generated/HourRow"
import type { LineTimetable } from "@/lib/generated/LineTimetable"

import { currentNow, tableMinute, upcomingDepartures } from "./departures"
import type { Now } from "./departures"
import { SmjerToggle } from "./smjer-toggle"
import { useClock } from "./use-clock"

/**
 * Full timetable, all day types and both directions (Paper "Vozni red
 * tablice"). Server renders the plain table; after hydration the component
 * grays out departed times and marks the next departure with a blue chip.
 * GTFS hours ≥ 24 are night service and display modulo 24.
 */

const DAY_GROUPS = [
  { key: "radniDan", label: "radni dan", missing: "ne vozi radnim danom" },
  { key: "subota", label: "subota", missing: "ne vozi subotom" },
  { key: "nedjelja", label: "nedjelja", missing: "ne vozi nedjeljom" },
] as const

/** Union of both directions' hours, ascending (GTFS hours, may exceed 23). */
function mergedHours(dirs: Array<Array<HourRow>>): Array<number> {
  const hours = new Set<number>()
  for (const dir of dirs) {
    for (const row of dir) {
      hours.add(row.hour)
    }
  }
  return [...hours].toSorted((a, b) => a - b)
}

function MinuteCell({
  row,
  hour,
  now,
  nextDep,
  isCurrentRow,
}: {
  row?: HourRow
  hour: number
  now: number | null
  nextDep: number | null
  isCurrentRow: boolean
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      {row?.minutes.map((m, i) => {
        const t = hour * 60 + m
        const label =
          String(m).padStart(2, "0") +
          (row.dubravaDepot?.includes(m) ? "S" : "")
        if (t === nextDep) {
          return (
            <span
              // oxlint-disable-next-line react/no-array-index-key -- a minute can repeat within an hour; position is the identity
              key={i}
              className="bg-zg-blue px-1.5 py-px font-mono text-label font-bold text-white"
            >
              {label}
            </span>
          )
        }
        const past = now !== null && t < now
        return (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- a minute can repeat within an hour; position is the identity
            key={i}
            className={cn(
              "font-mono text-label",
              past
                ? "text-ink-ghost"
                : isCurrentRow
                  ? "text-ink"
                  : "text-ink-muted"
            )}
          >
            {label}
          </span>
        )
      })}
    </span>
  )
}

function DayTable({
  rows,
  terminals,
  now,
  dayKey,
  nextDeps,
  activeDir,
}: {
  rows: Array<Array<HourRow>>
  terminals: Array<string>
  now: Now | null
  dayKey: keyof LineTimetable
  nextDeps: Array<number | null>
  activeDir: number
}) {
  const hours = mergedHours(rows)

  return (
    <div>
      <div className="flex items-center border-b border-ink px-3 pb-2.5">
        <span className="w-14 shrink-0 font-mono text-label text-ink-faint">
          sat
        </span>
        {terminals.map((t, i) => (
          <span
            key={t}
            className={cn(
              "min-w-0 flex-1 font-mono text-label text-zg-blue",
              i !== activeDir && "hidden sm:block"
            )}
          >
            s terminala {t}
          </span>
        ))}
      </div>
      {hours.map((hour) => {
        const minute = now
          ? tableMinute(now, dayKey, hour, hours[hours.length - 1])
          : null
        const isCurrentRow = minute !== null && Math.floor(minute / 60) === hour
        const rowPast = minute !== null && (hour + 1) * 60 <= minute
        return (
          <div
            key={hour}
            className={cn(
              "flex items-start border-b border-hairline-strong px-3 py-1.5",
              isCurrentRow && "bg-blue-wash"
            )}
          >
            <span
              className={cn(
                "w-14 shrink-0 font-mono text-label font-bold",
                rowPast ? "text-ink-ghost" : "text-ink"
              )}
            >
              {String(hour % 24).padStart(2, "0")}
            </span>
            {rows.map((dir, di) => (
              <span
                // oxlint-disable-next-line react/no-array-index-key -- the index is the direction, the column's identity
                key={di}
                className={cn(
                  "min-w-0 flex-1",
                  di !== activeDir && "hidden sm:flex"
                )}
              >
                <MinuteCell
                  row={dir.find((r) => r.hour === hour)}
                  hour={hour}
                  now={minute}
                  nextDep={nextDeps[di]}
                  isCurrentRow={isCurrentRow}
                />
              </span>
            ))}
          </div>
        )
      })}
    </div>
  )
}

export function VozniRed({
  timetable,
  terminals,
}: {
  timetable: LineTimetable
  /** Departure terminal display name per direction. */
  terminals: Array<string>
}) {
  const clock = useClock()
  const now = clock ? currentNow(clock) : null
  const [activeDir, setActiveDir] = useState(0)
  const upcoming = terminals.map(
    (_, i) => now && upcomingDepartures(timetable, i, now, 1)
  )

  return (
    <div>
      {terminals.length > 1 && (
        <div className="pb-6">
          <SmjerToggle
            labels={terminals.map((t) => `s terminala ${t}`)}
            active={activeDir}
            onSelect={setActiveDir}
            size="label"
          />
        </div>
      )}

      {DAY_GROUPS.map((group, gi) => {
        const rows = timetable[group.key]
        const hasService = rows.some((dir) => dir.length > 0)
        return (
          <div key={group.key} className={cn(gi > 0 && "pt-10")}>
            <p className="pb-3 font-mono text-label text-zg-blue">
              {group.label}
            </p>
            {hasService ? (
              <DayTable
                rows={rows}
                terminals={terminals}
                now={now}
                dayKey={group.key}
                nextDeps={upcoming.map((up) =>
                  up?.serviceDay === group.key ? up.serviceMinute : null
                )}
                activeDir={activeDir}
              />
            ) : (
              <p className="font-mono text-label text-ink-faint">
                {group.missing}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
