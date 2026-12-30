"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import type { SubmitEvent } from "react"

import type { LineStopsPayload } from "@/app/api/line-stops/route"
import {
  Body,
  BodyMuted,
  Hook,
  MonoLabel,
} from "@/app/statistika/editorial/primitives"
import { AfterFirstPaint } from "@/components/after-first-paint"
import { TimetableCut } from "@/components/timetable-cut"
import { responseJson } from "@/lib/json"
import { cn } from "@/lib/utils"

import { plural, routeName } from "./copy"
import { directHit, findLines } from "./find-lines"
import type { DirectoryLine, LineMatch } from "./find-lines"
import { atStop } from "./stop-choice"
import { UnlessSuspended } from "./unless-suspended"

/**
 * The /linije directory (Paper "Sve linije · imenik po broju"): one field for
 * a number or a place, an index of number ranges, and every line in the static
 * HTML. The index is plain anchors, so browsing needs no JavaScript; typing
 * swaps the directory for the matching rows.
 */

export interface DirectorySection {
  id: string
  title: string
  /** Buses are cut into tens so the index can jump close to a number. */
  groups: Array<{ id: string; lines: Array<DirectoryLine> }>
}

const FOCUS =
  "outline-offset-2 focus-visible:outline-2 focus-visible:outline-zg-blue"

const countLabel = (n: number) =>
  `${n} ${plural(n, "linija", "linije", "linija")}`

/** "101-109", or "182" for a range of one. */
function rangeLabel(lines: Array<DirectoryLine>): string {
  const first = lines[0].broj
  const last = lines[lines.length - 1].broj
  return first === last ? first : `${first}-${last}`
}

function Row({ line, stop }: LineMatch) {
  const { count, wide, unit } = line.fact
  return (
    <li>
      <Link
        href={stop ? atStop(line.broj, stop) : `/linije/${line.broj}`}
        // 155 rows: prefetching each one that scrolls past costs a rider
        // more data than the page itself. PrefetchOnTouch loads the one tapped.
        prefetch={false}
        className={cn(
          "group flex items-baseline gap-3 border-b border-hairline py-2.5",
          FOCUS
        )}
      >
        <span className="w-9 shrink-0 font-mono text-body font-bold text-zg-blue tabular-nums">
          {line.broj}
        </span>{" "}
        <span className="min-w-0 flex-1 font-heros text-body text-ink transition-colors group-hover:text-zg-blue">
          {routeName(line.terminals)}
          {stop && (
            <span className="block font-mono text-label text-ink-muted">
              staje na: {stop}
            </span>
          )}
        </span>{" "}
        <span className="max-w-[60%] shrink-0 text-right font-mono text-label text-ink-muted tabular-nums">
          <UnlessSuspended suspensions={line.suspensions ?? []}>
            {count && `${count} `}
            {wide && <span className="max-sm:sr-only">{wide} </span>}
            {unit}
          </UnlessSuspended>
        </span>
      </Link>
    </li>
  )
}

