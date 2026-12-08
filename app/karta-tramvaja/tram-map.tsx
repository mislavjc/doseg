"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { IconArrowLeft } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowLeft"
import { IconLayersTwo } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconLayersTwo"
import { IconMinusSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconMinusSmall"
import { IconPlusSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconPlusSmall"

import type { TramMapData } from "@/lib/tram-map-data"
import { cn } from "@/lib/utils"
import { fitView, widestView } from "./framing"
import { DEFAULT_LAYERS, LayersPanel } from "./layers"
import type { Layers } from "./layers"
import { DesktopLegend, MobileLegend } from "./legend"
import { LiveChip } from "./live-chip"
import { STALE_S, useAge, useLiveTrams } from "./live"
import type { LiveState } from "./live"
import { useLod } from "./lod"
import { MapSvg } from "./map-svg"
import { useTracks } from "./tracks"
import { screenOf } from "./screen"
import type { Rect, Screen } from "./screen"
import { StopPanel } from "./stop-panel"
import { TramCard } from "./tram-card"
import { Trams } from "./trams"
import { usePanZoom } from "./use-pan-zoom"

const BUTTON =
  "flex size-11 items-center justify-center text-ink-2 hover:bg-row-tint"

function Controls({
  onZoom,
  layersOpen,
  onLayers,
}: {
  onZoom: (factor: number) => void
  layersOpen: boolean
  onLayers: () => void
}) {
  const box = "flex flex-col border border-hairline-strong bg-ground"
  return (
    <div
      data-ui
      data-chrome
      className="absolute top-4 right-3 z-10 flex flex-col gap-2 sm:right-4"
    >
      <div className={box}>
        <button
          type="button"
          onClick={() => onZoom(1.3)}
          className={BUTTON}
          aria-label="Povećaj"
        >
          <IconPlusSmall size={16} />
        </button>
        <div className="h-px bg-hairline-strong" />
        <button
          type="button"
          onClick={() => onZoom(1 / 1.3)}
          className={BUTTON}
          aria-label="Smanji"
        >
          <IconMinusSmall size={16} />
        </button>
      </div>
      <div className={box}>
        <button
          type="button"
          onClick={onLayers}
          aria-expanded={layersOpen}
          aria-label="Slojevi karte"
          className={cn(BUTTON, layersOpen && "bg-row-tint text-zg-blue")}
        >
          <IconLayersTwo size={16} />
        </button>
      </div>
    </div>
  )
}

function Header() {
  return (
    <header
      data-ui
      data-chrome
      className="absolute top-4 left-3 z-10 flex h-[54px] items-center gap-4 border border-hairline-strong bg-ground px-4 sm:left-4"
    >
      <Link
        href="/"
        className="flex items-center gap-1.5 font-mono text-label text-zg-blue hover:text-navy"
      >
        <IconArrowLeft size={16} />
        doseg
      </Link>
      <span className="h-5 w-px bg-hairline-strong" />
      <h1 className="text-head font-bold text-ink">Karta tramvajskih linija</h1>
    </header>
  )
}

function useEscape(onEscape: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onEscape()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onEscape])
}

