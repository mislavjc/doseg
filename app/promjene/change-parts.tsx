import type { CSSProperties, ReactNode } from "react"

import { dayNumber, plusDays, WINDOW } from "@/lib/changes"
import type { Change } from "@/lib/changes"
import { cn } from "@/lib/utils"

import { dayNumeric, startName, untilLabel } from "./changes-copy"
import type { ChangeMapData } from "./lib"

/** Pieces of a change that /promjene and line pages share. No hooks. */

export const FOCUS =
  "outline-offset-2 focus-visible:outline-2 focus-visible:outline-zg-blue"

export const LABEL_LINK = cn(
  "font-mono text-label text-zg-blue transition-colors hover:text-navy",
  FOCUS
)

/** Gives the tracks inside it their left edge. */
export const trackToday = (today: string) =>
  ({ ["--today" as string]: dayNumber(today) }) satisfies CSSProperties

/** Where a day falls on the two-week track, from 0 to 1. */
export const onTrack = (date: string, today: string) =>
  (dayNumber(date) - dayNumber(today)) / WINDOW

export function SectionLine({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 border-b border-ink pb-2.5">
      <h2 className="font-mono text-label text-zg-blue">{title}</h2>
      {children}
    </div>
  )
}

/** Line numbers as on ZET's signs. */
export function Chips({
  numbers,
  max = numbers.length,
  active = false,
}: {
  numbers: Array<string>
  /** How many to show before "+19". */
  max?: number
  active?: boolean
}) {
  const shown = numbers.length > max + 1 ? numbers.slice(0, max) : numbers
  const rest = numbers.length - shown.length
  const chip = cn(
    "border px-1.5 py-px font-mono text-label",
    active
      ? "border-zg-blue bg-zg-blue font-bold text-ground"
      : "border-hairline-strong bg-ground text-ink"
  )
  return (
    <span className="flex min-w-0 flex-wrap content-start items-start gap-1">
      {shown.map((broj) => (
        <span key={broj} className={chip}>
          {broj}
        </span>
      ))}
      {rest > 0 && <span className={chip}>+{rest}</span>}
    </span>
  )
}

/** What changes, with the point of it in bold. */
export function Sentence({ title, text }: { title: string; text?: string }) {
  return (
    <p className="font-heros text-body text-ink-2">
      <span className="font-bold text-ink">{title}</span>
      {text !== undefined && ` ${text}`}
    </p>
  )
}

export function Until({
  change,
  length = "short",
  className,
}: {
  change: Change
  length?: "short" | "long"
  className?: string
}) {
  return (
    <span
      className={cn(
        "font-mono text-label",
        change.last === null ? "text-ink-muted" : "text-ink",
        className
      )}
    >
      {untilLabel(change, length)}
    </span>
  )
}

/** How much of the next two weeks a change takes: solid to a mark where it
 *  ends, dotted when ZET gave no end. */
export function Track({
  change,
  className,
  children,
}: {
  change: Change
  className?: string
  children?: ReactNode
}) {
  const { last } = change
  return (
    <div
      aria-hidden
      className={cn("relative h-[9px] overflow-hidden", className)}
    >
      <div className="absolute inset-x-0 top-1/2 -mt-px border-t border-hairline" />
      {children}
      {last === null ? (
        <div className="absolute inset-x-0 top-1/2 -mt-px h-0.5 bg-[repeating-linear-gradient(to_right,var(--zg-blue)_0_2px,transparent_2px_7px)]" />
      ) : (
        <div
          className="absolute top-1/2 left-0 -mt-px h-0.5 w-[calc((var(--ends)-var(--today))/14*100%)] bg-zg-blue after:absolute after:top-1/2 after:right-0 after:h-[9px] after:w-0.5 after:-translate-y-1/2 after:bg-zg-blue"
          style={{ ["--ends" as string]: dayNumber(plusDays(last, 1)) }}
        />
      )}
    </div>
  )
}

/** The day something begins, left of what it is. */
export function StartDay({ change, date }: { change: Change; date: string }) {
  return (
    <span className="flex w-18 shrink-0 flex-col gap-0.5 pt-1 font-mono text-label text-ink-faint">
      <span className="text-ink">{startName(change, date)}</span>
      {dayNumeric(date)}
    </span>
  )
}

const host = (url: string) => new URL(url).hostname.replace("www.", "")

export function SourceLink({
  url,
  prefix = "",
  className,
}: {
  url: string
  prefix?: string
  className?: string
}) {
  return (
    <a href={url} className={className}>
      {prefix}
      {host(url)}
    </a>
  )
}

const line = (className: string) => (
  <span aria-hidden className={cn("w-5 shrink-0", className)} />
)
const DOTS =
  "h-1 bg-[radial-gradient(circle,var(--ink-muted)_1.5px,transparent_2px)] bg-size-[6px_4px]"

/** What the map's marks mean. `temporary` maps show what runs meanwhile. */
export function MapLegend({
  map: { before, closed, added },
  temporary = false,
}: {
  map: ChangeMapData
  temporary?: boolean
}) {
  const ring = "size-2.5 shrink-0 rounded-full border-2"
  const items: Array<[ReactNode, string] | false> = [
    [line("h-1 bg-zg-blue"), temporary ? "vozi" : "trasa danas"],
    before.length > 0 && [
      line(DOTS),
      temporary ? "ne vozi" : "prijašnja trasa",
    ],
    added.length > 0 && [
      <span key="n" aria-hidden className="size-2.5 rounded-full bg-zg-blue" />,
      "nova stanica",
    ],
    closed.length > 0 && [
      <span key="z" aria-hidden className={cn(ring, "border-ink-muted")} />,
      "zatvorena stanica",
    ],
  ]
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-2.5">
      {items.flatMap((item) =>
        item === false
          ? []
          : [
              <li
                key={item[1]}
                className="flex items-center gap-1.5 font-mono text-label text-ink-muted"
              >
                {item[0]}
                {item[1]}
              </li>,
            ]
      )}
    </ul>
  )
}
