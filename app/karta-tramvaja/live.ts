"use client"

import { useEffect, useRef, useState } from "react"

import { responseJson } from "@/lib/json"
import type { TramMapData } from "@/lib/tram-map-data"

/**
 * ZET's feed moves every ~10 s and answers 429 to anything faster, so the
 * server fetches it at most every 10 s and the page asks every 5 s.
 */
const POLL_MS = 5000
/** A position older than this reads as stale. */
export const STALE_S = 90
/** How far off its line a tram may be (metres) and still be drawn on it. */
const MAX_OFF_M = 350
/** Metres per second: an average tram run with its stops, and the most a fix pair may claim. */
const CRUISE = 6
const TOP = 14

interface FeedVehicle {
  tripId: string
  vehicleId: string | null
  routeId: string | null
  lat: number
  lon: number
  timestamp: number | null
  delay: number | null
  lastStopId: string | null
}

interface Feed {
  feedTime: number | null
  serverTime: number
  vehicles: Array<FeedVehicle>
}

/**
 * A tram at its last fix on the schematic: u is the station index along its
 * line plus the fraction to the next, ts the fix time in feed seconds, v its
 * speed in u per second towards dir.
 */
export interface Tram {
  id: string
  trip: string
  broj: string
  u: number
  ts: number
  v: number
  dir: 1 | -1
  next: string
  towards: string
  delay: number | null
}

export type LiveState =
  | { status: "loading" }
  | { status: "none" }
  | {
      status: "live"
      trams: Array<Tram>
      feedTime: number
      /** Feed seconds minus Date.now() seconds. */
      offset: number
    }

const KX = 111_320 * Math.cos((45.8 * Math.PI) / 180)
const KY = 110_540
type LatLon = [number, number]

const metres = (a: LatLon, b: LatLon) =>
  Math.hypot((b[1] - a[1]) * KX, (b[0] - a[0]) * KY)

/** Nearest segment between consecutive stations of a line, as u and metres. */
function fit(geo: Array<LatLon>, lat: number, lon: number) {
  const q = [lon * KX, lat * KY]
  let best = { u: 0, d: Infinity }
  for (let i = 0; i + 1 < geo.length; i++) {
    const [ax, ay] = [geo[i][1] * KX, geo[i][0] * KY]
    const [bx, by] = [geo[i + 1][1] * KX, geo[i + 1][0] * KY]
    const [dx, dy] = [bx - ax, by - ay]
    const t = Math.max(
      0,
      Math.min(
        1,
        ((q[0] - ax) * dx + (q[1] - ay) * dy) / (dx * dx + dy * dy || 1)
      )
    )
    const d = Math.hypot(ax + t * dx - q[0], ay + t * dy - q[1])
    if (d < best.d) {
      best = { u: i + t, d }
    }
  }
  return best
}

/** Heading along the line: from motion between fixes, else from the terminus the trip names. */
function heading(u: number, before: Tram | undefined, lastAt: number): 1 | -1 {
  if (before && Math.abs(u - before.u) > 0.02) {
    return u > before.u ? 1 : -1
  }
  if (lastAt >= 0 && Math.abs(lastAt - u) > 0.5) {
    return lastAt > u ? 1 : -1
  }
  return before?.dir ?? 1
}

/**
 * Speed in u per second: from the last two fixes when they agree with the
 * heading, else a cruising speed over the current segment; smoothed so one
 * noisy fix cannot fling a tram.
 */
function speed(
  u: number,
  ts: number,
  dir: 1 | -1,
  segM: number,
  before: Tram | undefined
) {
  const cruise = CRUISE / segM
  if (!before || before.dir !== dir) {
    return cruise
  }
  const dt = ts - before.ts
  const du = (u - before.u) * dir
  if (dt < 3 || dt > 120 || du < 0) {
    return before.v
  }
  return 0.5 * before.v + 0.5 * Math.min(du / dt, TOP / segM)
}

function place(
  data: TramMapData,
  v: FeedVehicle,
  now: number,
  before: Tram | undefined
): Tram | null {
  const line = data.lines.find((l) => l.broj === v.routeId)
  if (!line || line.stations.length < 2) {
    return null
  }
  const id = v.vehicleId ?? v.tripId
  const ts = v.timestamp ?? now
  const same = before && before.trip === v.tripId ? before : undefined
  if (same && same.ts === ts) {
    return { ...same, delay: v.delay }
  }
  const geo = line.stations.map((sid): LatLon => data.geo[sid] ?? [0, 0])
  const { u, d } = fit(geo, v.lat, v.lon)
  if (d > MAX_OFF_M) {
    return null
  }
  const last = v.lastStopId?.split("_")[0]
  const dir = heading(
    u,
    same,
    last === undefined ? -1 : line.stations.indexOf(last)
  )
  const i = Math.min(Math.floor(u), geo.length - 2)
  const name = (sid: string) => data.names[sid] ?? sid
  const nextAt = dir > 0 ? Math.min(i + 1, geo.length - 1) : i
  return {
    id,
    trip: v.tripId,
    broj: line.broj,
    u,
    ts,
    v: speed(u, ts, dir, Math.max(80, metres(geo[i], geo[i + 1])), same),
    dir,
    next: name(line.stations[nextAt]),
    towards: name(
      dir > 0 ? (line.stations.at(-1) ?? line.stations[0]) : line.stations[0]
    ),
    delay: v.delay,
  }
}

/** Polls /api/vehicles and keeps each tram's last fix, for heading and speed. */
export function useLiveTrams(data: TramMapData, enabled: boolean) {
  const [state, setState] = useState<LiveState>({ status: "loading" })
  const prev = useRef(new Map<string, Tram>())
  useEffect(() => {
    if (!enabled) {
      return
    }
    let live = true
    const poll = async () => {
      try {
        const res = await fetch("/api/vehicles", { cache: "no-store" })
        const feed = await responseJson<Feed>(res)
        const trams = feed.vehicles
          .map((v) =>
            place(
              data,
              v,
              feed.serverTime,
              prev.current.get(v.vehicleId ?? v.tripId)
            )
          )
          .filter((t): t is Tram => t !== null)
        if (!live) {
          return
        }
        prev.current = new Map(trams.map((t) => [t.id, t]))
        setState(
          trams.length === 0 || feed.feedTime === null
            ? { status: "none" }
            : {
                status: "live",
                trams,
                feedTime: feed.feedTime,
                offset: feed.serverTime - Date.now() / 1000,
              }
        )
      } catch {
        if (live) {
          setState((s) => (s.status === "live" ? s : { status: "none" }))
        }
      }
    }
    void poll()
    const id = setInterval(() => void poll(), POLL_MS)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [data, enabled])
  return state
}

/** Seconds since the feed's timestamp, ticking once a second. */
export function useAge(feedTime: number | null, offset: number) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now() / 1000)
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])
  if (now === null || feedTime === null) {
    return null
  }
  return Math.max(0, Math.round(now + offset - feedTime))
}
