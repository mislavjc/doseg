"use client"

import { useCallback } from "react"

import { tramLineColor } from "@/lib/tram-lines"
import { badgeInk } from "./line-badge"
import { useGlide } from "./glide"
import type { Tram } from "./live"
import type { Track } from "./tracks"
import { pointAt } from "./tracks"
import type { Lod } from "./lod"
import { DIM } from "./map-svg"
import type { Screen } from "./screen"

type Tracks = Map<string, Track>

/** Dots shrink below this zoom (px per map unit) and keep 60% at the widest. */
const FULL_K = 0.3

function Tag({ broj }: { broj: string }) {
  const w = broj.length > 1 ? 22 : 16
  return (
    <g transform="translate(6 -22)">
      <rect width={w} height={16} fill={tramLineColor(broj)} />
      <text
        x={w / 2}
        y={12}
        textAnchor="middle"
        className="font-mono"
        fontSize={12}
        fill={badgeInk(broj)}
      >
        {broj}
      </text>
    </g>
  )
}

/** The selected tram: a halo and its heading, the only arrow on the map. */
function Heading({ ux, uy, broj }: { ux: number; uy: number; broj: string }) {
  const [nx, ny] = [-uy, ux]
  const shape = [
    [-6, -3.5],
    [2.5, -3.5],
    [6.5, 0],
    [2.5, 3.5],
    [-6, 3.5],
  ]
  const pts = shape
    .map(([a, b]) => `${a * ux + b * nx},${a * uy + b * ny}`)
    .join(" ")
  return (
    <>
      <circle
        r={11}
        fill="var(--ground)"
        fillOpacity={0.9}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />
      <polygon
        points={pts}
        fill={tramLineColor(broj)}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />
    </>
  )
}

/**
 * Live trams as quiet dots on their own strands. Tags only for the
 * selected or hovered tram and the selected line's trams; the arrow only
 * on the selected one.
 */
export function Trams({
  lod,
  screen,
  tracks,
  trams,
  offset,
  stale,
  paused,
  activeLine,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  lod: Lod
  screen: Screen
  tracks: Tracks
  trams: Array<Tram>
  offset: number
  stale: boolean
  /** A pan or zoom is running: trams hold still until it ends. */
  paused: boolean
  activeLine: string | null
  selected: string | null
  hovered: string | null
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const last = useCallback(
    (broj: string) => (tracks.get(broj)?.stations.length ?? 1) - 1,
    [tracks]
  )
  const shown = useGlide(trams, offset, last, paused)
  const f = screen.k / lod.k
  const r = 5 * Math.min(1, Math.max(0.6, screen.k / FULL_K))
  const placed = trams.flatMap((t) => {
    const track = tracks.get(t.broj)
    return track ? [{ t, p: pointAt(track, shown.get(t.id) ?? t.u) }] : []
  })
  const order = (id: string) => (id === selected ? 2 : id === hovered ? 1 : 0)
  placed.sort((a, b) => order(a.t.id) - order(b.t.id))
  return (
    <g opacity={stale ? 0.45 : 1}>
      {placed.map(({ t, p }) => {
        const on = activeLine === null || activeLine === t.broj
        const isSel = t.id === selected
        return (
          <g
            key={t.id}
            transform={`translate(${p.x} ${p.y}) scale(${1 / f})`}
            opacity={on ? 1 : DIM}
          >
            {isSel ? (
              <Heading ux={p.ux * t.dir} uy={p.uy * t.dir} broj={t.broj} />
            ) : (
              <circle
                r={r}
                fill={tramLineColor(t.broj)}
                stroke="var(--ink)"
                strokeOpacity={0.8}
                strokeWidth={1.5}
              />
            )}
            {(isSel || t.id === hovered || activeLine === t.broj) && (
              <Tag broj={t.broj} />
            )}
            <circle
              data-ui
              r={12}
              fill="transparent"
              className="cursor-pointer"
              aria-label={`tramvaj ${t.broj}`}
              onPointerEnter={() => onHover(t.id)}
              onPointerLeave={() => onHover(null)}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(t.id)
              }}
            />
          </g>
        )
      })}
    </g>
  )
}
