"use client"

import { useState } from "react"
import { noticeOn } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"
import { cn } from "@/lib/utils"

import {
  currentNow,
  nextDepartures,
  serviceDateAt,
  tableMinute,
} from "./departures"
import type { Now } from "./departures"
import { useMyStop } from "./my-stop"
import { EndsNote } from "./next-times"
import {
  INTERVAL,
  isSpecial,
  longDay,
  runs,
  serviceDayNote,
  shortSchedule,
  suspensionOf,
  tableRows,
  timesKeyOn,
  UNKNOWN,
} from "./service-day"
import type { LineSchedule, TableKey, TimetableRow } from "./service-day"
import { SmjerToggle } from "./smjer-toggle"
import { boardingLabel } from "./stop-times"
import { SuspensionNote } from "./suspension-note"

/**
 * Full timetable, one day type at a time (Paper "Linija 109 · moja stanica",
 * današnji vozni red). The server renders every table and, without JS, shows
 * them all; after hydration the component opens the table of the day, grays
 * out departed times and marks the next departure with a blue chip. A day that
 * does not run its ordinary table gets a tab of its own, "danas". Once the
 * rider picks a stop, the times are from there instead of the terminals.
 * GTFS hours ≥ 24 are night service and display modulo 24.
 */

const DAY_GROUPS = [
  { key: "radniDan", tab: "radni dan", label: "radni dan", on: "radnim danom" },
  { key: "subota", tab: "subota", label: "subota", on: "subotom" },
  { key: "nedjelja", tab: "nedjelja", label: "nedjelja", on: "nedjeljom" },
] as const

interface DayGroup {
  key: TableKey
  /** Short name on the tab. */
  tab: string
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
  const key = timesKeyOn(schedule, date)
  const usual = DAY_GROUPS.find((group) => group.key === key)
  const day = date === now.date ? `danas, ${longDay(date)}` : longDay(date)
  return [
    {
      key,
      tab: date === now.date ? "danas" : "noćas",
      label: usual ? `${day}, kao ${usual.on}` : day,
      on: "danas",
    },
    ...DAY_GROUPS.flatMap((group) =>
      group.key === key
        ? []
        : {
            key: group.key,
            tab: group.tab,
            label: `${group.label}, uobičajeno`,
            on: group.on,
          }
    ),
  ]
}

