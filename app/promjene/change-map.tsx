"use client"

import dynamic from "next/dynamic"

import { MountWhenNear } from "@/components/mount-when-near"

import type { ChangeMapData } from "./lib"

const HEIGHT = "h-[clamp(360px,44vw,580px)] w-full"

// Code-split maplibre-gl out of the pages that show a map; MountWhenNear holds
// the chunk fetch until the map is 200px from the viewport, and LazyDiffMap
// still defers WebGL init until it scrolls in.
const LazyDiffMap = dynamic(
  () => import("./diff-map").then((m) => m.LazyDiffMap),
  { ssr: false, loading: () => <div className={HEIGHT} /> }
)

/** The map of one change, before and after. The only place that knows how it is
 *  drawn: everything it shows is in `map`. */
export function ChangeMap({
  map,
  label,
}: {
  map: ChangeMapData
  label: string
}) {
  return (
    <MountWhenNear fallback={<div className={HEIGHT} />} rootMargin="200px">
      <LazyDiffMap map={map} label={label} />
    </MountWhenNear>
  )
}
