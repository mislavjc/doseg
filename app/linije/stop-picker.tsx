"use client"

import { useState } from "react"

import { useMyStop } from "./my-stop"
import { distanceLabel, nearestStop } from "./nearest-stop"
import type { Nearest, Place } from "./nearest-stop"

/**
 * The rider's stop above the next departures: a question until they pick one,
 * its name after. Both states are the same height, so a remembered stop moves
 * nothing when it appears. Location is asked for only on tap.
 */

const FAILED = {
  denied:
    "Preglednik ne dopušta pristup lokaciji. Odaberi stanicu s popisa ili dopusti lokaciju u postavkama.",
  unavailable:
    "Lokaciju trenutno nije moguće odrediti. Pokušaj ponovno ili odaberi stanicu s popisa.",
}

/** A result holds only while the stop it was found for (`stop`) stays picked. */
type Search =
  | { state: "idle" }
  | { state: "searching" }
  | { state: "denied" | "unavailable"; stop: string | null }
  | { state: "found"; nearest: Nearest; stop: string | null }

const ACTION =
  "flex h-11 flex-1 items-center justify-center border border-hairline-strong px-2 font-mono text-label text-zg-blue transition-colors hover:border-zg-blue disabled:text-ink-muted"

function SearchResult({
  search,
  stop,
  onPick,
}: {
  search: Search
  stop: string | null
  onPick: (name: string) => void
}) {
  if (search.state === "idle" || search.state === "searching") {
    return null
  }
  if (search.stop !== stop) {
    return null
  }
  if (search.state !== "found") {
    return <p className="pt-3">{FAILED[search.state]}</p>
  }
  const { name, km, sure } = search.nearest
  return sure ? (
    <p className="pt-3">
      {name} je {distanceLabel(km)} od tebe.
    </p>
  ) : (
    <>
      <p className="pt-3">
        Najbliža stanica ove linije je {name}, {distanceLabel(km)} od tebe.
      </p>
      <button
        type="button"
        onClick={() => onPick(name)}
        className="flex min-h-11 items-center text-left font-mono text-label text-zg-blue transition-colors hover:text-navy"
      >
        prikaži polaske sa stanice {name}
      </button>
    </>
  )
}

export function StopPicker({ places }: { places: Array<Place> }) {
  const { stop, choose } = useMyStop()
  const [search, setSearch] = useState<Search>({ state: "idle" })

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setSearch({ state: "unavailable", stop })
      return
    }
    setSearch({ state: "searching" })
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const nearest = nearestStop(places, coords)
        if (!nearest) {
          setSearch({ state: "unavailable", stop })
          return
        }
        const picked = nearest.sure ? nearest.name : stop
        setSearch({ state: "found", nearest, stop: picked })
        if (nearest.sure) {
          choose(picked)
        }
      },
      (error) =>
        setSearch({
          state:
            error.code === error.PERMISSION_DENIED ? "denied" : "unavailable",
          stop,
        }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
    )
  }

  return (
    <div className="border-b border-hairline-strong pt-1.5 pb-3 noscript:hidden">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p
          aria-live="polite"
          className="font-heros text-head font-bold text-ink"
        >
          {stop ?? "Kad dolazi na tvoju stanicu?"}
        </p>
        {stop !== null && (
          <button
            type="button"
            onClick={() => choose(null)}
            className="-mr-3 h-11 shrink-0 px-3 font-mono text-label text-ink-muted transition-colors hover:text-ink"
          >
            ukloni
          </button>
        )}
      </div>
      <div className="flex gap-2.5">
        <a href="#stanice" className={ACTION}>
          {stop === null ? "odaberi s popisa" : "promijeni"}
        </a>
        <button
          type="button"
          onClick={locate}
          disabled={search.state === "searching"}
          className={ACTION}
        >
          {search.state === "searching" ? "tražim te" : "najbliža stanica"}
        </button>
      </div>
      <div role="status" className="font-heros text-body text-ink-2">
        <SearchResult search={search} stop={stop} onPick={choose} />
      </div>
    </div>
  )
}
