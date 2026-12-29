"use client"

import { useEffect, useRef, useState } from "react"
import type { RefObject } from "react"
import {
  AttributionControl,
  LngLatBounds,
  MapLibreMap,
  Marker,
} from "@/lib/maplibre"
import type {
  ExpressionSpecification,
  LineLayerSpecification,
} from "@/lib/maplibre"
import "maplibre-gl/dist/maplibre-gl.css"
import { MAP_STYLE_URL } from "@/lib/map-styles"
import { MapTile, MapTileButton } from "@/components/home/ui/controls"
import { expandStop, INK, OLD, BLUE, KEPT, GROUND } from "./lib"
import type { ChangeMapData, Pt } from "./lib"

/**
 * Interactive diff map on real CARTO Positron vector tiles. The
 * basemap is muted (POIs hidden, labels faded, paper tint) so the two routes are
 * the only saturated thing. Retired route = dotted slate on a white track,
 * current route = blue on a white casing. Crisp at any zoom; cooperative scroll
 * so the page still scrolls past it.
 */

// Central icons (square-outlined-radius-0-stroke-2): flag = new terminus,
// ban-sign (circle + slash) = discontinued terminus.
const FLAG = "M5 21V15M5 15V3H20L16 9L20 15H5Z"
const BAN =
  "M21 12C21 16.9706 16.9706 21 12 21C9.51472 21 7.26472 19.9926 5.63604 18.364C4.00736 16.7353 3 14.4853 3 12C3 7.02944 7.02944 3 12 3C14.4853 3 16.7353 4.00736 18.364 5.63604C19.9926 7.26472 21 9.51472 21 12Z M18 6L6 18"
type LonLat = [number, number]

const fcLines = (pieces: Array<Array<LonLat>>) => ({
  type: "FeatureCollection" as const,
  features: pieces.map((coordinates) => ({
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates },
  })),
})
const fcPts = (pts: Array<Pt>) => ({
  type: "FeatureCollection" as const,
  features: pts.map((p) => ({
    type: "Feature" as const,
    properties: {},
    geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
  })),
})
/** zoom-interpolated number */
const Z = (a: number, b: number, c: number): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  11,
  a,
  14,
  b,
  16,
  c,
]

function muteBasemap(map: MapLibreMap) {
  if (map.getLayer("background")) {
    map.setPaintProperty("background", "background-color", "#F6F7F9")
  }
  for (const l of map.getStyle().layers ?? []) {
    try {
      if (/poi|airport|housenum|aeroway|ferry/iu.test(l.id)) {
        map.setLayoutProperty(l.id, "visibility", "none")
        continue
      }
      if (l.type === "symbol") {
        map.setPaintProperty(l.id, "text-opacity", 0.6)
        map.setPaintProperty(l.id, "icon-opacity", 0)
      }
      if (l.id === "water") {
        map.setPaintProperty(l.id, "fill-color", "#E7EDF3")
      }
      if (
        /^(park|landcover|wood|grass|wetland)/iu.test(l.id) &&
        l.type === "fill"
      ) {
        map.setPaintProperty(l.id, "fill-opacity", 0.5)
      }
    } catch {
      // layer lacks that property, fine
    }
  }
}

function endpointMarker(
  map: MapLibreMap,
  p: ChangeMapData["ends"][number],
  centerLon: number
) {
  // Icon lives inside the name pill; the pill is offset from the point so the
  // station dot already on the line marks the exact spot.
  const onRight = p.lon > centerLon
  const isNew = p.kind === "new",
    isOld = p.kind === "closed",
    slate = isOld || p.kind === "former"
  const fg = isNew ? "var(--ground)" : slate ? OLD : INK
  const pill = document.createElement("div")
  pill.className = "font-heros font-bold"
  pill.style.cssText =
    `display:inline-flex;align-items:center;gap:6px;padding:5px 10px;white-space:nowrap;pointer-events:none;color:${fg};font-size:16px;line-height:17px;` +
    (isNew
      ? `background:${BLUE};box-shadow:0 1px 3px rgba(15,23,42,.2)`
      : `background:var(--ground);box-shadow:inset 0 0 0 1px ${slate ? "#C5CAD1" : "#C2C7CD"},0 1px 3px rgba(15,23,42,.16)`)
  const path = isNew ? FLAG : isOld ? BAN : null
  if (path) {
    const ic = document.createElement("span")
    ic.style.cssText = `display:flex;flex:0 0 auto;color:${fg}`
    ic.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="${path}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    pill.append(ic)
  }
  const t = document.createElement("span")
  t.textContent = expandStop(p.name)
  pill.append(t)
  new Marker({
    element: pill,
    anchor: onRight ? "right" : "left",
    offset: onRight ? [-12, 0] : [12, 0],
  })
    .setLngLat([p.lon, p.lat])
    .addTo(map)
}

