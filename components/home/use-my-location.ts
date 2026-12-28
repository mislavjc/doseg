"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import type { LatLon } from "./reach-state"

type LocationStatus = "idle" | "locating" | "denied" | "unavailable" | "outside"

/** Around every ZET stop. A point beyond this box can't have a reach, so the
 * map stays where it is instead of flying off to another city. */
const COVERAGE = { south: 45.55, north: 45.97, west: 15.7, east: 16.3 }

const inCoverage = (p: LatLon) =>
  p.lat > COVERAGE.south &&
  p.lat < COVERAGE.north &&
  p.lon > COVERAGE.west &&
  p.lon < COVERAGE.east

/** The browser's location as a starting point. Only `locate`, called from a
 * tap, ever asks for it. A fix that lands after the rider picked another
 * origin is dropped. */
export function useMyLocation(
  origin: LatLon | null,
  onLocate: (p: LatLon) => void
) {
  const [status, setStatus] = useState<LocationStatus>("idle")
  const [prevOrigin, setPrevOrigin] = useState(origin)
  if (prevOrigin !== origin) {
    setPrevOrigin(origin)
    setStatus("idle")
  }

  const originRef = useRef(origin)
  useEffect(() => {
    originRef.current = origin
  }, [origin])

  const locate = useCallback(() => {
    const startedFrom = originRef.current
    const settle = (next: LocationStatus, p?: LatLon) => {
      if (originRef.current !== startedFrom) {
        return
      }
      setStatus(next)
      if (p) {
        onLocate(p)
      }
    }
    setStatus("locating")
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const p = { lat: coords.latitude, lon: coords.longitude }
        if (inCoverage(p)) {
          settle("idle", p)
        } else {
          settle("outside")
        }
      },
      (error) =>
        settle(
          error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"
        ),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
    )
  }, [onLocate])

  return { status, locate }
}

export type MyLocation = ReturnType<typeof useMyLocation>
