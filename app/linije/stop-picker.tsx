"use client"

import { useEffect, useState } from "react"

import { useMyStop } from "./my-stop"
import { distanceLabel, nearestStop } from "./nearest-stop"
import type { Nearest, Place } from "./nearest-stop"
import { StopQuestion } from "./stop-question"

/** StopQuestion wired to the rider's stop. Location is asked for only on tap. */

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

  // A tap from before React loaded, see early/show.tsx.
  useEffect(() => {
    if (document.querySelector(".peer[data-locating]")) {
      locate()
    }
    // oxlint-disable-next-line react/exhaustive-deps -- once, on arrival
  }, [])

  return (
    <StopQuestion
      stop={stop}
      searching={search.state === "searching"}
      onClear={() => choose(null)}
      onLocate={locate}
    >
      <SearchResult search={search} stop={stop} onPick={choose} />
    </StopQuestion>
  )
}
