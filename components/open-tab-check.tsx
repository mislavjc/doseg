"use client"

import { getNavigationBuildId } from "next/dist/client/navigation-build-id"
import { usePathname } from "next/navigation"
import { useEffect, useRef } from "react"

import { responseJson } from "@/lib/json"

/** Loads the page again when the server has moved on to another build, and with
 *  it possibly to another timetable. Without an answer the page stays. */
async function leaveOldBuild() {
  try {
    const response = await fetch("/api/build", { cache: "no-store" })
    if (!response.ok) {
      return
    }
    const { build } = await responseJson<{ build?: string }>(response)
    if (!build || build === getNavigationBuildId()) {
      return
    }
    // The stored pages are of the old build too.
    if ("caches" in window) {
      const names = await caches.keys()
      await Promise.all(names.map((name) => caches.delete(name)))
    }
    window.location.reload()
  } catch {
    // No signal, or a login page in place of the answer.
  }
}

/**
 * A tab can stay open while a new timetable is published. It asks for the live
 * build when the rider comes back to it, when the signal returns, and after a
 * tap, which Next may answer from pages it fetched minutes ago
 * (docs/stored-pages.md).
 */
export function OpenTabCheck() {
  const pathname = usePathname()
  const checked = useRef(pathname)

  useEffect(() => {
    if (checked.current !== pathname) {
      checked.current = pathname
      void leaveOldBuild()
    }
  }, [pathname])

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") {
        void leaveOldBuild()
      }
    }
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        check()
      }
    }
    document.addEventListener("visibilitychange", check)
    window.addEventListener("pageshow", restored)
    window.addEventListener("online", check)
    return () => {
      document.removeEventListener("visibilitychange", check)
      window.removeEventListener("pageshow", restored)
      window.removeEventListener("online", check)
    }
  }, [])

  return null
}
