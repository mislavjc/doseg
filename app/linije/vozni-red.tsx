"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"

import type { HourRow } from "@/lib/generated/HourRow"

import {
  currentNow,
  serviceDateAt,
  tableMinute,
  upcomingDepartures,
} from "./departures"
import type { Now } from "./departures"
import { isSpecial, longDay, runs, tableKeyOn, tableRows } from "./service-day"
import type { LineSchedule, TableKey } from "./service-day"
import { SmjerToggle } from "./smjer-toggle"
import { useClock } from "./use-clock"

/**
 * Full timetable, all day types and both directions (Paper "Vozni red
 * tablice"). Server renders the plain table; after hydration the component
 * grays out departed times, marks the next departure with a blue chip and, on
 * a day that does not run its ordinary table, puts that day's table first.
 * GTFS hours ≥ 24 are night service and display modulo 24.
 */

const DAY_GROUPS = [
  { key: "radniDan", label: "radni dan", on: "radnim danom" },
  { key: "subota", label: "subota", on: "subotom" },
  { key: "nedjelja", label: "nedjelja", on: "nedjeljom" },
] as const

interface DayGroup {
  key: TableKey
  label: string
  /** The days this table is for, in the instrumental: "ne vozi subotom". */
  on: string
}

function dayGroups(
  schedule: LineSchedule,
  now: Now | null
): ReadonlyArray<DayGroup> {
  const date = now && serviceDateAt(schedule, now)
  if (!date || !isSpecial(schedule, date)) {
    return DAY_GROUPS
  }
  const key = tableKeyOn(schedule, date)
  const usual = DAY_GROUPS.find((group) => group.key === key)
  const day = date === now.date ? `danas, ${longDay(date)}` : longDay(date)
  return [
    {
      key,
      label: usual ? `${day}, kao ${usual.on}` : day,
      on: "danas",
    },
    ...DAY_GROUPS.flatMap((group) =>
      group.key === key
        ? []
        : {
            key: group.key,
            label: `${group.label}, uobičajeno`,
            on: group.on,
          }
    ),
  ]
}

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
  schedule,
  terminals,
  now,
  dayKey,
  nextDeps,
  activeDir,
}: {
  schedule: LineSchedule
  terminals: Array<string>
  now: Now | null
  dayKey: TableKey
  nextDeps: Array<number | null>
  activeDir: number
}) {
  const rows = tableRows(schedule, dayKey)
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
          ? tableMinute(schedule, now, dayKey, hour, hours[hours.length - 1])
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
  schedule,
  terminals,
}: {
  schedule: LineSchedule
  /** Departure terminal display name per direction. */
  terminals: Array<string>
}) {
  const clock = useClock()
  const now = clock ? currentNow(clock) : null
  const [activeDir, setActiveDir] = useState(0)
  const upcoming = terminals.map(
    (_, i) => now && upcomingDepartures(schedule, i, now, 1)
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

      {dayGroups(schedule, now).map((group, gi) => {
        const hasService = runs(tableRows(schedule, group.key))
        return (
          <div key={group.key} className={cn(gi > 0 && "pt-10")}>
            <p className="pb-3 font-mono text-label text-zg-blue">
              {group.label}
            </p>
            {hasService ? (
              <DayTable
                schedule={schedule}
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
                ne vozi {group.on}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
