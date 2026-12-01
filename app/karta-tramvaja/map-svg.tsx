"use client"

import { memo } from "react"

import type { TramMapData } from "@/lib/tram-map-data"
import { tramLineColor } from "@/lib/tram-lines"
import { FADE, StationLabels } from "./labels"
import type { View } from "./use-pan-zoom"

const DIM = 0.12
/** Street hairline opacity per fade step, nearest the network first. */
const STREET_FADE = [1, 0.55, 0.25]

type Station = TramMapData["stations"][number]

function StationMark({ s, lw }: { s: Station; lw: number }) {
  const { x1, y1, x2, y2, broj } = s.mark
  if (s.kind === "interchange") {
    return (
      <g stroke="var(--ink)">
        <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={lw} />
        {[
          [x1, y1],
          [x2, y2],
        ].map(([cx, cy]) => (
          <circle
            key={`${cx},${cy}`}
            cx={cx}
            cy={cy}
            r={lw * 1.4}
            fill="var(--ground)"
            strokeWidth={lw * 0.6}
          />
        ))}
      </g>
    )
  }
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={broj === null ? "var(--ink)" : tramLineColor(broj)}
      strokeWidth={s.kind === "terminal" ? lw : lw - 1}
    />
  )
}

interface LayerProps {
  data: TramMapData
  activeLine: string | null
  activeStop: string | null
  onSelect: (id: string) => void
}

function Lines({ data, activeLine }: Pick<LayerProps, "data" | "activeLine">) {
  const night = data.lines.find((l) => l.isNight && l.broj === activeLine)
  return (
    <g fill="none" strokeLinejoin="round">
      {data.lines
        .filter((l) => !l.isNight)
        .map((l) => (
          <path
            key={l.broj}
            d={l.d}
            stroke={tramLineColor(l.broj)}
            strokeWidth={data.lineWidth - 1}
            opacity={activeLine === null || activeLine === l.broj ? 1 : DIM}
            className="transition-opacity duration-200"
          />
        ))}
      {night && (
        <path d={night.d} stroke="var(--navy)" strokeWidth={data.lineWidth} />
      )}
    </g>
  )
}

function Stations({ data, activeLine, activeStop, onSelect }: LayerProps) {
  const onLine = (s: Station) =>
    activeLine === null || s.lines.includes(activeLine)
  return (
    <g>
      {data.stations.map((s) => (
        <g
          key={s.id}
          opacity={onLine(s) ? 1 : FADE}
          className="transition-opacity duration-200"
        >
          <StationMark s={s} lw={data.lineWidth} />
        </g>
      ))}
      {data.stations.map((s) => (
        <circle
          key={s.id}
          data-ui
          cx={s.x}
          cy={s.y}
          r={activeStop === s.id ? 13 : 11}
          fill="transparent"
          stroke={activeStop === s.id ? "var(--zg-blue)" : "none"}
          strokeWidth={2}
          className="cursor-pointer"
          aria-label={s.name}
          onClick={(e) => {
            e.stopPropagation()
            onSelect(s.id)
          }}
        />
      ))}
    </g>
  )
}

/**
 * The schematised city (scripts/build-tram-map-basemap.ts): main streets as
 * hairlines that fade away from the network, landmarks and water as flat
 * blue fills, all quiet under the lines. Hairlines stay 1px: the
 * non-scaling stroke undoes the view box, --hairline-width the CSS zoom.
 */
function Background({ bg }: { bg: TramMapData["background"] }) {
  return (
    <g data-background aria-hidden>
      <path
        d={bg.oldTown}
        fill="var(--blue-wash)"
        stroke="var(--blue-pale)"
        style={{ strokeWidth: "var(--hairline-width)" }}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={bg.parks}
        fillRule="evenodd"
        style={{
          fill: "color-mix(in srgb, var(--blue-pale) 40%, transparent)",
        }}
      />
      <path d={bg.water} fillRule="evenodd" fill="var(--sava)" />
      <g
        fill="none"
        stroke="var(--ink-ghost)"
        style={{ strokeWidth: "var(--hairline-width)" }}
      >
        {bg.streets.map((d, i) => (
          <path
            key={d.slice(0, 24)}
            d={d}
            opacity={STREET_FADE[i]}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
    </g>
  )
}

const Layers = memo(function Layers(props: LayerProps) {
  const { data } = props
  return (
    <>
      <Background bg={data.background} />
      <path
        d={data.river.d}
        fill="none"
        stroke="var(--sava)"
        strokeWidth={data.river.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Lines data={data} activeLine={props.activeLine} />
      <Stations {...props} />
    </>
  )
})

export function MapSvg({
  view,
  k,
  ...props
}: LayerProps & { view: View; k: number }) {
  const [x, y, w, h] = props.data.viewBox
  return (
    <svg
      viewBox={`${x} ${y} ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      overflow="visible"
      className="h-full w-full"
      role="img"
      aria-label="Shematska karta tramvajskih linija"
      style={{
        ["--hairline-width" as string]: 1 / view.s,
        transform: `translate(${view.x}px,${view.y}px) scale(${view.s})`,
        transformOrigin: "0 0",
        willChange: "transform",
      }}
    >
      <Layers {...props} />
      <StationLabels data={props.data} k={k} activeLine={props.activeLine} />
    </svg>
  )
}
