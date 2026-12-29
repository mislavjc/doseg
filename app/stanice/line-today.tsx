"use client"

import type { ReactNode } from "react"

import { currentNow } from "@/app/linije/departures"
import { suspendedLabel } from "@/app/linije/suspension-note"
import { useClock } from "@/app/linije/use-clock"
import { noticeOn, passesBy, suspensionOn } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"

import type { LineDays } from "./line-days"

const DAY_MS = 24 * 60 * 60 * 1000

/** Text in place of the line's weekday figure on `date`, or null to keep it. */
export function todayLabel(
  { first, days }: LineDays,
  date: string
): string | null {
  switch (days.charAt((Date.parse(date) - Date.parse(first)) / DAY_MS)) {
    case "u":
      return null
    case "c":
      return "danas izmijenjen vozni red"
    case "n":
      return "danas ne vozi"
    default:
      return "nemamo današnji vozni red"
  }
}

/** How often a line runs at a stop, unless today it does something else. The
 *  served HTML always holds the weekday figure: pages are built once. */
export function LineToday({
  suspensions,
  stop,
  line,
  children,
}: {
  /** Those of the line. */
  suspensions: Array<Suspension>
  stop: string
  line: LineDays | null
  children: ReactNode
}) {
  const clock = useClock()
  if (!clock) {
    return children
  }
  const { date } = currentNow(clock)
  const notice = noticeOn(suspensions, date)
  const suspension =
    suspensionOn(suspensions, date) ??
    (notice && passesBy(notice, stop) ? notice : undefined)
  return suspension
    ? suspendedLabel(suspension, date, stop)
    : ((line && todayLabel(line, date)) ?? children)
}
