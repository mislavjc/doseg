"use client"

import { useEffect, useRef, useState } from "react"

import type { Tram } from "./live"

/** Dead reckoning runs at most this long past a fix before the tram waits. */
const HORIZON_S = 40
/** Seconds the shown position takes to close most of the gap to the estimate. */
const LAG_S = 0.7
/** Gaps past which a tram jumps instead of gliding (in u): a new trip or a bad fix. */
const SNAP_AHEAD = 3
const SNAP_BACK = 1.5

/**
 * Where the tram should be now: its fix moved on at its speed, never past
 * the next stop, where it waits for the next fix as a tram would.
 */
function estimate(t: Tram, now: number, last: number) {
  const run = Math.min(Math.max(0, now - t.ts), HORIZON_S) * t.v
  const stop =
    t.dir > 0
      ? Math.min(Math.floor(t.u + 1e-6) + 1, last)
      : Math.max(Math.ceil(t.u - 1e-6) - 1, 0)
  const u = t.u + t.dir * run
  return t.dir > 0 ? Math.min(u, stop) : Math.max(u, stop)
}

function reduced() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
}

/**
 * Each tram's shown station parameter, moved every frame towards its
 * estimate so trams glide continuously, take a new fix in over about a
 * second and never slide backwards. They hold during a pan or zoom, so
 * the map redraws once a frame, not twice. With reduced motion they sit at
 * their fixes.
 */
export function useGlide(
  trams: Array<Tram>,
  offset: number,
  lastIndex: (broj: string) => number,
  paused: boolean
) {
  const [shown, setShown] = useState(() => new Map<string, number>())
  const latest = useRef(shown)
  const [still] = useState(reduced)
  const hold = useRef(paused)
  useEffect(() => {
    hold.current = paused
  }, [paused])
  useEffect(() => {
    if (still) {
      return
    }
    let raf = 0
    let then = performance.now()
    const step = (at: number) => {
      const dt = Math.min(0.25, (at - then) / 1000)
      if (hold.current) {
        then = at
      } else if (dt >= 1 / 40) {
        then = at
        const now = Date.now() / 1000 + offset
        const next = new Map<string, number>()
        for (const t of trams) {
          const goal = estimate(t, now, lastIndex(t.broj))
          const x = latest.current.get(t.id)
          const gap = x === undefined ? 0 : (goal - x) * t.dir
          if (x === undefined || gap > SNAP_AHEAD || gap < -SNAP_BACK) {
            next.set(t.id, goal)
          } else {
            const move = Math.max(0, gap) * (1 - Math.exp(-dt / LAG_S))
            next.set(t.id, x + t.dir * move)
          }
        }
        latest.current = next
        setShown(next)
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [trams, offset, lastIndex, still])
  return still ? new Map(trams.map((t) => [t.id, t.u])) : shown
}
