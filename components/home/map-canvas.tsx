"use client"

import { useEffect, useRef, useState } from "react"
import { AttributionControl, LngLatBounds, Marker, Popup } from "@/lib/maplibre"
import type {
  ExpressionSpecification,
  GeoJSONSource,
  LayerSpecification,
  MapGeoJSONFeature,
  MapLayerMouseEvent,
  MapLibreMap,
  StyleSpecification,
} from "@/lib/maplibre"
import "maplibre-gl/dist/maplibre-gl.css"
import { IconMinusMedium } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconMinusMedium"
import { IconPlusMedium } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconPlusMedium"

import { color } from "@/lib/design-tokens"
import {
  BASEMAP_BACKGROUND,
  KARTA_CENTER,
  KARTA_ZOOM,
  MAP_STYLE_URL,
} from "@/lib/map-styles"
import { MODE_COLORS, POI_COLORS } from "@/lib/mode-colors"
import { GEOCODE_KIND_META, POI_CATEGORIES } from "@/lib/poi"
import { reachColorStops } from "@/lib/reach-ramp"
import { useMapLibre } from "@/lib/use-maplibre"
import type { LayersState } from "./layers-panel"
import { deShout } from "./reach-state"
import type { LatLon, MapPoi } from "./reach-state"
import { MapTile, MapTileButton } from "./ui"

/**
 * The interactive map. Reach fill + route lines use the editorial palette
 * (lib/reach-ramp + lib/mode-colors) — the same single sources the sidebar
 * legend and journey chips use, so the map and panel always agree.
 */

/** Keep in sync with Tailwind's `md:` (sidebar vs bottom-sheet layouts). */
const MD_BREAKPOINT_PX = 768

/** Interactive dot layers — clicking these picks a POI, not a map point. */
const DOT_LAYERS = ["poi-dots", "bajs-dots"]

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
}

// Reach fill ramp (navy → pale) over the walk-area `time` in seconds — the same
// single source the legend uses (lib/reach-ramp). Clamps at 30 min, as before.
const REACH_FILL = reachColorStops(1800)

/** Basemap label layers that surface earlier while a reach is on screen:
 * [id, zoom with a reach, zoom without]. */
const LABEL_ZOOMS: Array<[string, number, number]> = [
  ["roadname_major", 11, 13],
  ["roadname_pri", 12, 14],
  ["roadname_sec", 13, 15],
  ["roadname_minor", 14, 16],
  ["place_suburbs", 10, 12],
  ["place_hamlet", 10, 12],
  ["place_villages", 8, 10],
]

/** Same basemap tweaks as `/` - hide buildings, surface labels earlier. */
function tweakBasemapForIsochrone(map: MapLibreMap, active: boolean) {
  for (const id of ["building", "building-top"]) {
    if (map.getLayer(id)) {
      setVisibility(map, id, !active)
    }
  }
  for (const [id, earlyZoom, defaultZoom] of LABEL_ZOOMS) {
    const layer = map.getLayer(id)
    const minzoom = active ? earlyZoom : defaultZoom
    if (layer && (layer.minzoom !== minzoom || layer.maxzoom !== 24)) {
      map.setLayerZoomRange(id, minzoom, 24)
    }
  }
}

/** Every setter below repaints even when nothing changed, and each repaint
 * during boot is a full WebGL frame, so they only run on a real change. */
function setVisibility(map: MapLibreMap, id: string, visible: boolean) {
  const value = visible ? "visible" : "none"
  if ((map.getLayoutProperty(id, "visibility") ?? "visible") !== value) {
    map.setLayoutProperty(id, "visibility", value)
  }
}

const appliedData = new WeakMap<GeoJSONSource, GeoJSON.FeatureCollection>()

/** setData re-tiles the source in the worker and repaints, even for an empty
 * collection replacing an empty one. */
