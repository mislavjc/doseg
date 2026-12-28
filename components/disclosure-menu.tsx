"use client"

import { useEffect, useRef } from "react"
import type { ReactNode } from "react"

/** Phone nav menu: a native <details>, so it opens before (or without) JS.
 * Once hydrated it also closes on Escape, on a tap outside and when focus moves
 * on. The element's own `open` is the only state: a copy in React would miss a
 * menu opened before hydration. */
export function DisclosureMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const menu = ref.current
    if (!menu) {
      return
    }
    const onOutside = (e: Event) => {
      if (!e.composedPath().includes(menu)) {
        menu.open = false
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu.open) {
        menu.open = false
        menu.querySelector("summary")?.focus()
      }
    }
    document.addEventListener("pointerdown", onOutside)
    document.addEventListener("focusin", onOutside)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onOutside)
      document.removeEventListener("focusin", onOutside)
      document.removeEventListener("keydown", onKey)
    }
  }, [])

  return (
    <details ref={ref} className="group relative sm:hidden">
      {/* The negative margins widen the tap area to 44px without moving the
          label. */}
      <summary className="-mx-3 -my-3.5 flex min-h-11 cursor-pointer list-none items-center px-3 font-mono text-label text-ink-muted [&::-webkit-details-marker]:hidden">
        {label}
      </summary>
      <nav className="absolute top-full right-0 z-20 mt-2 flex min-w-36 flex-col bg-white px-3.5 py-1 shadow-soft ring-1 ring-hairline-strong">
        {children}
      </nav>
    </details>
  )
}
