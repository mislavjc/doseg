"use client"

import { useState } from "react"
import { IconLayersThree } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconLayersThree"

import { useCloseOnEscape } from "@/hooks/use-close-on-escape"
import { POI_CATEGORIES } from "@/lib/poi"
import type { MapPoiCategory } from "@/lib/poi"
import {
  CheckSquare,
  DropdownPanel,
  DropdownSection,
  MapTile,
  MapTileButton,
  PoiDot,
} from "./ui"

/**
 * Layers control (Paper "Slojevi V2 — brojevi + kategorije", spec §5).
 * The panel doubles as the legend: every row carries its map color + count.
 */

export type LayersState = {
  doseg: boolean
  poi: Record<MapPoiCategory, boolean>
  bajs: boolean
}

export const DEFAULT_LAYERS: LayersState = {
  doseg: true,
  poi: { hospital: false, school: false, park: false },
  bajs: false,
}

function activeCount(layers: LayersState): number {
  const poiOn = Object.values(layers.poi).some(Boolean)
  return Number(layers.doseg) + Number(poiOn) + Number(layers.bajs)
}

function LayerRow({
  state,
  label,
  meta,
  onToggle,
}: {
  state: "on" | "off" | "mixed"
  label: string
  meta?: React.ReactNode
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center gap-2.5 py-[9px] pr-4 pl-4 text-left transition-colors duration-150 hover:bg-row-tint"
    >
      <CheckSquare state={state} />
      <span
        className={`grow font-heros text-body leading-5 ${
          state === "off" ? "text-ink-muted" : "text-ink"
        }`}
      >
        {label}
      </span>
      {meta !== null && meta !== undefined && (
        <span className="font-mono text-label text-ink-faint">{meta}</span>
      )}
    </button>
  )
}

/** Category sub-row — lives inside the left-rule group under its parent. */
function SubRow({
  on,
  colorClass,
  label,
  meta,
  onToggle,
}: {
  on: boolean
  colorClass: string
  label: string
  meta?: React.ReactNode
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center gap-2.5 py-[7px] pr-4 pl-[17px] text-left transition-colors duration-150 hover:bg-row-tint"
    >
      <span className={`flex ${on ? "" : "opacity-35"}`}>
        <PoiDot colorClass={colorClass} />
      </span>
      <span
        className={`grow font-heros text-body ${
          on ? "text-ink-2" : "text-ink-faint"
        }`}
      >
        {label}
      </span>
      {meta !== null && meta !== undefined && (
        <span
          className={`font-mono text-label ${
            on ? "text-ink-muted" : "text-ink-faint/70"
          }`}
        >
          {meta}
        </span>
      )}
    </button>
  )
}

function PanelBody({
  layers,
  onChange,
  km2,
  poiCounts,
  bajsCount,
}: {
  layers: LayersState
  onChange: (l: LayersState) => void
  km2: number | null
  poiCounts: Record<string, number> | null
  bajsCount: number | null
}) {
  const poiStates = Object.values(layers.poi)
  const poiState: "on" | "off" | "mixed" = poiStates.every(Boolean)
    ? "on"
    : poiStates.some(Boolean)
      ? "mixed"
      : "off"
  return (
    <DropdownPanel className="top-full right-0 mt-1.5 max-h-[calc(100dvh-env(safe-area-inset-top)-180px)] w-[272px] origin-top-right overflow-y-auto pb-1.5">
      <DropdownSection label="slojevi karte" />
      <LayerRow
        state={layers.doseg ? "on" : "off"}
        label="Doseg"
        meta={km2 === null ? undefined : `${Math.round(km2)} km²`}
        onToggle={() => onChange({ ...layers, doseg: !layers.doseg })}
      />
      <LayerRow
        state={poiState}
        label="Ustanove"
        onToggle={() => {
          const next = poiState !== "on"
          onChange({
            ...layers,
            poi: { hospital: next, school: next, park: next },
          })
        }}
      />
      <div className="mb-1 ml-[21px] border-l border-hairline">
        {POI_CATEGORIES.map((row) => (
          <SubRow
            key={row.key}
            on={layers.poi[row.key]}
            colorClass={row.colorClass}
            label={row.label}
            meta={poiCounts ? (poiCounts[row.key] ?? 0) : undefined}
            onToggle={() =>
              onChange({
                ...layers,
                poi: { ...layers.poi, [row.key]: !layers.poi[row.key] },
              })
            }
          />
        ))}
      </div>
      <LayerRow
        state={layers.bajs ? "on" : "off"}
        label="BAJS stanice"
        meta={bajsCount ?? undefined}
        onToggle={() => onChange({ ...layers, bajs: !layers.bajs })}
      />
    </DropdownPanel>
  )
}

export function LayersControl({
  layers,
  onChange,
  km2,
  poiCounts,
  bajsCount,
  variant = "label",
}: {
  layers: LayersState
  onChange: (l: LayersState) => void
  km2: number | null
  poiCounts: Record<string, number> | null
  bajsCount: number | null
  variant?: "label" | "icon"
}) {
  const [open, setOpen] = useState(false)
  const n = activeCount(layers)
  useCloseOnEscape(open, () => setOpen(false))

  return (
    <div className="relative">
      <MapTile>
        <MapTileButton
          onClick={() => setOpen((o) => !o)}
          label={variant === "icon" ? "Slojevi" : undefined}
          className={
            variant === "icon" ? "size-11" : "gap-2 px-[13px] py-[9px]"
          }
        >
          <IconLayersThree
            size={variant === "icon" ? 20 : 16}
            className="shrink-0 text-ink-muted"
          />
          {variant === "label" && (
            <span className="font-heros text-body text-ink-2">
              Slojevi{n > 0 ? ` · ${n}` : ""}
            </span>
          )}
        </MapTileButton>
      </MapTile>
      {open && (
        <>
          <button
            type="button"
            aria-label="Zatvori"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-20 cursor-default"
          />
          <PanelBody
            layers={layers}
            onChange={onChange}
            km2={km2}
            poiCounts={poiCounts}
            bajsCount={bajsCount}
          />
        </>
      )}
    </div>
  )
}
