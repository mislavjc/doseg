"use client"

import { useMemo, useSyncExternalStore } from "react"

/** A line or stop page the rider opened, kept on their device only. */
export type RecentPage = {
  href: string
  label: string
  /** Line number; absent for a stop. */
  broj?: string
  /** Which way a stop faces, when another stop shares its name. */
  direction?: string
}

const KEY = "doseg:nedavno"
const MAX_RECENTS = 4

const HEADER_PX = 45
const ROW_PX = 48
export const recentsHeight = (rows: number) => HEADER_PX + rows * ROW_PX

/** Runs right after the recents box is parsed, before anything paints: it
 * reserves the list's height and hides the first-visit examples, so filling
 * the list on hydration moves nothing. */
export const RESERVE_RECENTS = `try{var n=JSON.parse(localStorage.getItem("${KEY}")||"[]").length,b=document.currentScript.previousElementSibling;if(n){b.dataset.nedavno="";b.style.minHeight=${HEADER_PX}+n*${ROW_PX}+"px"}}catch(e){}`

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? ""
  } catch {
    return ""
  }
}

function isRecentPage(v: unknown): v is RecentPage {
  return (
    typeof v === "object" &&
    v !== null &&
    "href" in v &&
    typeof v.href === "string" &&
    "label" in v &&
    typeof v.label === "string"
  )
}

export function parseRecents(raw: string): Array<RecentPage> {
  try {
    const parsed: unknown = JSON.parse(raw || "[]")
    return Array.isArray(parsed)
      ? parsed.filter((v) => isRecentPage(v)).slice(0, MAX_RECENTS)
      : []
  } catch {
    return []
  }
}

/** Newest first, one entry per page. */
export function withRecent(
  recents: Array<RecentPage>,
  page: RecentPage
): Array<RecentPage> {
  return [page, ...recents.filter((r) => r.href !== page.href)].slice(
    0,
    MAX_RECENTS
  )
}

function write(recents: Array<RecentPage>) {
  try {
    if (recents.length > 0) {
      localStorage.setItem(KEY, JSON.stringify(recents))
    } else {
      localStorage.removeItem(KEY)
    }
  } catch {
    // Storage is blocked or full: the home page keeps its first-visit view.
  }
  for (const listener of listeners) {
    listener()
  }
}

export const rememberPage = (page: RecentPage) =>
  write(withRecent(parseRecents(read()), page))

export const clearRecents = () => write([])

export function useRecentPages(): Array<RecentPage> {
  const raw = useSyncExternalStore(subscribe, read, () => "")
  return useMemo(() => parseRecents(raw), [raw])
}