/** Union of both directions' hours, ascending (GTFS hours, may exceed 23). */
function mergedHours(dirs: Array<Array<TimetableRow>>): Array<number> {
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
  row?: TimetableRow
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
          (row.dubravaDepot?.includes(m) ? "S" : "") +
          (row.ends?.[m] ? "*" : "")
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
  heads,
  now,
  dayKey,
  nextDeps,
  activeDir,
}: {
  schedule: LineSchedule
  heads: Array<string>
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
        {heads.map((head, i) => (
          <span
            key={head}
            className={cn(
              "min-w-0 flex-1 font-mono text-label text-zg-blue",
              i !== activeDir && "hidden sm:block"
            )}
          >
            {head}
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

function DayTabs({
  groups,
  active,
  onSelect,
}: {
  groups: ReadonlyArray<DayGroup>
  active: TableKey
  onSelect: (key: TableKey) => void
}) {
  return (
    <div className="flex flex-wrap gap-x-5 border-b border-hairline-strong noscript:hidden">
      {groups.map(({ key, tab }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === active}
          onClick={() => onSelect(key)}
          className={cn(
            "-mb-px h-11 min-w-11 border-b-2 text-left font-mono text-label transition-colors",
            key === active
              ? "border-zg-blue font-bold text-zg-blue"
              : "border-transparent text-ink-muted hover:text-ink"
          )}
        >
          {tab}
        </button>
      ))}
    </div>
  )
}

/** What the timetable lists: the terminals' departures, or those of the
 *  rider's stop. */
function useTimetable(lineSchedule: LineSchedule, terminals: Array<string>) {
  const { line, stop, board } = useMyStop()
  if (!board) {
    const heads = terminals.map((t) => `s terminala ${t}`)
    return { schedule: lineSchedule, heads, toggles: heads }
  }
  const toggles = board.boardings.map((b) => boardingLabel(line, b))
  return {
    schedule: board.schedule,
    heads: toggles.map((label) => `${stop}, ${label}`),
    toggles,
  }
}

/** Said above a timetable that does not cover today. */
function UnknownToday({
  schedule,
  now,
}: {
  schedule: LineSchedule
  now: Now | null
}) {
  return now ? (
    <p className="pb-3 font-heros text-body text-ink-2">
      {serviceDayNote(schedule, now.date, now.date)}
    </p>
  ) : null
}

/** What a day without a table has instead. */
function withoutTable({ key, on }: DayGroup, notice: Suspension["notice"]) {
  return key === INTERVAL
    ? notice?.interval
    : notice?.standIn
      ? `${on} vozi linija ${notice.standIn}`
      : `ne vozi ${on}`
}

/** One timetable with its tabs, per day type and direction. */
function Timetable({
  schedule,
  heads,
  toggles,
}: {
  schedule: LineSchedule
  /** Column heads, one per direction. */
  heads: Array<string>
  toggles: Array<string>
}) {
  const { clock } = useMyStop()
  const now = clock ? currentNow(clock) : null
  const [dir, setDir] = useState(0)
  const [picked, setPicked] = useState<TableKey | null>(null)
  const activeDir = dir < heads.length ? dir : 0
  const groups = dayGroups(schedule, now)
  const date = now && serviceDateAt(schedule, now)
  const today = date === null ? null : timesKeyOn(schedule, date)
  const suspension = suspensionOf(schedule, date)
  const notice = noticeOn(schedule.suspensions ?? [], date)?.notice
  const active =
    [picked, today].find((key) => groups.some((g) => g.key === key)) ??
    groups[0].key
  const next = heads.map((_, i) => {
    const answer = now && nextDepartures(schedule, i, now, 1)
    return answer?.kind === "next" ? answer.departures[0] : null
  })

  return (
    <div>
      {today === UNKNOWN && <UnknownToday schedule={schedule} now={now} />}
      {toggles.length > 1 && (
        <div className="pb-3">
          <SmjerToggle labels={toggles} active={activeDir} onSelect={setDir} />
        </div>
      )}
      <DayTabs groups={groups} active={active} onSelect={setPicked} />

      {groups.map((group) => {
        const rows = tableRows(schedule, group.key)
        return (
          <div
            key={group.key}
            className={cn(
              "pt-5",
              group.key !== active && "hidden noscript:block"
            )}
          >
            <p
              className={cn(
                "pb-3 font-mono text-label text-zg-blue",
                group.label === group.tab && "hidden noscript:block"
              )}
            >
              {group.label}
            </p>
            {runs(rows) ? (
              <DayTable
                schedule={schedule}
                heads={heads}
                now={now}
                dayKey={group.key}
                nextDeps={next.map((departure) =>
                  departure?.table === group.key
                    ? departure.serviceMinute
                    : null
                )}
                activeDir={activeDir}
              />
            ) : suspension && date !== null && group.key === today ? (
              <SuspensionNote suspension={suspension} date={date} />
            ) : (
              <p className="font-mono text-label text-ink-faint">
                {withoutTable(group, notice)}
              </p>
            )}
            <div className="pt-3">
              <EndsNote
                ends={(rows[activeDir] ?? []).flatMap((r) =>
                  Object.values(r.ends ?? {})
                )}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** ZET's own timetables of a line it has shortened or split. */
function ShortTimetables({
  schedule,
  suspension,
  date,
}: {
  schedule: LineSchedule
  suspension: Suspension
  date: string
}) {
  return (
    <div className="flex flex-col gap-10">
      <SuspensionNote suspension={suspension} date={date} />
      {suspension.partial?.timetables.map((timetable) => {
        const { broj, ends } = timetable
        const heads = ends.map(({ name }) => `s terminala ${name}`)
        return (
          <div key={broj}>
            <h3 className="pb-3 font-heros text-head font-bold text-ink">
              {`Linija ${broj}: ${ends.map(({ name }) => name).join(" - ")}`}
            </h3>
            <Timetable
              schedule={shortSchedule(timetable, schedule, suspension)}
              heads={heads}
              toggles={heads}
            />
          </div>
        )
      })}
    </div>
  )
}

export function VozniRed({
  schedule: lineSchedule,
  terminals,
}: {
  schedule: LineSchedule
  /** Departure terminal display name per direction. */
  terminals: Array<string>
}) {
  const { clock } = useMyStop()
  const { schedule, heads, toggles } = useTimetable(lineSchedule, terminals)
  const date = clock && serviceDateAt(lineSchedule, currentNow(clock))
  const suspension = suspensionOf(lineSchedule, date)
  return suspension?.partial && date !== null ? (
    <ShortTimetables
      schedule={lineSchedule}
      suspension={suspension}
      date={date}
    />
  ) : (
    <Timetable schedule={schedule} heads={heads} toggles={toggles} />
  )
}
