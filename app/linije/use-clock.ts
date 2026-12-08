"use client"

import { useEffect, useState } from "react"

/** Wall clock that ticks every 30 s, null until hydration so the server and
 *  the first client render agree. */
export function useClock(): Date | null {
  const [clock, setClock] = useState<Date | null>(null)
  useEffect(() => {
    const update = () => setClock(new Date())
    const raf = requestAnimationFrame(update)
    const t = setInterval(update, 30_000)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(t)
    }
  }, [])
  return clock
}
