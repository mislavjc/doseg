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

/** "plan" is the pale city plan, "negative" the same city on Zagreb blue. */
export type Look = "plan" | "negative"

export interface MapLabel {
  kind: LabelKind
  text: string
  /** Box: top-left corner. Everything else: centre of the text. */
  x: number
  y: number
  w: number
  h: number
  angle?: number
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
  look: Look
  alt: string
  phone: MapFrame
  desktop: MapFrame
  legend: Array<{ kind: LegendKind; text: string }>
  /** What about the drawing is not exact. */
  note?: string
}
