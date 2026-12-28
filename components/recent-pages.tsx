"use client"

import Link from "next/link"
import type { ReactNode } from "react"

import { LineBadge } from "@/app/statistika/editorial/blocks"
import { Eyebrow } from "@/app/statistika/editorial/primitives"
import { clearRecents, recentsHeight, useRecentPages } from "@/lib/recent-pages"
import type { RecentPage } from "@/lib/recent-pages"

function RecentRow({ page }: { page: RecentPage }) {
  return (
    <li>
      <Link
        href={page.href}
        className="group flex min-h-12 items-center gap-3.5 border-b border-hairline"
      >
        {page.broj ? (
          <LineBadge broj={page.broj} />
        ) : (
          <span className="flex min-h-6 shrink-0 items-center border border-hairline-strong px-1.5 font-mono text-label text-ink-2">
            stanica
          </span>
        )}
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 font-heros text-body leading-5 text-ink transition-colors group-hover:text-zg-blue">
            {page.label}
          </span>
          {page.direction && (
            <span className="truncate font-mono text-label text-ink-faint">
              {page.direction}
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}

/** Under the home search (Paper "Naslovnica · nedavno"): the lines and stops
 * this device opened last, or `children` (the examples) on a first visit. The
 * script after this box (RESERVE_RECENTS) sets the same height and attribute
 * before the first paint, hence suppressHydrationWarning. */
export function RecentPages({ children }: { children: ReactNode }) {
  const recents = useRecentPages()
  const any = recents.length > 0
  return (
    <div
      suppressHydrationWarning
      data-nedavno={any ? "" : undefined}
      style={{ minHeight: any ? recentsHeight(recents.length) : undefined }}
      className="group/nedavno mt-3"
    >
      {any && (
        <section aria-label="Nedavno otvoreno">
          <div className="flex min-h-11 items-center justify-between border-b border-hairline">
            <Eyebrow>nedavno</Eyebrow>
            <button
              type="button"
              onClick={clearRecents}
              aria-label="Obriši nedavno otvoreno"
              className="-mr-3 min-h-11 px-3 font-mono text-label text-zg-blue transition-colors hover:text-navy"
            >
              obriši
            </button>
          </div>
          <ul>
            {recents.map((page) => (
              <RecentRow key={page.href} page={page} />
            ))}
          </ul>
        </section>
      )}
      <div className="group-data-nedavno/nedavno:hidden">{children}</div>
    </div>
  )
}
