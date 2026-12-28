"use client"

import { useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"

import { useCloseOnEscape } from "@/hooks/use-close-on-escape"

/** Phone nav menu: a native <details>, so it opens before (or without) JS.
 * Once hydrated it also closes on Escape, on a tap outside and when focus moves
 * on. */
export function DisclosureMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)

  useCloseOnEscape(open, () => {
    setOpen(false)
    ref.current?.querySelector("summary")?.focus()
  })

  useEffect(() => {
    const menu = ref.current
    if (!open || !menu) {
      return
    }
    const onOutside = (e: Event) => {
      if (!e.composedPath().includes(menu)) {
        setOpen(false)
      }
    }
    document.addEventListener("pointerdown", onOutside)
    document.addEventListener("focusin", onOutside)
    return () => {
      document.removeEventListener("pointerdown", onOutside)
      document.removeEventListener("focusin", onOutside)
    }
  }, [open])

  return (
    <details
      ref={ref}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group relative sm:hidden"
    >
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
