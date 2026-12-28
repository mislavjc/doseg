"use client"

import { useEffect, useState } from "react"

import { everyMinute } from "./every-minute"

/** Wall clock that ticks with everyMinute, null until hydration so the server
 *  and the first client render agree. */
export function useClock(): Date | null {
  const [clock, setClock] = useState<Date | null>(null)
  useEffect(() => {
    const update = () => setClock(new Date())
    const raf = requestAnimationFrame(update)
    const stop = everyMinute(update)
    return () => {
      cancelAnimationFrame(raf)
      stop()
    }
  }, [])
  return clock
}
