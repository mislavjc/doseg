"use client"

import { IconExpand } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconExpand"
import { IconMinimize } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconMinimize"
import { IconQuickSearch } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconQuickSearch"
import Link from "next/link"

import { isLight } from "./labels"

/** The strip of lines: a legend that is also the way to pick one. */
export function LineStrip({
  colours,
  chosen,
  onChoose,
}: {
  colours: Record<string, string>
  chosen: string | null
  onChoose: (broj: string | null) => void
}) {
  return (
    <div role="group" aria-label="linije" className="flex gap-0.5">
      {Object.entries(colours).map(([broj, colour]) => (
        <button
          key={broj}
          type="button"
          aria-pressed={broj === chosen}
          aria-label={`linija ${broj}`}
          onClick={() => onChoose(broj === chosen ? null : broj)}
          className={`h-9 min-w-0 flex-1 font-mono text-label font-bold transition-opacity duration-200 ${isLight(colour) ? "text-ink" : "text-ground"} ${chosen !== null && chosen !== broj ? "opacity-30" : ""}`}
          style={{ background: colour }}
        >
          {broj}
        </button>
      ))}
    </div>
  )
}

export interface NamedStop {
  stop: string
  name: string
}

/** Every stop by name, for whoever would rather not hunt for it on the map. */
function StopPicker({
  stops,
  onPick,
}: {
  stops: Array<NamedStop>
  onPick: (stop: string) => void
}) {
  return (
    <span className="relative flex size-11 items-center justify-center bg-ground text-ink shadow-map has-focus-visible:outline-2 has-focus-visible:outline-zg-blue">
      <IconQuickSearch size={18} />
      <select
        aria-label="nađi stanicu"
        value=""
        onChange={(e) => onPick(e.target.value)}
        className="absolute inset-0 size-full cursor-pointer text-body opacity-0"
      >
        <option value="" disabled>
          Nađi stanicu
        </option>
        {stops.map(({ stop, name }) => (
          <option key={stop} value={stop}>
            {name}
          </option>
        ))}
      </select>
    </span>
  )
}

export function MapHeader({
  stops,
  far,
  onPick,
  onFar,
}: {
  stops: Array<NamedStop>
  far: boolean
  onPick: (stop: string) => void
  onFar: () => void
}) {
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-2 pt-[max(--spacing(2),env(safe-area-inset-top))] *:pointer-events-auto md:p-4">
      <Link
        href="/"
        className="flex h-11 items-center bg-ground px-3 font-mono text-label text-ink shadow-map"
      >
        doseg<span className="text-zg-blue">.hr</span>
      </Link>
      <h1 className="sr-only">Tramvaji u pokretu</h1>
      <span className="ml-auto flex gap-2">
        <StopPicker stops={stops} onPick={onPick} />
        <button
          type="button"
          aria-label={far ? "približi centar" : "cijela mreža"}
          onClick={onFar}
          className="flex size-11 items-center justify-center bg-ground text-ink shadow-map"
        >
          {far ? <IconMinimize size={18} /> : <IconExpand size={18} />}
        </button>
      </span>
    </header>
  )
}