function syncSource(
  map: MapLibreMap,
  id: string,
  data: GeoJSON.FeatureCollection | null
) {
  const src = map.getSource<GeoJSONSource>(id)
  const next = data ?? EMPTY_FC
  if (!src || (appliedData.get(src) ?? EMPTY_FC) === next) {
    return
  }
  appliedData.set(src, next)
  void src.setData(next)
}

// Reach borders fade with travel time; under a route they all drop to 0.15.
const BORDER_OPACITY: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["get", "time"],
  600,
  0.7,
  2700,
  0.4,
]

const WALK_AREA_LAYERS: Array<LayerSpecification> = [
  {
    id: "walk-area-fill",
    type: "fill",
    source: "walk-area",
    paint: {
      "fill-color": REACH_FILL,
      "fill-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        0.07,
        14,
        0.04,
        16,
        0,
      ],
    },
  },
  {
    id: "walk-area-border",
    type: "line",
    source: "walk-area",
    paint: {
      "line-color": REACH_FILL,
      "line-width": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        1.5,
        13,
        2,
        16,
        2.5,
      ],
      "line-opacity": BORDER_OPACITY,
    },
    layout: { "line-cap": "round", "line-join": "round" },
  },
]

const ROUTE_LAYERS: Array<LayerSpecification> = [
  {
    id: "route-casing",
    type: "line",
    source: "route",
    paint: {
      "line-color": "#1e293b",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 6, 13, 9, 16, 11],
      "line-opacity": 0.15,
    },
    layout: { "line-cap": "round", "line-join": "round" },
  },
  {
    id: "route-walk",
    type: "line",
    source: "route",
    filter: ["==", ["get", "mode"], "WALK"],
    paint: {
      "line-color": MODE_COLORS.walk,
      "line-width": 3,
      "line-dasharray": [1.5, 2],
    },
    layout: { "line-cap": "round", "line-join": "round" },
  },
  {
    id: "route-bike",
    type: "line",
    source: "route",
    filter: ["==", ["get", "mode"], "BIKE"],
    paint: {
      // Per-leg color (BAJS amber) - matches the sidebar strip/chips.
      "line-color": ["coalesce", ["get", "color"], MODE_COLORS.bike],
      "line-width": 3.5,
      "line-dasharray": [0.8, 1.4],
    },
    layout: { "line-cap": "round", "line-join": "round" },
  },
  {
    id: "route-transit",
    type: "line",
    source: "route",
    filter: [
      "all",
      ["!=", ["get", "mode"], "WALK"],
      ["!=", ["get", "mode"], "BIKE"],
    ],
    paint: {
      // Per-line color from the itinerary (matches the sidebar strip/list).
      "line-color": ["coalesce", ["get", "color"], "#e2e8f0"],
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 5, 16, 7],
    },
    layout: { "line-cap": "round", "line-join": "round" },
  },
]

// POIs outside the current reach fade back - counts in the sidebar refer to
// what's inside the band, the map should agree at a glance.
const IN_REACH_OPACITY: ExpressionSpecification = [
  "case",
  ["==", ["get", "inReach"], false],
  0.25,
  1,
]

function poiFilter(categories: Array<string>): ExpressionSpecification {
  return ["in", ["get", "category"], ["literal", categories]]
}

// Both dot layers start hidden, which is what the layer toggles default to.
const POI_BAJS_LAYERS: Array<LayerSpecification> = [
  {
    id: "poi-dots",
    type: "circle",
    source: "poi",
    filter: poiFilter([]),
    layout: { visibility: "none" },
    paint: {
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        3.5,
        13,
        5.5,
        16,
        7,
      ],
      "circle-color": [
        "match",
        ["get", "category"],
        "hospital",
        POI_COLORS.hospital,
        "school",
        POI_COLORS.school,
        "park",
        POI_COLORS.park,
        "#9aa0a6",
      ],
      "circle-opacity": IN_REACH_OPACITY,
      "circle-stroke-width": 2,
      "circle-stroke-color": color.ground,
      "circle-stroke-opacity": IN_REACH_OPACITY,
    },
  },
  {
    id: "bajs-dots",
    type: "circle",
    source: "bajs",
    layout: { visibility: "none" },
    paint: {
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        3,
        13,
        5,
        16,
        6.5,
      ],
      "circle-color": "#e8883c",
      "circle-stroke-width": 2,
      "circle-stroke-color": color.ground,
    },
  },
]

