"use client"

import {
  startTransition,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react"
import type { ReactNode } from "react"

const never = () => () => {}

/** Back and forward restore a scroll position, which needs the whole page. */
let restoring = false
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    restoring = true
  })
  window.addEventListener(
    "click",
    () => {
      restoring = false
    },
    { capture: true }
  )
}

/**
 * The part of a page below the first screen. After a tap inside the app React
 * would otherwise build the whole page before showing any of it, which takes a
 * phone 200 ms and more; this lets the first screen paint and follows right
 * after. In the server's HTML, and when that HTML is hydrated, it is simply
 * its children. Not for content that a link from another page points at.
 */
export function AfterFirstPaint({ children }: { children: ReactNode }) {
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  const [shown, setShown] = useState(() => hydrating || restoring)
  useEffect(() => {
    if (shown) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setShown(true)))
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [shown])
  return shown ? children : null
}
