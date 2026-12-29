"use client"

import { useSyncExternalStore } from "react"

import type { Moment } from "@/lib/changes"

import { currentNow } from "./departures"
import { useClock } from "./use-clock"

const never = () => () => {}

/** Zagreb's date and minute. While hydrating it is `served`, the one the HTML
 *  was made for, so that React agrees with the server. */
export function useMoment(served: Moment): Moment {
  const clock = useClock()
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  return hydrating ? served : currentNow(clock ?? undefined)
}
