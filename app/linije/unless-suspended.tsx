"use client"

import type { ReactNode } from "react"

import { suspensionOn, suspensionsOf } from "@/lib/suspensions"
import type { Suspension } from "@/lib/suspensions"

import { currentNow } from "./departures"
import { suspendedLabel } from "./suspension-note"
import { useClock } from "./use-clock"

function Today({
  suspensions,
  stop,
  children,
}: {
  suspensions: Array<Suspension>
  stop?: string
  children: ReactNode
}) {
  const clock = useClock()
  const date = clock && currentNow(clock).date
  const suspension = suspensionOn(suspensions, date)
  return suspension && date !== null
    ? suspendedLabel(suspension, date, stop)
    : children
}

/** How often a line runs, for lists, or that ZET has suspended it. The served
 *  HTML always holds the ordinary fact: pages are built once, days pass. */
export function UnlessSuspended({
  broj,
  stop,
  children,
}: {
  broj: string
  /** Set where the list is of one stop's lines. */
  stop?: string
  children: ReactNode
}) {
  const suspensions = suspensionsOf(broj)
  return suspensions.length > 0 ? (
    <Today suspensions={suspensions} stop={stop}>
      {children}
    </Today>
  ) : (
    children
  )
}