/**
 * The basemap and every overlay as one style, so the map parses, tiles and
 * paints once instead of re-tiling and repainting for each source and layer
 * added after load. The basemap starts tinted and in its no-reach state; the
 * reach layers sit under the first label layer so text stays on top.
 */
function kartaStyle(
  _previous: StyleSpecification | undefined,
  next: StyleSpecification
): StyleSpecification {
  const labelZoom = new Map(LABEL_ZOOMS.map(([id, , zoom]) => [id, zoom]))
  const basemap = next.layers.map((layer): LayerSpecification => {
    if (layer.type === "background") {
      return {
        ...layer,
        paint: { ...layer.paint, "background-color": BASEMAP_BACKGROUND },
      }
    }
    const minzoom = labelZoom.get(layer.id)
    return minzoom === undefined ? layer : { ...layer, minzoom, maxzoom: 24 }
  })
  const firstLabel = basemap.findIndex((l) => l.type === "symbol")
  const split = firstLabel === -1 ? basemap.length : firstLabel
  const empty = { type: "geojson", data: EMPTY_FC } as const
  return {
    ...next,
    sources: {
      ...next.sources,
      "walk-area": empty,
      route: empty,
      poi: empty,
      bajs: empty,
    },
    layers: [
      ...basemap.slice(0, split),
      ...WALK_AREA_LAYERS,
      ...basemap.slice(split),
      ...ROUTE_LAYERS,
      ...POI_BAJS_LAYERS,
    ],
  }
}

function dataBounds(fc: GeoJSON.FeatureCollection): LngLatBounds | null {
  const bounds = new LngLatBounds()
  for (const f of fc.features) {
    const g = f.geometry
    if (g.type === "MultiPolygon") {
      for (const poly of g.coordinates) {
        for (const pt of poly[0]) {
          bounds.extend([pt[0], pt[1]])
        }
      }
    } else if (g.type === "LineString") {
      for (const pt of g.coordinates) {
        bounds.extend([pt[0], pt[1]])
      }
    }
  }
  return bounds.isEmpty() ? null : bounds
}

function markerElement(className: string, inner: string): HTMLDivElement {
  const el = document.createElement("div")
  el.className = className
  el.innerHTML = inner
  return el
}

/** Same origin marker as `/` (green dot + ping ring). */
function makeOriginMarker() {
  return new Marker({
    element: markerElement(
      "origin-marker",
      '<div class="origin-marker-dot"></div><div class="origin-marker-ring"></div>'
    ),
  })
}

/** Same destination dot as `/` (small slate circle). */
function makeDestMarker() {
  return new Marker({
    element: markerElement("dest-dot-marker", ""),
  })
}

function useMapInstance(onMapClick: (p: LatLon) => void) {
  const [ready, setReady] = useState(false)

  const onMapClickRef = useRef(onMapClick)
  useEffect(() => {
    onMapClickRef.current = onMapClick
  }, [onMapClick])

  const { containerRef, mapRef } = useMapLibre(
    {
      style: MAP_STYLE_URL,
      transformStyle: kartaStyle,
      center: KARTA_CENTER,
      zoom: KARTA_ZOOM,
    },
    (map) => {
      map.addControl(new AttributionControl({ compact: true }), "bottom-right")
      map.on("load", () => {
        setReady(true)
      })
      map.on("click", (e) => {
        // Dot clicks open the POI popup (usePoiInteractions) — don't also
        // treat them as a bare map click that would silently start a route.
        const dotLayers = DOT_LAYERS.filter((l) => map.getLayer(l))
        if (
          dotLayers.length > 0 &&
          map.queryRenderedFeatures(e.point, { layers: dotLayers }).length > 0
        ) {
          return
        }
        onMapClickRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng })
      })
      return () => {
        setReady(false)
      }
    },
    []
  )

  return { containerRef, mapRef, ready }
}

