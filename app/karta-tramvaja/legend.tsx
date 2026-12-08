"use client"

import { useState } from "react"
import { IconChevronDownSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconChevronDownSmall"
import { IconChevronTopSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconChevronTopSmall"

import type { TramMapLine } from "@/lib/tram-map-data"
import { cn } from "@/lib/utils"
import { LineBadge, lineName } from "./line-badge"

interface LegendProps {
  lines: Array<TramMapLine>
  activeLine: string | null
  onToggleLine: (broj: string) => void
}

function LegendRow({
  line,
  activeLine,
  onToggle,
}: {
  line: TramMapLine
  activeLine: string | null
  onToggle: () => void
}) {
  const active = activeLine === line.broj
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-3 px-2 py-1 text-left transition-opacity",
        active && "bg-row-tint",
        activeLine !== null && !active && "opacity-35 hover:opacity-70",
        activeLine === null && "hover:bg-row-tint"
      )}
    >
      <LineBadge broj={line.broj} />
      <span className="truncate font-mono text-label text-ink-2">
        {lineName(line.terminals).toLowerCase()}
      </span>
    </button>
  )
}

const chunks = <T,>(xs: Array<T>, n: number) =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) =>
    xs.slice(i * n, i * n + n)
  )

function Column(props: LegendProps & { lines: Array<TramMapLine> }) {
  return (
    <div className="flex min-w-0 flex-col">
      {props.lines.map((l) => (
        <LegendRow
          key={l.broj}
          line={l}
          activeLine={props.activeLine}
          onToggle={() => props.onToggleLine(l.broj)}
        />
      ))}
    </div>
  )
}

/** Desktop: open by default, day lines in columns of five, night lines last. */
export function DesktopLegend({
  lines,
  activeLine,
  onToggleLine,
  onReset,
  showReset,
}: LegendProps & { onReset: () => void; showReset: boolean }) {
  const [open, setOpen] = useState(true)
  const day = lines.filter((l) => !l.isNight)
  const night = lines.filter((l) => l.isNight)
  const head = "font-mono text-label text-ink-faint"
  return (
    <div
      data-ui
      data-chrome
      className="absolute bottom-4 left-4 z-10 hidden max-w-[calc(100%-32px)] border border-hairline-strong bg-ground sm:block"
    >
      <div className="flex items-center gap-4 px-4 pt-3 pb-2">
        <h2 className={head}>tramvajske linije</h2>
        {showReset && (
          <button
            type="button"
            onClick={onReset}
            className="font-mono text-label text-zg-blue hover:text-navy"
          >
            resetiraj
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          aria-expanded={open}
          aria-label={open ? "Sakrij linije" : "Prikaži linije"}
          className="ml-auto text-ink-muted hover:text-ink"
        >
          {open ? (
            <IconChevronDownSmall size={16} />
          ) : (
            <IconChevronTopSmall size={16} />
          )}
        </button>
      </div>
      {open && (
        <div className="flex gap-6 px-2 pb-3">
          {chunks(day, 5).map((c) => (
            <Column
              key={c[0].broj}
              lines={c}
              activeLine={activeLine}
              onToggleLine={onToggleLine}
            />
          ))}
          <div className="flex flex-col">
            <h3 className={cn(head, "px-2 pb-1")}>noćne</h3>
            <Column
              lines={night}
              activeLine={activeLine}
              onToggleLine={onToggleLine}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function Strip({ lines, activeLine, onToggleLine }: LegendProps) {
  const day = lines.filter((l) => !l.isNight)
  const night = lines.filter((l) => l.isNight)
  const badge = (l: TramMapLine) => (
    <button
      type="button"
      key={l.broj}
      onClick={() => onToggleLine(l.broj)}
      aria-pressed={activeLine === l.broj}
      aria-label={`${l.broj} ${lineName(l.terminals)}`}
      className="flex h-11 shrink-0 snap-start items-center transition-opacity"
      style={{
        opacity: activeLine !== null && activeLine !== l.broj ? 0.3 : 1,
      }}
    >
      <LineBadge broj={l.broj} className="h-6 w-8" />
    </button>
  )
  return (
    <div className="flex snap-x [scrollbar-width:none] items-center gap-2 overflow-x-auto px-4">
      {day.map((l) => badge(l))}
      <span className="mx-1 h-6 w-px shrink-0 bg-hairline-strong" />
      {night.map((l) => badge(l))}
    </div>
  )
}

/** Mobile: one scrolling row of badges; opens to the full list. */
export function MobileLegend(props: LegendProps) {
  const [open, setOpen] = useState(false)
  const active = props.lines.find((l) => l.broj === props.activeLine)
  return (
    <div
      data-ui
      data-chrome
      className="absolute right-3 bottom-3 left-3 z-10 border border-hairline-strong bg-ground sm:hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 pt-3 pb-1"
      >
        <span className="truncate font-mono text-label text-ink-faint">
          {active
            ? lineName(active.terminals).toLowerCase()
            : "tramvajske linije"}
        </span>
        {open ? (
          <IconChevronDownSmall size={16} className="text-ink-muted" />
        ) : (
          <IconChevronTopSmall size={16} className="text-ink-muted" />
        )}
      </button>
      {open ? (
        <div className="max-h-[50svh] overflow-y-auto px-2 pb-3">
          <Column {...props} />
        </div>
      ) : (
        <Strip {...props} />
      )}
    </div>
  )
}
