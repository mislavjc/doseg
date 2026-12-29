"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import type { ReactNode } from "react"

import { atStop } from "@/app/linije/stop-choice"

/** From a stop to one of its lines, which opens on that stop's departures. The
 *  served link stays the line's own address, so crawlers see one page. */
export function LineLink({
  broj,
  stop,
  className,
  children,
}: {
  broj: string
  stop: string
  className: string
  children: ReactNode
}) {
  const router = useRouter()
  return (
    <Link
      href={`/linije/${broj}`}
      className={className}
      onNavigate={(event) => {
        event.preventDefault()
        router.push(atStop(broj, stop))
      }}
    >
      {children}
    </Link>
  )
}