/** Keeps a marker in sync with a point; creates/removes it as needed. */
function useMarker(
  mapRef: React.RefObject<MapLibreMap | null>,
  point: LatLon | null,
  make: () => Marker
) {
  const markerRef = useRef<Marker | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }
    if (!point) {
      markerRef.current?.remove()
      markerRef.current = null
      return
    }
    markerRef.current ??= make()
    markerRef.current.setLngLat([point.lon, point.lat]).addTo(map)
    // oxlint-disable-next-line react/exhaustive-deps -- make is stable
  }, [mapRef, point])
}

/** Toggleable layers: POI dots (per category) + BAJS stations (spec §5). */
function useLayerSync(
  mapRef: React.RefObject<MapLibreMap | null>,
  ready: boolean,
  layers: LayersState,
  pois: Array<MapPoi> | null,
  bajs: GeoJSON.FeatureCollection | null
) {
  // Rebuild + upload the source only when the POI data itself changes —
  // not on a category toggle (which just re-filters the same features).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    syncSource(
      map,
      "poi",
      pois
        ? {
            type: "FeatureCollection",
            features: pois.map((p) => ({
              type: "Feature" as const,
              // Flat props only — GeoJSON feature state can't hold objects.
              properties: {
                category: p.category,
                name: p.name,
                inReach: p.inReach,
                photoThumb: p.photo?.thumb ?? null,
                photoPage: p.photo?.page ?? null,
                photoCredit: p.photo?.credit ?? null,
              },
              geometry: {
                type: "Point" as const,
                coordinates: [p.lon, p.lat],
              },
            })),
          }
        : null
    )
  }, [mapRef, ready, pois])

  // Category toggles are two cheap GL calls — no data rebuild.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    const enabled = POI_CATEGORIES.map((c) => c.key).filter(
      (k) => layers.poi[k]
    )
    const filter = poiFilter(enabled)
    if (JSON.stringify(map.getFilter("poi-dots")) !== JSON.stringify(filter)) {
      map.setFilter("poi-dots", filter)
    }
    setVisibility(map, "poi-dots", enabled.length > 0)
  }, [mapRef, ready, layers.poi])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    syncSource(map, "bajs", bajs)
    setVisibility(map, "bajs-dots", layers.bajs)
  }, [mapRef, ready, layers.bajs, bajs])
}

type DotPhoto = { thumb: string; page: string; credit: string }
type DotInfo = { name: string | null; sub: string; photo: DotPhoto | null }

/** Feature props are flat strings/numbers; anything else reads as empty. */
function propText(v: unknown): string {
  return typeof v === "string" || typeof v === "number" ? String(v) : ""
}

/** Title + context line (+ photo) for a clicked/hovered dot. */
function describeDot(f: MapGeoJSONFeature): DotInfo {
  const p = f.properties
  const thumb = propText(p.photoThumb)
  const name = propText(p.name)
  const photo = thumb
    ? {
        thumb,
        page: propText(p.photoPage),
        credit: propText(p.photoCredit),
      }
    : null
  if (f.layer.id === "bajs-dots") {
    const bikes =
      p.bikesAvailable === null || p.bikesAvailable === undefined
        ? "?"
        : propText(p.bikesAvailable)
    return {
      name: name ? deShout(name) : null,
      sub: `bajs stanica · ${bikes} bic.`,
      photo,
    }
  }
  const meta = GEOCODE_KIND_META.get(String(p.category))
  return {
    name: name || null,
    sub: (meta?.label ?? "") + (p.inReach === false ? " · izvan dosega" : ""),
    photo,
  }
}