function createMap(container: HTMLDivElement, bounds: LngLatBounds) {
  const map = new MapLibreMap({
    container,
    style: MAP_STYLE_URL,
    center: bounds.getCenter(),
    zoom: 11,
    attributionControl: false,
    cooperativeGestures: true,
    dragRotate: false,
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText":
        "Ctrl + scroll za zum karte",
      "CooperativeGesturesHandler.MacHelpText": "⌘ + scroll za zum karte",
      "CooperativeGesturesHandler.MobileHelpText":
        "Dodirni s dva prsta za pomicanje",
    },
  })
  map.touchZoomRotate.disableRotation()
  return map
}

function fitToBounds(map: MapLibreMap, bounds: LngLatBounds) {
  const w = map.getContainer().clientWidth
  const pad = Math.max(26, Math.min(86, w * 0.1))
  map.fitBounds(bounds, {
    padding: { top: pad * 0.85, bottom: pad + 16, left: pad, right: pad },
    maxZoom: 15.5,
    duration: 0,
  })
}

function addSources(map: MapLibreMap, d: ChangeMapData) {
  const addedNames = new Set(d.added.map((s) => s.name))
  const kept = d.stops.filter((s) => !addedNames.has(s.name))
  map.addSource("old", { type: "geojson", data: fcLines(d.before) })
  map.addSource("new", { type: "geojson", data: fcLines(d.after) })
  map.addSource("kept", { type: "geojson", data: fcPts(kept) })
  map.addSource("removed", { type: "geojson", data: fcPts(d.closed) })
  map.addSource("added", { type: "geojson", data: fcPts(d.added) })
}

function addRouteLayers(map: MapLibreMap, stopConnected: boolean) {
  const round = {
    "line-cap": "round" as const,
    "line-join": "round" as const,
  }
  // retired: white track + slate dots
  map.addLayer({
    id: "old-casing",
    type: "line",
    source: "old",
    paint: {
      "line-color": GROUND,
      "line-width": Z(5, 8.5, 10.5),
      "line-blur": 0.4,
    },
    layout: round,
  })
  map.addLayer({
    id: "old-line",
    type: "line",
    source: "old",
    paint: {
      "line-color": OLD,
      "line-width": Z(3, 4.5, 5.5),
      "line-dasharray": [0, 2.2],
      "line-opacity": 0.92,
    },
    layout: round,
  })
  // current route. Real GTFS shape = bold solid blue on a white casing; a
  // stop-connected schematic = thinner dashed blue, so it reads as "just
  // joins the stops, approximate" and can't be mistaken for a surveyed road.
  const newCasing = stopConnected ? Z(5, 8, 10) : Z(6.5, 11.5, 14.5)
  const newWidth = stopConnected ? Z(2.6, 4, 5) : Z(3.5, 6, 7.5)
  map.addLayer({
    id: "new-casing",
    type: "line",
    source: "new",
    paint: {
      "line-color": GROUND,
      "line-width": newCasing,
      "line-blur": 0.4,
    },
    layout: round,
  })
  const newPaint: LineLayerSpecification["paint"] = {
    "line-color": BLUE,
    "line-width": newWidth,
  }
  if (stopConnected) {
    newPaint["line-dasharray"] = [1.8, 1.3]
  }
  map.addLayer({
    id: "new-line",
    type: "line",
    source: "new",
    paint: newPaint,
    layout: round,
  })
}