function RangeIndex({ sections }: { sections: Array<DirectorySection> }) {
  return (
    <nav aria-label="Skoči na linije" className="pt-6">
      {sections.map((s) => (
        <div key={s.id} className="border-t border-hairline-strong">
          <a
            href={`#${s.id}`}
            className={cn(
              "flex h-11 items-center justify-between gap-3 font-heros text-body text-zg-blue transition-colors hover:text-navy",
              FOCUS
            )}
          >
            {s.title}
            <MonoLabel className="tabular-nums">
              {rangeLabel(s.groups.flatMap((g) => g.lines))}
            </MonoLabel>
          </a>
          {s.groups.length > 1 && (
            <ul className="grid grid-cols-5 sm:grid-cols-8">
              {s.groups.map((g) => (
                <li key={g.id}>
                  <a
                    href={`#${g.id}`}
                    className={cn(
                      "flex h-10 items-center font-mono text-label text-zg-blue tabular-nums transition-colors hover:text-navy",
                      FOCUS
                    )}
                  >
                    {rangeLabel(g.lines)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </nav>
  )
}

function SectionList({ section }: { section: DirectorySection }) {
  const { id, title, groups } = section
  const count = groups.reduce((n, g) => n + g.lines.length, 0)
  return (
    <section id={id} className="scroll-mt-4 pt-10">
      <div className="flex flex-wrap items-baseline gap-x-3 border-b border-ink pb-2">
        <Hook>{title}</Hook>
        <MonoLabel>{countLabel(count)}</MonoLabel>
        <MonoLabel className="ml-auto">koliko često</MonoLabel>
      </div>
      {groups.map((g) => (
        <div key={g.id}>
          {groups.length > 1 && (
            <h3
              id={g.id}
              className="scroll-mt-4 pt-5 font-mono text-label text-ink-faint tabular-nums"
            >
              {rangeLabel(g.lines)}
            </h3>
          )}
          <ul>
            {g.lines.map((l) => (
              <Row key={l.broj} line={l} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

function Directory({ sections }: { sections: Array<DirectorySection> }) {
  return (
    <>
      <RangeIndex sections={sections} />
      <TimetableCut className="pt-10" />
      <AfterFirstPaint>
        {sections.map((s) => (
          <SectionList key={s.id} section={s} />
        ))}
      </AfterFirstPaint>
    </>
  )
}

type StopsState = Map<string, Array<string>> | "failed" | null

/** Stop names per line, fetched on first use. A failed load is retried on the
 *  next keystroke. */
function useLineStops() {
  const [stops, setStops] = useState<StopsState>(null)
  const pending = useRef(false)

  const load = async () => {
    if (pending.current) {
      return
    }
    pending.current = true
    try {
      const res = await fetch("/api/line-stops")
      if (!res.ok) {
        throw new Error(`line-stops ${res.status}`)
      }
      const { names, lines } = await responseJson<LineStopsPayload>(res)
      setStops(
        new Map(
          Object.entries(lines).map(([broj, ids]) => [
            broj,
            ids.map((id) => names[id]),
          ])
        )
      )
    } catch {
      pending.current = false
      setStops("failed")
    }
  }
  return { stops, load }
}

function statusText(found: Array<LineMatch>, stops: StopsState): string {
  if (found.length > 0) {
    return countLabel(found.length)
  }
  if (stops === null) {
    return "Tražim po stanicama."
  }
  return stops === "failed"
    ? "Popis stanica se nije učitao. Upiši broj linije ili pokušaj ponovno."
    : "Nema linije za taj broj ili mjesto."
}

export function LineDirectory({
  sections,
}: {
  sections: Array<DirectorySection>
}) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState("")
  const { stops, load } = useLineStops()

  // Text typed before hydration never fired onChange.
  useEffect(() => {
    const typed = inputRef.current?.value
    if (typed) {
      setQuery(typed)
      void load()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, [])

  const lines = sections.flatMap((s) => s.groups.flatMap((g) => g.lines))
  const found = findLines(lines, stops === "failed" ? null : stops, query)

  const submit = (e: SubmitEvent) => {
    e.preventDefault()
    const broj = found && directHit(found, query)
    if (broj) {
      router.push(`/linije/${broj}`)
    } else {
      resultsRef.current?.querySelector("a")?.focus()
    }
  }

  return (
    <>
      <search className="noscript:hidden">
        <form onSubmit={submit} className="pt-6">
          <label
            htmlFor="linija"
            className="font-heros text-head font-bold text-ink"
          >
            Broj linije ili mjesto
          </label>
          <input
            ref={inputRef}
            id="linija"
            type="search"
            autoComplete="off"
            enterKeyHint="go"
            placeholder="npr. 109 ili Dubec"
            onFocus={() => void load()}
            onChange={(e) => {
              setQuery(e.target.value)
              void load()
            }}
            className="mt-2 block h-14 w-full appearance-none border-2 border-ink bg-ground px-4 font-heros text-body text-ink outline-none placeholder:text-ink-muted focus:border-zg-blue"
          />
        </form>
      </search>
      {/* A screen tall, so rows arriving with the stop names never push the
          footer through the view. */}
      <div className={found ? "min-h-svh pt-6" : undefined}>
        <div
          className={cn(
            "flex items-baseline justify-between gap-3",
            found && "border-b border-ink pb-2"
          )}
        >
          <div role="status">
            {found && <BodyMuted>{statusText(found, stops)}</BodyMuted>}
          </div>
          {found && found.length > 0 && <MonoLabel>koliko često</MonoLabel>}
        </div>
        {found && (
          <ul ref={resultsRef}>
            {found.map((m) => (
              <Row key={m.line.broj} {...m} />
            ))}
          </ul>
        )}
      </div>
      <div hidden={found !== null}>
        <Directory sections={sections} />
        <Body className="max-w-[520px] pt-10 text-ink-muted">
          Svaka linija ima svoju stranicu: polasci po satu za radni dan, subotu
          i nedjelju, popis stanica s presjedanjima i doseg s karte. Podaci
          dolaze iz službenog GTFS feeda ZET-a.
        </Body>
      </div>
    </>
  )
}
