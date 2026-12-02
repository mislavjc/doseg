/**
 * The schematic ground's geography from committed data alone (DOSE-16 pass
 * 13): the Sava's real centreline (data/karta-tramvaja/sava.json, written by
 * scripts/build-tram-map-basemap.ts) warped onto the drawing and schematised,
 * and the kvarts snapped against that same drawn line, so the river the map
 * shows is the edge every kvart stops at.
 */

import { readJson } from "../json"
import type { Pt } from "./geometry"
import type { Districts } from "./kvart-edges"
import { kvartEdges } from "./kvart-edges"
import { GRID } from "./layout"
import { layoutWarp } from "./osm-shapes"
import { chaikin } from "./river"
import { clearOf, schematise } from "./schematic"
import { vertexRuns } from "@/app/karta-tramvaja/label-placement"

export const SAVA_KM = "data/karta-tramvaja/sava.json"
const LAYOUT = "data/karta-tramvaja/layout.json"
const NETWORK = "data/karta-tramvaja/network.json"

/** The schematic Sava: long runs, few bends, the dip under Novi Zagreb kept. */
const SAVA_LINE = { grid: GRID, tol: 2 * GRID, inner: 18, minRun: 10 * GRID }
/** How far the Sava's centreline stays from a parallel tram, map units. */
const SAVA_CLEAR = 3 * GRID

/** The day network's drawn segments. */
export function tramSegments(
  lines: Array<{ isNight: boolean; d: string }>
): Array<[Pt, Pt]> {
  return lines
    .filter((l) => !l.isNight)
    .flatMap((l) => vertexRuns(l.d))
    .flatMap((run) =>
      run.slice(1).map(([x, y], i): [Pt, Pt] => [
        { x: run[i][0], y: run[i][1] },
        { x, y },
      ])
    )
}

/** The warp, the drawn Sava and the snapped kvarts for the committed layout. */
export function schematicGround() {
  const { layout, drawn, forward } = layoutWarp(LAYOUT, NETWORK)
  const trams = tramSegments(layout.lines)
  const km = readJson<Array<[number, number]>>(SAVA_KM).map(([x, y]): Pt => ({
    x,
    y,
  }))
  const line = clearOf(
    schematise(
      chaikin(km, 3).map((p) => forward(p)),
      SAVA_LINE
    ),
    trams,
    SAVA_CLEAR,
    GRID
  )
  const districts = readJson<Districts>("data/districts.geojson")
  return {
    layout,
    drawn,
    forward,
    trams,
    km,
    districts,
    savaLine: line,
    ...kvartEdges(districts, forward, { km, line }),
  }
}