/** The page chrome's boxes and the screen edges, so names under them hide. */
function useChrome(ref: React.RefObject<HTMLDivElement | null>) {
  const [rects, setRects] = useState<Array<Rect>>([])
  useEffect(() => {
    const el = ref.current
    if (!el) {
      return
    }
    const measure = () => {
      const o = el.getBoundingClientRect()
      const far = 1e5
      const next: Array<Rect> = [
        [-far, -far, 0, far],
        [o.width, -far, far, far],
        [-far, -far, far, 0],
        [-far, o.height, far, far],
        ...[...el.querySelectorAll("[data-chrome]")].map((c): Rect => {
          const r = c.getBoundingClientRect()
          return [
            r.left - o.left - 4,
            r.top - o.top - 4,
            r.right - o.left + 4,
            r.bottom - o.top + 4,
          ]
        }),
      ]
      setRects((p) => (JSON.stringify(p) === JSON.stringify(next) ? p : next))
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(el)
    const mutate = new MutationObserver(() => {
      for (const c of el.querySelectorAll("[data-chrome]")) {
        resize.observe(c)
      }
      measure()
    })
    mutate.observe(el, { childList: true })
    return () => {
      resize.disconnect()
      mutate.disconnect()
    }
  }, [ref])
  return rects
}

function useSelection() {
  const [activeLine, setActiveLine] = useState<string | null>(null)
  const [activeStop, setActiveStop] = useState<string | null>(null)
  const [tram, setTram] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const clear = useCallback(() => {
    setActiveStop(null)
    setActiveLine(null)
    setTram(null)
  }, [])
  useEscape(clear)
  const toggleLine = useCallback(
    (broj: string) => setActiveLine((p) => (p === broj ? null : broj)),
    []
  )
  return {
    activeLine,
    toggleLine,
    activeStop,
    setActiveStop,
    tram,
    setTram,
    hovered,
    setHovered,
    clear,
  }
}

type Selection = ReturnType<typeof useSelection>

function LiveMap({
  container,
  mapRef,
  data,
  view,
  screen,
  sel,
  layers,
  live,
  stale,
  moving,
}: {
  container: React.RefObject<HTMLDivElement | null>
  mapRef: React.RefObject<SVGSVGElement | null>
  data: TramMapData
  moving: boolean
  view: { x: number; y: number; s: number }
  screen: Screen
  sel: Selection
  layers: Layers
  live: LiveState
  stale: boolean
}) {
  const lod = useLod(screen.k)
  const tracks = useTracks(data, lod)
  const chrome = useChrome(container)
  const trams = live.status === "live" && layers.uzivo ? live.trams : []
  const { setTram, setActiveStop } = sel
  const onStop = useCallback(
    (id: string) => {
      setTram(null)
      setActiveStop((p) => (p === id ? null : id))
    },
    [setTram, setActiveStop]
  )
  return (
    <MapSvg
      mapRef={mapRef}
      data={data}
      view={view}
      lod={lod}
      screen={screen}
      chrome={chrome}
      activeLine={sel.activeLine}
      activeStop={sel.activeStop}
      layers={layers}
      onSelect={onStop}
    >
      {lod && (
        <Trams
          lod={lod}
          screen={screen}
          tracks={tracks}
          trams={trams}
          offset={live.status === "live" ? live.offset : 0}
          stale={stale}
          paused={moving}
          activeLine={sel.activeLine}
          selected={sel.tram}
          hovered={sel.hovered}
          onSelect={(id) => {
            sel.setActiveStop(null)
            sel.setTram((p) => (p === id ? null : id))
          }}
          onHover={sel.setHovered}
        />
      )}
    </MapSvg>
  )
}

function Panels({
  data,
  sel,
  live,
  age,
  layers,
  setLayers,
  layersOpen,
  setLayersOpen,
}: {
  data: TramMapData
  sel: Selection
  live: LiveState
  age: number | null
  layers: Layers
  setLayers: (l: Layers) => void
  layersOpen: boolean
  setLayersOpen: (open: boolean) => void
}) {
  const station = data.stations.find((s) => s.id === sel.activeStop)
  const tram =
    live.status === "live" && layers.uzivo
      ? live.trams.find((t) => t.id === sel.tram)
      : undefined
  const feedTime = live.status === "live" ? live.feedTime : null
  return (
    <>
      {station && (
        <StopPanel
          station={station}
          lines={data.lines}
          slug={data.slugs[station.id]}
          onClose={() => sel.setActiveStop(null)}
          onToggleLine={sel.toggleLine}
        />
      )}
      {tram && !layersOpen && (
        <TramCard
          tram={tram}
          now={feedTime !== null && age !== null ? feedTime + age : null}
          onClose={() => sel.setTram(null)}
        />
      )}
      {layersOpen && (
        <LayersPanel
          layers={layers}
          onChange={setLayers}
          onClose={() => setLayersOpen(false)}
        />
      )}
    </>
  )
}

export function TramMap({ data }: { data: TramMapData }) {
  const {
    containerRef,
    mapRef,
    view,
    moving,
    size,
    onDown,
    onMove,
    onUp,
    zoomBy,
    home,
  } = usePanZoom(fitView(data), widestView(data))
  const screen = screenOf(data, view, size.width || 1, size.height || 1)
  const sel = useSelection()
  const [layers, setLayers] = useState<Layers>(DEFAULT_LAYERS)
  const [layersOpen, setLayersOpen] = useState(false)
  const live = useLiveTrams(data, layers.uzivo)
  const age = useAge(
    live.status === "live" ? live.feedTime : null,
    live.status === "live" ? live.offset : 0
  )
  return (
    <div
      ref={containerRef}
      className="relative h-svh min-h-0 w-full cursor-grab touch-none overflow-hidden bg-ground select-none active:cursor-grabbing"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={(e) => {
        if (onUp(e)) {
          sel.setActiveStop(null)
          sel.setTram(null)
        }
      }}
      onPointerCancel={(e) => {
        onUp(e)
      }}
    >
      <LiveMap
        container={containerRef}
        mapRef={mapRef}
        data={data}
        view={view}
        screen={screen}
        sel={sel}
        layers={layers}
        live={live}
        stale={age !== null && age > STALE_S}
        moving={moving}
      />
      <Header />
      {layers.uzivo && <LiveChip live={live} age={age} />}
      <Controls
        onZoom={zoomBy}
        layersOpen={layersOpen}
        onLayers={() => setLayersOpen((p) => !p)}
      />
      <DesktopLegend
        lines={data.lines}
        activeLine={sel.activeLine}
        onToggleLine={sel.toggleLine}
        showReset={
          sel.activeLine !== null ||
          sel.activeStop !== null ||
          sel.tram !== null
        }
        onReset={() => {
          sel.clear()
          home()
        }}
      />
      <MobileLegend
        lines={data.lines}
        activeLine={sel.activeLine}
        onToggleLine={sel.toggleLine}
      />
      <Panels
        data={data}
        sel={sel}
        live={live}
        age={age}
        layers={layers}
        setLayers={setLayers}
        layersOpen={layersOpen}
        setLayersOpen={setLayersOpen}
      />
    </div>
  )
}
