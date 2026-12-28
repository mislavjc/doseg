"use client"

import { useEffect } from "react"

import { rememberPage } from "@/lib/recent-pages"
import type { RecentPage } from "@/lib/recent-pages"

/** Adds the open line or stop page to the home page's "nedavno" list. */
export function RememberPage({ href, label, broj, direction }: RecentPage) {
  useEffect(() => {
    rememberPage({ href, label, broj, direction })
  }, [href, label, broj, direction])
  return null
}
