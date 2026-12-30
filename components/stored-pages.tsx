"use client"

import { useEffect } from "react"

/** Installs the service worker that reopens known pages without waiting for the
 *  network (docs/stored-pages.md), once the page itself has finished loading. */
export function StoredPages() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator) ||
      navigator.serviceWorker.controller
    ) {
      return
    }
    const register = () => {
      // A browser that blocks storage refuses; the site works without it.
      navigator.serviceWorker.register("/sw.js").catch(() => {})
    }
    if (document.readyState === "complete") {
      register()
      return
    }
    window.addEventListener("load", register, { once: true })
    return () => window.removeEventListener("load", register)
  }, [])

  return null
}
