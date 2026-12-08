"use client"

import { IconCheckmark1Small } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconCheckmark1Small"
import { IconCrossSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconCrossSmall"

import { cn } from "@/lib/utils"

export interface Layers {
  uzivo: boolean
  kvartovi: boolean
  kvartNames: boolean
  sava: boolean
  stopNames: boolean
  nocne: boolean
}

export const DEFAULT_LAYERS: Layers = {
  uzivo: true,
  kvartovi: true,
  kvartNames: true,
  sava: true,
  stopNames: true,
  nocne: false,
}

const Box = ({ children }: { children: React.ReactNode }) => (
  <span className="flex h-4 w-6 items-center justify-center">{children}</span>
)

const ROWS: Array<{
  key: keyof Layers
  label: string
  indent?: boolean
  swatch: React.ReactNode
}> = [
  {
    key: "uzivo",
    label: "uživo",
    swatch: (
      <Box>
        <span className="size-2 rounded-full bg-zg-blue" />
      </Box>
    ),
  },
  {
    key: "kvartovi",
    label: "kvartovi",
    swatch: (
      <span className="flex h-4 w-6 gap-0.5">
        <span className="flex-1 bg-hairline" />
        <span className="flex-1 bg-surface" />
      </span>
    ),
  },
  {
    key: "kvartNames",
    label: "imena kvartova",
    indent: true,
    swatch: (
      <Box>
        <span className="font-heros text-label text-ink-faint">Aa</span>
      </Box>
    ),
  },
  {
    key: "sava",
    label: "Sava",
    swatch: (
      <Box>
        <span className="h-2 w-6 bg-sava" />
      </Box>
    ),
  },
  {
    key: "stopNames",
    label: "imena stajališta",
    swatch: (
      <Box>
        <span className="font-heros text-label font-bold text-ink">Aa</span>
      </Box>
    ),
  },
  {
    key: "nocne",
    label: "noćne linije",
    swatch: (
      <Box>
        <span className="w-6 border-t-2 border-dashed border-navy" />
      </Box>
    ),
  },
]

function LayerRows({
  layers,
  onChange,
}: {
  layers: Layers
  onChange: (l: Layers) => void
}) {
  return (
    <div className="flex flex-col py-2">
      {ROWS.map((r) => {
        const on = layers[r.key]
        const off = r.indent === true && !layers.kvartovi
        return (
          <button
            type="button"
            key={r.key}
            role="switch"
            aria-checked={on}
            disabled={off}
            onClick={() => onChange({ ...layers, [r.key]: !on })}
            className={cn(
              "flex items-center gap-3 px-4 py-2 text-left hover:bg-row-tint",
              r.indent && "pl-10",
              off && "opacity-40"
            )}
          >
            {r.swatch}
            <span className="flex-1 text-body text-ink-2">{r.label}</span>
            <span
              className={cn(
                "flex size-4 items-center justify-center border",
                on
                  ? "border-zg-blue bg-zg-blue text-ground"
                  : "border-hairline-strong"
              )}
            >
              {on && <IconCheckmark1Small size={16} />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Desktop: a popover beside the control column. Mobile: a bottom sheet. */
export function LayersPanel({
  layers,
  onChange,
  onClose,
}: {
  layers: Layers
  onChange: (l: Layers) => void
  onClose: () => void
}) {
  return (
    <div
      data-ui
      data-chrome
      className="absolute inset-x-0 bottom-0 z-30 border-t border-hairline-strong bg-ground pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:top-4 sm:right-[76px] sm:bottom-auto sm:w-80 sm:border"
    >
      <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
        <h2 className="font-mono text-label text-ink-faint">slojevi karte</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zatvori"
          className="text-ink-muted hover:text-ink"
        >
          <IconCrossSmall size={16} />
        </button>
      </div>
      <LayerRows layers={layers} onChange={onChange} />
    </div>
  )
}
