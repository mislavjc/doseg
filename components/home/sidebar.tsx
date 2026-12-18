"use client"

import {
  ErrorContent,
  GeoButton,
  LjestvicaBlock,
  LoadingContent,
  ReachContent,
  RouteContent,
} from "./panel-content"
import type { PanelContentProps } from "./panel-content"
import { SearchFields } from "./search-fields"
import type { SearchFieldsProps } from "./search-fields"
import { ReachIllustration, RouteIllustration } from "./step-illustrations"
import { BlueAction, Eyebrow, NumberedStep } from "./ui"

function EmptyContent({ onUseMyLocation }: { onUseMyLocation: () => void }) {
  return (
    <>
      <GeoButton onUse={onUseMyLocation} />
      <h2 className="font-heros text-head font-bold text-ink">
        Koliko grada ti je nadohvat za pola sata?
      </h2>
      <div className="flex flex-col gap-[9px]">
        <div className="relative h-[118px] w-full overflow-hidden bg-surface-blue">
          <ReachIllustration />
        </div>
        <NumberedStep
          n="1"
          title="Klikni bilo gdje na karti"
          sub="obojano područje je sve što stigneš za 30 min"
        />
      </div>
      <div className="flex flex-col gap-[9px]">
        <div className="relative h-[118px] w-full overflow-hidden bg-surface-blue">
          <RouteIllustration />
        </div>
        <NumberedStep
          n="2"
          title="Klikni odredište unutar dosega"
          sub="dobiješ rutu: tramvaj, bus, vlak"
        />
      </div>
    </>
  )
}

export function Sidebar({
  panel,
  search,
  minutes,
  onMinutesChange,
  stats,
  poiCounts,
  poiLayers,
  onTogglePoi,
  districtCtx,
  departedAt,
  onBackToReach,
  onRetry,
  onUseMyLocation,
}: PanelContentProps & { search: SearchFieldsProps }) {
  const mode = panel.mode
  const isRoute = "dest" in panel

  return (
    <aside className="absolute inset-y-0 left-0 z-20 hidden w-[380px] flex-col gap-[18px] overflow-hidden border-r border-hairline-strong bg-ground px-[22px] py-[26px] shadow-panel md:flex">
      <Eyebrow>{isRoute ? "ruta · zagreb" : "doseg · zagreb"}</Eyebrow>

      <SearchFields {...search} />

      {/* keyed by mode → enter cross-fade on every state change (spec §10) */}
      <div
        key={mode}
        className="panel-swap flex min-h-0 grow flex-col gap-[18px]"
      >
        {mode === "route" || mode === "route-loading" ? (
          <RouteContent
            itinerary={mode === "route" ? panel.itinerary : null}
            departedAt={departedAt}
            loading={mode === "route-loading"}
          />
        ) : (
          /* header + footer stay pinned; this middle region scrolls */
          <div className="edge-fade flex min-h-0 grow flex-col gap-[18px] overflow-y-auto">
            {mode === "empty" && (
              <EmptyContent onUseMyLocation={onUseMyLocation} />
            )}
            {mode === "loading" && <LoadingContent />}
            {(mode === "error" || mode === "route-error") && (
              <ErrorContent route={mode === "route-error"} onRetry={onRetry} />
            )}
            {mode === "reach" && (
              <ReachContent
                minutes={minutes}
                onMinutesChange={onMinutesChange}
                stats={stats}
                poiCounts={poiCounts}
                poiLayers={poiLayers}
                onTogglePoi={onTogglePoi}
              />
            )}
          </div>
        )}

        {isRoute ? (
          <BlueAction
            onClick={onBackToReach}
            back
            className="mt-auto shrink-0 self-start"
          >
            Natrag na doseg
          </BlueAction>
        ) : (
          <LjestvicaBlock ctx={mode === "empty" ? null : districtCtx} />
        )}
      </div>
    </aside>
  )
}
