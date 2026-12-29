/** What scripts/change-maps/build.ts writes to data/promjene/maps/ and
 *  change-map.tsx draws. */

export type LineKind = "same" | "runs" | "new" | "closed"
export type StopKind = "same" | "runs" | "end" | "new" | "closed"
export type LabelKind =
  | "box-new"
  | "box-end"
  | "box-plain"
  | "tag"
  | "tag-same"
  | "say"
  | "stop"
  | "stop-new"
  | "stop-closed"
  | "place"
  | "street"
  | "water"

export interface MapLabel {
  kind: LabelKind
  text: string
  /** Top-left corner; an angle turns the label about its centre. */
  x: number
  y: number
  w: number
  h: number
  angle?: number
  /** Which side of the text touches its stop. Centred when missing. */
  anchor?: "start" | "end"
  /** Line number on a plate under the name. */
  badge?: string
  /** Plain words beside the plate. */
  note?: string
}

/** One frame at 1 unit = 1 CSS pixel. It is cropped to its column, never
 *  scaled. */
export interface MapFrame {
  w: number
  h: number
  lines: Array<{ kind: LineKind; d: string }>
  stops: Array<{ kind: StopKind; x: number; y: number }>
  labels: Array<MapLabel>
}

export type LegendKind = LineKind | "closed-stop" | "new-stop"

export interface ChangeMapData {
  id: string
  alt: string
  phone: MapFrame
  desktop: MapFrame
  /** Empty when the map says it all on the line. */
  legend: Array<{ kind: LegendKind; text: string }>
  /** Shaded with Copernicus elevation data, which asks for a credit. */
  relief?: boolean
  /** What about the drawing is not exact. */
  note?: string
}
