"use client"

import { useSyncExternalStore } from "react"
import type { ReactNode } from "react"

import { serviceOn } from "@/lib/suspension-rules"
import type { Suspension } from "@/lib/suspension-rules"

import { currentNow } from "./departures"
import { useClock } from "./use-clock"

interface LineServiceProps {
  /** Those of the line: suspensionsOf() needs the whole list, which stays on
   *  the server. */
  suspensions: Array<Suspension>
  children: ReactNode
}

const never = () => () => {}

function Service({ suspensions, children }: LineServiceProps) {
  const clock = useClock()
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  // While hydrating, what the inline script (early/show.tsx) set stays.
  const service = hydrating
    ? ""
    : serviceOn(suspensions, currentNow(clock ?? undefined).date)
  return (
    <div
      className="group/line contents"
      data-service={service}
      suppressHydrationWarning
    >
      {children}
    </div>
  )
}

/**
 * Around a line page. The served HTML always holds the ordinary copy; while
 * ZET has the line suspended or shortened, copy with a class from
 * ordinaryCopy() is hidden before it is first painted, and comes back by date.
 */
export function LineService({ suspensions, children }: LineServiceProps) {
  return suspensions.length > 0 ? (
    <Service suspensions={suspensions}>{children}</Service>
  ) : (
    children
  )
}
