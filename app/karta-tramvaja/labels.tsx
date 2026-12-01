"use client"

import { memo, useMemo } from "react"

import type { TramMapData } from "@/lib/tram-map-data"
import { labelAt, obstacles, placeLabels } from "./label-placement"

export const FADE = 0.25
/** Placement re-runs every sixteenth of a zoom doubling. */
const STEPS = 16

/**
 * Station names in screen space: 16px Heros at every zoom, bold at
 * interchanges and termini, placed clear of lines, marks and each other
 * (label-placement.ts).
 */
export const StationLabels = memo(function StationLabels({
  data,
  k,
  activeLine,
}: {
  data: TramMapData
  /** Screen pixels per map unit. */
  k: number
  activeLine: string | null
}) {
  const obs = useMemo(() => obstacles(data), [data])
  const step = Math.round(Math.log2(k) * STEPS)
  const placed = useMemo(
    () => placeLabels(data.stations, obs, 2 ** (step / STEPS)),
    [data.stations, obs, step]
  )
  return (
    <g
      fontFamily="var(--font-heros)"
      fontSize={16}
      fill="var(--ink)"
      stroke="var(--ground)"
      strokeWidth={4}
      strokeLinejoin="round"
      paintOrder="stroke"
      className="pointer-events-none select-none"
    >
      {data.stations.map((s) => {
        const c = placed.get(s.id)
        if (c === undefined) {
          return null
        }
        const at = labelAt(s, c, k, data.lineWidth)
        return (
          <text
            key={s.id}
            transform={`translate(${at.x} ${at.y}) scale(${1 / k})`}
            fontWeight={s.kind === "tick" ? 400 : 700}
            opacity={
              activeLine === null || s.lines.includes(activeLine) ? 1 : FADE
            }
            className="transition-opacity duration-200"
          >
            {s.name}
          </text>
        )
      })}
    </g>
  )
})
