"use client"

import type { ReactNode } from "react"
import Link from "next/link"

import { numbersOf } from "@/lib/changes"
import type { Change } from "@/lib/changes"
import { cn } from "@/lib/utils"

import { ChangeMap } from "./change-map"
import {
  Chips,
  FOCUS,
  LABEL_LINK,
  MapLegend,
  Sentence,
  SourceLink,
  Track,
  Until,
} from "./change-parts"
import { fullDate, longDayGen } from "./changes-copy"
import type { ChangeMapData } from "./lib"

/** Columns of a change on a wide screen: lines, sentence, time track. */
export const COLUMNS =
  "lg:grid lg:grid-cols-[256px_290px_520px] lg:justify-between"

const LINK = cn("text-zg-blue transition-colors hover:text-navy", FOCUS)
/** Chips before "+19". */
const CHIPS = 7

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex border-b border-hairline py-2.5">
      <dt className="w-22 shrink-0 pt-1 pr-2 font-mono text-label text-ink-faint">
        {label}
      </dt>
      <dd className="min-w-0 flex-1 font-heros text-body wrap-break-word text-ink-2">
        {children}
      </dd>
    </div>
  )
}

function endOf({ until, last }: Change, today: string): string {
  return (
    until ??
    (last === null ? "ZET nije objavio kraj." : longDayGen(last, today))
  )
}

function Facts({ change, today }: { change: Change; today: string }) {
  const { first, closed, source, also, published, lines } = change
  const sheets = new Map(
    lines.flatMap(({ partial }) =>
      (partial?.timetables ?? []).map((t) => [t.url, t.broj])
    )
  )
  return (
    <dl>
      <Row label="od">{longDayGen(first, today)}</Row>
      <Row label="do">{endOf(change, today)}</Row>
      {closed && (
        <Row label="ne staje">
          {closed.map((stop) => (
            <span key={stop} className="block">
              {stop}
            </span>
          ))}
        </Row>
      )}
      {sheets.size > 0 && (
        <Row label="vozni red">
          {[...sheets].map(([url, broj]) => (
            <a key={url} href={url} className={cn("block", LINK)}>
              ZET-ov PDF za {broj}
            </a>
          ))}
        </Row>
      )}
      <Row label="izvor">
        <a href={source} className={cn("block", LINK)}>
          zet.hr, {fullDate(published, today)}
        </a>
        {also !== undefined && (
          <SourceLink url={also} className={cn("block", LINK)} />
        )}
      </Row>
    </dl>
  )
}

function Opened({
  change,
  map,
  today,
  pages,
}: {
  change: Change
  map?: ChangeMapData
  today: string
  pages: Array<string>
}) {
  const own = change.lines.length === 1 ? change.lines[0].broj : null
  return (
    <div className={cn("border-b border-ink", COLUMNS)}>
      <div className="lg:col-span-2 lg:col-start-2">
        {map && (
          <div className="pb-3">
            <ChangeMap
              map={map}
              label={`Karta: ${change.full?.title ?? change.title}`}
            />
            <MapLegend map={map} temporary />
          </div>
        )}
        <Facts change={change} today={today} />
        <div className="flex min-h-12 items-center justify-between gap-4">
          {own !== null && pages.includes(own) ? (
            <Link href={`/linije/${own}`} className={LABEL_LINK}>
              stranica linije {own}
            </Link>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={({ currentTarget }) => {
              const item = currentTarget.closest("details")
              if (item) {
                item.open = false
                item.querySelector("summary")?.focus()
                item.scrollIntoView({ block: "nearest" })
              }
            }}
            className={cn(
              "h-12 cursor-pointer font-mono text-label text-ink-muted transition-colors hover:text-ink noscript:hidden",
              FOCUS
            )}
          >
            zatvori
          </button>
        </div>
      </div>
    </div>
  )
}

/** One change that applies now. Tapping it opens the whole notice: a native
 *  <details>, so the text and the source are in the HTML and work without JS. */
export function ChangeItem({
  change,
  broj,
  map,
  today,
  pages,
  guides,
}: {
  change: Change
  /** The line the rider asked about. */
  broj?: string
  map?: ChangeMapData
  today: string
  /** Lines that have a page. */
  pages: Array<string>
  /** Marked days, drawn across the track. */
  guides?: ReactNode
}) {
  const numbers = numbersOf(change)
  const { title, text } = (broj === undefined ? null : change.one) ?? change
  const late = change.review !== undefined && change.review <= today
  const words = [
    text,
    late && `Zadnja potvrda: ${fullDate(change.checked, today)}.`,
  ].filter(Boolean)
  return (
    <details className="group/change">
      {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- the change itself, inside, is the label */}
      <summary
        className={cn(
          "block cursor-pointer list-none pt-4 lg:py-3.5 [&::-webkit-details-marker]:hidden",
          "lg:border-b lg:border-hairline lg:group-open/change:border-b-0",
          FOCUS
        )}
      >
        <div className="group-open/change:hidden">
          <div className={COLUMNS}>
            <div className="flex items-start justify-between gap-3">
              <Chips
                numbers={broj === undefined ? numbers : [broj]}
                max={CHIPS}
                active={broj !== undefined}
              />
              <Until
                change={change}
                className="shrink-0 pt-0.5 text-right lg:hidden"
              />
            </div>
            <div className="pt-2 pb-3.5 lg:py-0">
              <Sentence title={title} text={words.join(" ") || undefined} />
              <Until
                change={change}
                length="long"
                className="hidden pt-1 lg:block"
              />
            </div>
            <Track change={change} className="lg:h-6">
              {guides}
            </Track>
          </div>
        </div>
        <div className="hidden pt-1 pb-4 group-open/change:block">
          <div className={COLUMNS}>
            <Chips numbers={numbers} active />
            <div className="pt-3 lg:col-span-2 lg:pt-0">
              <p className="font-heros text-head font-bold text-ink">
                {change.full?.title ?? change.title}
              </p>
              {(change.full?.text ?? change.text) !== undefined && (
                <p className="max-w-[560px] pt-1.5 font-heros text-body text-ink-2">
                  {change.full?.text ?? change.text}
                </p>
              )}
            </div>
          </div>
        </div>
      </summary>
      <Opened change={change} map={map} today={today} pages={pages} />
    </details>
  )
}
