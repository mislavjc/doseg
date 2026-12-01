"use client"

import { memo, useMemo } from "react"

import type { TramMapData } from "@/lib/tram-map-data"
import {
  LEADING,
  labelAt,
  labelFont,
  labelLines,
  obstacles,
  placeLabels,
} from "./label-placement"

export const FADE = 0.25
/** Placement re-runs every sixteenth of a zoom doubling. */
const STEPS = 16

/**
 * Station names in screen space at true size: termini and interchanges in
 * 16px Heros Bold, other stops in 12px Geist Mono, each right beside its
 * mark or hidden (label-placement.ts).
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
    () =>
      placeLabels(data.stations, obs, 2 ** (step / STEPS), 2 ** (0.5 / STEPS)),
    [data.stations, obs, step]
  )
  return (
    <g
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
        const tick = s.kind === "tick"
        return (
          <text
            key={s.id}
            transform={`translate(${at.x} ${at.y}) scale(${1 / k})`}
            fontFamily={tick ? "var(--font-mono)" : "var(--font-heros)"}
            fontSize={labelFont(s, c).size}
            fontWeight={tick ? 400 : 700}
            opacity={
              activeLine === null || s.lines.includes(activeLine) ? 1 : FADE
            }
            className="transition-opacity duration-200"
          >
            {labelLines(s, c).map((line, i) => (
              <tspan key={line} x={0} dy={i === 0 ? 0 : LEADING}>
                {line}
              </tspan>
            ))}
          </text>
        )
      })}
    </g>
  )
})
