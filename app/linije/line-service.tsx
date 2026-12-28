"use client"

import { useSyncExternalStore } from "react"
import type { ReactNode } from "react"

import { serviceOn, suspensionsOf } from "@/lib/suspensions"

import { currentNow } from "./departures"
import { useClock } from "./use-clock"

const never = () => () => {}

function Service({ broj, children }: { broj: string; children: ReactNode }) {
  const clock = useClock()
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  // While hydrating, what the inline script (early/show.tsx) set stays.
  const service = hydrating
    ? ""
    : serviceOn(suspensionsOf(broj), currentNow(clock ?? undefined).date)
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
export function LineService({
  broj,
  children,
}: {
  broj: string
  children: ReactNode
}) {
  return suspensionsOf(broj).length > 0 ? (
    <Service broj={broj}>{children}</Service>
  ) : (
    children
  )
}
