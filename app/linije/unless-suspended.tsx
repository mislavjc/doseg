"use client"

import type { ReactNode } from "react"

import { suspensionOn } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"

import { currentNow } from "./departures"
import { suspendedLabel } from "./suspension-note"
import { useClock } from "./use-clock"

function Today({
  suspensions,
  children,
}: {
  suspensions: Array<Suspension>
  children: ReactNode
}) {
  const clock = useClock()
  const date = clock && currentNow(clock).date
  const suspension = suspensionOn(suspensions, date)
  return suspension && date !== null
    ? suspendedLabel(suspension, date)
    : children
}

/** How often a line runs, for lists, or that ZET has suspended it. The served
 *  HTML always holds the ordinary fact: pages are built once, days pass. */
export function UnlessSuspended({
  suspensions,
  children,
}: {
  /** Those of the line. */
  suspensions: Array<Suspension>
  children: ReactNode
}) {
  return suspensions.length > 0 ? (
    <Today suspensions={suspensions}>{children}</Today>
  ) : (
    children
  )
}