type PopupOpts = {
  /** Show the Commons photo + credit (click popup only — not hover). */
  withPhoto?: boolean
  action?: { label: string; onClick: () => void }
}

/** Popup content — name + context, plus optional photo/credit/action.
 * textContent throughout (never innerHTML: OSM + Commons strings). */
function dotPopupEl(
  info: DotInfo,
  fallbackTitle: string,
  opts: PopupOpts = {}
): HTMLDivElement {
  const root = document.createElement("div")
  root.className = "flex flex-col"
  const photo = opts.withPhoto ? info.photo : null
  if (photo) {
    root.style.width = "232px"
    const img = document.createElement("img")
    img.src = photo.thumb
    img.alt = info.name ?? ""
    img.loading = "lazy"
    img.className = "block h-[120px] w-full bg-surface object-cover"
    root.append(img)
  }

  const body = document.createElement("div")
  body.className = "flex flex-col px-3.5 py-3"
  const title = document.createElement("span")
  title.className = "font-heros text-body leading-5 text-ink"
  title.textContent = info.name ?? fallbackTitle
  body.append(title)
  if (info.sub) {
    const sub = document.createElement("span")
    sub.className = "mt-0.5 font-mono text-label text-ink-faint"
    sub.textContent = info.sub
    body.append(sub)
  }
  if (opts.action) {
    const btn = document.createElement("button")
    btn.type = "button"
    btn.className =
      "mt-2.5 border border-hairline-strong px-3 py-2 text-left font-mono text-label text-zg-blue transition-colors duration-150 hover:bg-row-tint"
    btn.textContent = opts.action.label
    btn.addEventListener("click", opts.action.onClick)
    body.append(btn)
  }
  if (photo && photo.credit) {
    const credit = document.createElement("a")
    credit.href = photo.page
    credit.target = "_blank"
    credit.rel = "noopener noreferrer"
    credit.title = photo.credit
    credit.className =
      "mt-2 block max-w-full truncate font-mono text-label text-ink-faint transition-colors duration-150 hover:text-ink-muted"
    credit.textContent = `© ${photo.credit}`
    body.append(credit)
  }

  root.append(body)
  return root
}

/**
 * Dot affordances (POI + BAJS): pointer cursor, hover tooltip, and a click
 * popup with an explicit routing action — a dot click answers "what is
 * this?" instead of silently starting a route.
 */
const POPUP_OPTS = {
  closeButton: false,
  className: "reach-popup",
  offset: 12,
  maxWidth: "260px",
} as const

/** Resolve the hovered/clicked dot feature + its geo coords. */
function dotFeatureAt(e: MapLayerMouseEvent) {
  const f = e.features?.[0]
  if (!f) {
    return null
  }
  if (f.geometry.type !== "Point") {
    return null
  }
  const [lon, lat] = f.geometry.coordinates
  const coords: [number, number] = [lon, lat]
  return { f, coords }
}

function dotActionEl(
  hit: NonNullable<ReturnType<typeof dotFeatureAt>>,
  action: Popup,
  originRef: React.RefObject<LatLon | null>,
  pickRef: React.RefObject<(p: LatLon, name?: string) => void>
) {
  const info = describeDot(hit.f)
  return dotPopupEl(info, "bez imena", {
    withPhoto: true,
    action: {
      label: originRef.current ? "Postavi kao odredište" : "Kreni odavde",
      onClick: () => {
        action.remove()
        pickRef.current?.(
          { lat: hit.coords[1], lon: hit.coords[0] },
          info.name ?? undefined
        )
      },
    },
  })
}

/**
 * Wire hover + click popups onto the dot layers; returns a teardown.
 * Hover shows the full card minus the button (photo + name + category +
 * credit); the button is click-only so the cursor never has to travel off
 * the dot to reach it. A dwell guard defers the photo load, so a fast
 * mouse-sweep across the dense dot field doesn't fire dozens of requests.
 */
