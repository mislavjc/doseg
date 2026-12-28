"use client"

import {
  createContext,
  use,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react"
import type { ReactNode } from "react"

import { kvartSlug } from "@/lib/kvart-slug"

import { stopBoard } from "./stop-times"
import type { LineCalls, StopBoard } from "./stop-times"
import { useClock } from "./use-clock"

/**
 * The stop a rider picked on a line page, shared by the next departures, the
 * stop list and the timetable. It lives in `?stanica=` so the address can be
 * shared, and in localStorage per line so the next visit opens on it. The
 * canonical URL never carries it.
 */

interface MyStop {
  line: LineCalls
  stop: string | null
  board: StopBoard | null
  /** Null until hydration, see useClock. */
  clock: Date | null
  /** Null forgets the stop. */
  choose: (stop: string | null) => void
}

const MyStopContext = createContext<MyStop | null>(null)

export function useMyStop(): MyStop {
  const value = use(MyStopContext)
  if (!value) {
    throw new Error("useMyStop outside MyStopProvider")
  }
  return value
}

/** A line without a single trip in the feed has nothing to show at a stop. */
export function canPickStop({ stopTimes }: LineCalls): boolean {
  return stopTimes.patterns.length > 0
}

const PARAM = "stanica"

// Storage throws when the browser blocks it; the page then just forgets.
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function remember(key: string, slug: string | null) {
  try {
    if (slug === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, slug)
    }
  } catch {
    // Nothing to do: the address still carries the stop.
  }
}

function showInAddress(slug: string | null) {
  const url = new URL(window.location.href)
  if (slug === null) {
    url.searchParams.delete(PARAM)
  } else {
    url.searchParams.set(PARAM, slug)
  }
  // "odaberi s popisa" leaves its anchor behind; a shared link must open on
  // the departures, not on the list.
  if (url.hash === "#stanice") {
    url.hash = ""
  }
  if (url.href !== window.location.href) {
    window.history.replaceState(null, "", url)
  }
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("popstate", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("popstate", listener)
  }
}

export function MyStopProvider({
  broj,
  line,
  children,
}: {
  broj: string
  line: LineCalls
  children: ReactNode
}) {
  const key = `doseg:stanica:${broj}`
  const clock = useClock()
  const stop = useSyncExternalStore(
    subscribe,
    () => {
      const named = (slug: string | null) =>
        canPickStop(line)
          ? line.stopTimes.stops.find((name) => kvartSlug(name) === slug)
          : undefined
      const shared = new URLSearchParams(window.location.search).get(PARAM)
      return named(shared) ?? named(remembered(key)) ?? null
    },
    () => null
  )
  // A remembered stop goes into the address too, ready to share.
  useEffect(() => {
    if (stop !== null) {
      showInAddress(kvartSlug(stop))
    }
  }, [stop])

  const board = useMemo(
    () => (stop === null ? null : stopBoard(line, stop)),
    [line, stop]
  )
  const value = useMemo(
    () => ({
      line,
      stop,
      board,
      clock,
      choose: (name: string | null) => {
        const slug = name === null ? null : kvartSlug(name)
        remember(key, slug)
        showInAddress(slug)
        for (const listener of listeners) {
          listener()
        }
      },
    }),
    [board, clock, key, line, stop]
  )
  return <MyStopContext value={value}>{children}</MyStopContext>
}