function addStationLayers(map: MapLibreMap) {
  // every station: white halo under each, then the ringed dot.
  // kept = hollow gray · removed = hollow slate · added = solid blue (on top)
  const halo = (id: string, src: string) =>
    map.addLayer({
      id,
      type: "circle",
      source: src,
      paint: { "circle-radius": Z(3.6, 5.2, 6.6), "circle-color": GROUND },
    })
  halo("kept-halo", "kept")
  map.addLayer({
    id: "kept-dots",
    type: "circle",
    source: "kept",
    paint: {
      "circle-radius": Z(2.4, 3.6, 4.6),
      "circle-color": GROUND,
      "circle-stroke-color": KEPT,
      "circle-stroke-width": 2,
    },
  })
  halo("removed-halo", "removed")
  map.addLayer({
    id: "removed-dots",
    type: "circle",
    source: "removed",
    paint: {
      "circle-radius": Z(2.4, 3.6, 4.6),
      "circle-color": GROUND,
      "circle-stroke-color": OLD,
      "circle-stroke-width": 2,
    },
  })
  halo("added-halo", "added")
  map.addLayer({
    id: "added-dots",
    type: "circle",
    source: "added",
    paint: {
      "circle-radius": Z(2.8, 4.2, 5.2),
      "circle-color": BLUE,
      "circle-stroke-color": GROUND,
      "circle-stroke-width": 2,
    },
  })
}

function mountDiffMap(
  container: HTMLDivElement,
  data: ChangeMapData,
  mapRef: RefObject<MapLibreMap | null>
) {
  const bounds = new LngLatBounds()
  for (const [lon, lat] of [...data.before, ...data.after].flat()) {
    bounds.extend([lon, lat])
  }

  const map = createMap(container, bounds)
  mapRef.current = map
  map.addControl(new AttributionControl({ compact: true }), "bottom-left")

  map.on("load", () => {
    muteBasemap(map)
    addSources(map, data)
    addRouteLayers(map, data.approximate === true)
    addStationLayers(map)
    for (const end of data.ends) {
      endpointMarker(map, end, bounds.getCenter().lng)
    }
    fitToBounds(map, bounds)
  })

  const ro = new ResizeObserver(() => {
    map.resize()
  })
  ro.observe(container)
  return () => {
    ro.disconnect()
    mapRef.current = null
    map.remove()
  }
}

function ZoomControls({ mapRef }: { mapRef: RefObject<MapLibreMap | null> }) {
  return (
    <MapTile className="absolute right-3 bottom-3 z-[2] flex flex-col">
      <MapTileButton
        label="Približi kartu"
        onClick={() => {
          mapRef.current?.zoomIn()
        }}
        className="size-[34px] border-b border-hairline font-heros text-body text-ink-2"
      >
        +
      </MapTileButton>
      <MapTileButton
        label="Udalji kartu"
        onClick={() => {
          mapRef.current?.zoomOut()
        }}
        className="size-[34px] font-heros text-body text-ink-2"
      >
        −
      </MapTileButton>
    </MapTile>
  )
}

function DiffMap({ map, label }: { map: ChangeMapData; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)

  useEffect(
    () => (ref.current ? mountDiffMap(ref.current, map, mapRef) : undefined),
    [map]
  )

  return (
    <div
      role="img"
      aria-label={label}
      style={{
        position: "relative",
        width: "100%",
        height: "clamp(360px, 44vw, 580px)",
        overflow: "hidden",
      }}
    >
      <div
        ref={ref}
        className="diffmap"
        style={{
          position: "absolute",
          inset: 0,
          boxShadow:
            "inset 0 0 0 1px #E5E8EC, inset 0 0 60px rgba(15,23,42,.05)",
        }}
      />
      <ZoomControls mapRef={mapRef} />
    </div>
  )
}

/**
 * Mounts the live MapLibre map only while it's near the viewport and unmounts it
 * once far away. Each map holds a WebGL context and browsers cap those at ~16, so
 * a page with many before/after maps would otherwise lose contexts; this keeps
 * only the few maps around the viewport alive.
 */
export function LazyDiffMap(props: { map: ChangeMapData; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) {
      return
    }
    const io = new IntersectionObserver(([e]) => setActive(e.isIntersecting), {
      rootMargin: "500px 0px",
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      style={{
        position: "relative",
        width: "100%",
        height: "clamp(360px, 44vw, 580px)",
      }}
    >
      {active ? (
        <DiffMap {...props} />
      ) : (
        <div
          style={{
            position: "absolute",
            inset: 0,
            boxShadow:
              "inset 0 0 0 1px #E5E8EC, inset 0 0 60px rgba(15,23,42,.05)",
            background: "#F6F7F9",
          }}
        />
      )}
    </div>
  )
}