function bindDotPopups(
  map: MapLibreMap,
  originRef: React.RefObject<LatLon | null>,
  pickRef: React.RefObject<(p: LatLon, name?: string) => void>
): () => void {
  const hover = new Popup(POPUP_OPTS)
  const action = new Popup(POPUP_OPTS)
  const canvas = map.getCanvas()
  let dwellTimer: ReturnType<typeof setTimeout> | null = null
  let hoverKey: string | null = null
  const clearDwell = () => {
    if (dwellTimer) {
      clearTimeout(dwellTimer)
    }
    dwellTimer = null
  }

  const onMove = (e: MapLayerMouseEvent) => {
    canvas.style.cursor = "pointer"
    if (action.isOpen()) {
      return
    }
    const hit = dotFeatureAt(e)
    if (!hit) {
      return
    }
    const key = hit.coords.join(",")
    // already shown/pending for this dot
    if (key === hoverKey) {
      return
    }
    hoverKey = key
    clearDwell()
    const info = describeDot(hit.f)
    const show = () => {
      hover
        .setLngLat(hit.coords)
        .setDOMContent(dotPopupEl(info, "bez imena", { withPhoto: true }))
        .addTo(map)
    }
    // Instant for plain dots; brief dwell only when a photo would load.
    if (info.photo) {
      dwellTimer = setTimeout(show, 150)
    } else {
      show()
    }
  }
  const onLeave = () => {
    canvas.style.cursor = ""
    clearDwell()
    hoverKey = null
    hover.remove()
  }
  const onClick = (e: MapLayerMouseEvent) => {
    const hit = dotFeatureAt(e)
    if (!hit) {
      return
    }
    clearDwell()
    hoverKey = null
    hover.remove()
    const el = dotActionEl(hit, action, originRef, pickRef)
    action.setLngLat(hit.coords).setDOMContent(el).addTo(map)
  }

  for (const id of DOT_LAYERS) {
    map.on("mousemove", id, onMove)
    map.on("mouseleave", id, onLeave)
    map.on("click", id, onClick)
  }
  return () => {
    clearDwell()
    hover.remove()
    action.remove()
    canvas.style.cursor = ""
    for (const id of DOT_LAYERS) {
      map.off("mousemove", id, onMove)
      map.off("mouseleave", id, onLeave)
      map.off("click", id, onClick)
    }
  }
}

function usePoiInteractions(
  mapRef: React.RefObject<MapLibreMap | null>,
  ready: boolean,
  origin: LatLon | null,
  onPoiPick: (p: LatLon, name?: string) => void
) {
  const originRef = useRef(origin)
  const pickRef = useRef(onPoiPick)
  useEffect(() => {
    originRef.current = origin
    pickRef.current = onPoiPick
  }, [origin, onPoiPick])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    return bindDotPopups(map, originRef, pickRef)
  }, [mapRef, ready])
}

/** Sidebar-aware on desktop, sheet-aware on mobile (spec §9). */
function fitPadding(map: MapLibreMap, forRoute: boolean) {
  const c = map.getContainer()
  const mobile = c.clientWidth < MD_BREAKPOINT_PX
  if (mobile) {
    // Reach rests behind only the 56px answer bar, so frame it into the lower
    // screen; a route auto-opens the sheet to ~0.62, so clear that instead.
    return forRoute
      ? {
          left: 30,
          right: 30,
          top: 90,
          bottom: Math.round(c.clientHeight * 0.6),
        }
      : { left: 30, right: 30, top: 100, bottom: 132 }
  }
  return forRoute
    ? { left: 440, top: 80, right: 80, bottom: 80 }
    : { left: 420, top: 60, right: 60, bottom: 60 }
}

