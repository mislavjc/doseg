"use client"

import { memo } from "react"

import type { TramMapData } from "@/lib/tram-map-data"
import { tramLineColor } from "@/lib/tram-lines"
import { cn } from "@/lib/utils"
import type { Lod } from "./lod"
import { LodLabels } from "./labels"
import type { Layers } from "./layers"
import type { Rect, Screen } from "./screen"
import { transformOf } from "./use-pan-zoom"
import type { View } from "./use-pan-zoom"

/** Other lines when one is selected, after the live board spec (row D). */
export const DIM = 0.3

/** The K ground (kvart washes, the octilinear Sava), strands and marks. */
const Drawing = memo(function Drawing({
  lod,
  activeLine,
  layers,
}: {
  lod: Lod
  activeLine: string | null
  layers: Layers
}) {
  const night = lod.night.filter((l) => layers.nocne || l.broj === activeLine)
  return (
    <g>
      <clipPath id="tram-map-frame">
        <rect width={lod.width} height={lod.height} />
      </clipPath>
      <g
        clipPath="url(#tram-map-frame)"
        className={cn(
          !layers.kvartovi && "[&_[data-layer=kvartovi]]:hidden",
          !layers.sava && "[&_[data-layer=sava]]:hidden"
        )}
        dangerouslySetInnerHTML={{ __html: lod.ground }}
      />
      <g fill="none" strokeLinejoin="round" strokeLinecap="butt">
        {lod.strands.map((l) => (
          <path
            key={l.broj}
            d={l.d}
            stroke={tramLineColor(l.broj)}
            className="transition-opacity duration-200"
            strokeWidth={lod.strand}
            opacity={activeLine === null || activeLine === l.broj ? 1 : DIM}
          />
        ))}
        <path
          d={lod.seams}
          stroke="var(--ground)"
          strokeWidth={1}
          opacity={activeLine === null ? 1 : DIM}
        />
      </g>
      <g
        opacity={activeLine === null ? 1 : DIM}
        className="transition-opacity duration-200"
        dangerouslySetInnerHTML={{ __html: lod.marks }}
      />
      {night.map((l) => (
        <path
          key={l.broj}
          d={l.d}
          fill="none"
          stroke="var(--navy)"
          strokeWidth={2}
          strokeDasharray="6 4"
          strokeLinejoin="round"
        />
      ))}
    </g>
  )
})

type Station = TramMapData["stations"][number]

/** Invisible tap targets over the stations, in map units. */
const StationTargets = memo(function StationTargets({
  stations,
  activeStop,
  onSelect,
}: {
  stations: Array<Station>
  activeStop: string | null
  onSelect: (id: string) => void
}) {
  return (
    <g>
      {stations.map((s) => (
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
})

export function MapSvg({
  mapRef,
  data,
  view,
  lod,
  screen,
  chrome,
  activeLine,
  activeStop,
  layers,
  onSelect,
  children,
}: {
  mapRef: React.RefObject<SVGSVGElement | null>
  data: TramMapData
  view: View
  lod: Lod | null
  screen: Screen
  chrome: Array<Rect>
  activeLine: string | null
  activeStop: string | null
  layers: Layers
  onSelect: (id: string) => void
  children?: React.ReactNode
}) {
  const [x, y, w, h] = data.viewBox
  return (
    <svg
      ref={mapRef}
      viewBox={`${x} ${y} ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      overflow="visible"
      className="h-full w-full"
      role="img"
      aria-label="Shematska karta tramvajskih linija"
      style={{
        transform: transformOf(view),
        transformOrigin: "0 0",
        willChange: "transform",
      }}
    >
      {lod && (
        <g transform={`scale(${1 / lod.k}) translate(${-lod.ox} ${-lod.oy})`}>
          <Drawing lod={lod} activeLine={activeLine} layers={layers} />
          <LodLabels
            lod={lod}
            screen={screen}
            chrome={chrome}
            activeLine={activeLine}
            data={data}
            layers={layers}
          />
          {children}
        </g>
      )}
      <StationTargets
        stations={data.stations}
        activeStop={activeStop}
        onSelect={onSelect}
      />
    </svg>
  )
}
