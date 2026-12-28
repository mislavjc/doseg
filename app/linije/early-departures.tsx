"use client"

import { useState, useSyncExternalStore } from "react"

import { EARLY_SCRIPT } from "./early/script.generated"
import type { EarlyData } from "./early/show"

const never = () => () => {}

/**
 * The next departures before React loads. An inline script fills the empty
 * div from the same components (early/show.tsx) while the page is parsed, and
 * the `peer` rule hides React's placeholder that comes after it. React leaves
 * the div alone while it hydrates and removes it in the commit that has a
 * clock. Without JS, or if the script fails, the div stays empty and the
 * placeholder shows.
 */
export function EarlyDepartures({ data }: { data: EarlyData }) {
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  // Client navigation has no early output: scripts React creates never run.
  const [served] = useState(hydrating)
  if (!served) {
    return null
  }
  const script =
    typeof window === "undefined"
      ? `${EARLY_SCRIPT}(${JSON.stringify(data).replaceAll("<", String.raw`\u003c`)})`
      : ""
  return (
    <>
      <div
        className="peer"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: "" }}
      />
      <script
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: script }}
      />
    </>
  )
}