/** Sync reach + route GeoJSON into the map and frame the active data. */
function useDataSync(
  mapRef: React.RefObject<MapLibreMap | null>,
  ready: boolean,
  walkArea: GeoJSON.FeatureCollection | null,
  route: GeoJSON.FeatureCollection | null,
  doseg: boolean
) {
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    syncSource(map, "walk-area", walkArea)
    tweakBasemapForIsochrone(map, Boolean(walkArea?.features.length))
    if (walkArea && walkArea.features.length > 0 && !route) {
      const bounds = dataBounds(walkArea)
      if (bounds) {
        map.fitBounds(bounds, {
          padding: fitPadding(map, false),
          duration: 600,
          maxZoom: 13.5,
        })
      }
    }
  }, [mapRef, walkArea, ready, route])

  // Same dimming as `/` — fill hides, borders drop to 0.15 under a route.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) {
      return
    }
    const hasRoute = Boolean(route?.features.length)
    setVisibility(map, "walk-area-fill", !hasRoute && doseg)
    setVisibility(map, "walk-area-border", doseg)
    const borderOpacity = hasRoute ? 0.15 : BORDER_OPACITY
    if (
      JSON.stringify(
        map.getPaintProperty("walk-area-border", "line-opacity")
      ) !== JSON.stringify(borderOpacity)
    ) {
      map.setPaintProperty("walk-area-border", "line-opacity", borderOpacity)
    }
    syncSource(map, "route", route)
    if (route && route.features.length > 0) {
      const bounds = dataBounds(route)
      if (bounds) {
        map.fitBounds(bounds, {
          padding: fitPadding(map, true),
          duration: 600,
          maxZoom: 15,
        })
      }
    }
  }, [mapRef, route, ready, doseg])
}

function ZoomControl({
  mapRef,
}: {
  mapRef: React.RefObject<MapLibreMap | null>
}) {
  return (
    <MapTile className="absolute bottom-6 left-6 z-20 hidden flex-col md:left-[404px] md:flex">
      <MapTileButton
        label="Približi kartu"
        onClick={() => {
          mapRef.current?.zoomIn()
        }}
        className="size-[34px] border-b border-hairline text-ink-2"
      >
        <IconPlusMedium size={18} />
      </MapTileButton>
      <MapTileButton
        label="Udalji kartu"
        onClick={() => {
          mapRef.current?.zoomOut()
        }}
        className="size-[34px] text-ink-2"
      >
        <IconMinusMedium size={18} />
      </MapTileButton>
    </MapTile>
  )
}

export function MapCanvas({
  walkArea,
  route,
  origin,
  dest,
  layers,
  pois,
  bajs,
  onMapClick,
  onPoiPick,
}: {
  walkArea: GeoJSON.FeatureCollection | null
  route: GeoJSON.FeatureCollection | null
  origin: LatLon | null
  dest: LatLon | null
  layers: LayersState
  pois: Array<MapPoi> | null
  bajs: GeoJSON.FeatureCollection | null
  onMapClick: (p: LatLon) => void
  onPoiPick: (p: LatLon, name?: string) => void
}) {
  const { containerRef, mapRef, ready } = useMapInstance(onMapClick)
  useMarker(mapRef, origin, makeOriginMarker)
  useMarker(mapRef, dest, makeDestMarker)
  useDataSync(mapRef, ready, walkArea, route, layers.doseg)
  useLayerSync(mapRef, ready, layers, pois, bajs)
  usePoiInteractions(mapRef, ready, origin, onPoiPick)

  return (
    <>
      {/* NB: not `absolute inset-0` — maplibre's stylesheet forces
          `.maplibregl-map { position: relative }`, which would zero the height. */}
      <div
        ref={containerRef}
        className="h-full w-full"
        role="region"
        aria-label="Interaktivna karta dosega javnog prijevoza"
      />
      <ZoomControl mapRef={mapRef} />
    </>
  )
}
