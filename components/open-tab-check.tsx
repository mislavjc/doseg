"use client"

import { getNavigationBuildId } from "next/dist/client/navigation-build-id"
import { usePathname } from "next/navigation"
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react"

import { responseJson } from "@/lib/json"
import { watchTab, zagrebTime } from "@/lib/stored-pages/open-tab"
import type { Answer, Timetable } from "@/lib/stored-pages/open-tab"
import { cn } from "@/lib/utils"

const TICK_MS = 5000
/** So that a server that never answers does not collect requests. */
const GIVE_UP_MS = 30_000

async function ask(): Promise<Answer> {
  try {
    const response = await fetch("/api/build", {
      cache: "no-store",
      signal: AbortSignal.timeout(GIVE_UP_MS),
    })
    if (response.status === 404) {
      // A build from before this check.
      return "other"
    }
    if (!response.ok) {
      return "none"
    }
    const { build } = await responseJson<{ build?: string }>(response)
    return build
      ? build === getNavigationBuildId()
        ? "same"
        : "other"
      : "none"
  } catch {
    // No signal, or a login page in place of the answer.
    return "none"
  }
}

async function leave() {
  // The stored pages are of the old build too.
  if ("caches" in window) {
    const names = await caches.keys().catch(() => [])
    await Promise.all(names.map((name) => caches.delete(name)))
  }
  window.location.reload()
}

const TIMES: Timetable = { kind: "times" }
let timetable: Timetable = { ...TIMES }
const listeners = new Set<() => void>()

function show(next: Timetable) {
  timetable = next
  // Hides what follows the cut: app/globals.css.
  document.documentElement.toggleAttribute(
    "data-timetable-held",
    next.kind === "waiting" || next.kind === "unconfirmed"
  )
  for (const listener of listeners) {
    listener()
  }
}

/** The page is the browser's own copy, not confirmed by anyone
 *  (lib/stored-pages/restored.ts). */
const isHeld = () =>
  Object.hasOwn(document.documentElement.dataset, "timetableHeld")

let tab: ReturnType<typeof watchTab> | undefined
const openTab = () =>
  (tab ??= watchTab({
    opened: isHeld() ? 0 : Date.now(),
    ask,
    leave: () => void leave(),
    show,
  }))

/**
 * A tab can stay open while a new timetable is published. It asks for the live
 * build when the rider comes back to it, when the signal returns, after a tap,
 * which Next may answer from pages it fetched minutes ago, and every few
 * minutes (docs/stored-pages.md).
 */
export function OpenTabCheck() {
  const pathname = usePathname()
  const checked = useRef(pathname)

  useLayoutEffect(() => {
    if (tab === undefined && isHeld()) {
      openTab().returned()
    }
  }, [])

  // Before the new page is painted, in case its times have to wait.
  useLayoutEffect(() => {
    if (checked.current !== pathname) {
      checked.current = pathname
      openTab().tapped()
    }
  }, [pathname])

  useEffect(() => {
    const { returned, tick } = openTab()
    const inFront = (run: () => void) => () => {
      if (document.visibilityState === "visible") {
        run()
      }
    }
    const back = inFront(returned)
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        back()
      }
    }
    const timer = setInterval(inFront(tick), TICK_MS)
    document.addEventListener("visibilitychange", back)
    window.addEventListener("pageshow", restored)
    window.addEventListener("online", back)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", back)
      window.removeEventListener("pageshow", restored)
      window.removeEventListener("online", back)
    }
  }, [])

  return null
}

const BAR =
  "fixed inset-x-0 bottom-0 z-40 border-t border-hairline-strong bg-ground px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)_+_12px)]"

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** What <TimetableCut /> says when the timetable of an open tab could not be
 *  checked: in place of the times, or below times that were already there. */
export function TimetableNote({
  className,
  floats,
  isList,
}: {
  className: string
  floats: boolean
  isList: boolean
}) {
  const now = useSyncExternalStore(
    subscribe,
    () => timetable,
    () => TIMES
  )
  const note = useRef<HTMLParagraphElement>(null)
  const { kind } = now
  useEffect(() => {
    // The times the rider had scrolled to are hidden.
    if (
      kind === "unconfirmed" &&
      note.current &&
      note.current.getBoundingClientRect().bottom < 0
    ) {
      note.current.scrollIntoView({ block: "center" })
    }
  }, [kind])
  if (kind !== "unconfirmed" && kind !== "old") {
    return null
  }
  return (
    <p
      ref={note}
      role="status"
      data-timetable-note=""
      className={cn(
        "font-heros text-body text-ink-muted",
        kind === "old" && !floats ? BAR : className
      )}
    >
      {now.kind === "old"
        ? `Nema veze. ${isList ? "Popis" : "Vozni red"} je zadnji put provjeren u ${zagrebTime(now.checked).slice(11)}.`
        : `Nema veze, pa ne možemo provjeriti ${isList ? "popis" : "vozni red"}.`}{" "}
      <button
        type="button"
        onClick={() => openTab().returned()}
        className="cursor-pointer text-zg-blue"
      >
        Pokušaj ponovno
      </button>
    </p>
  )
}
