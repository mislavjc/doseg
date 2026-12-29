import type { LabelKind, LineKind, Look, StopKind } from "./map-types"

interface LabelLook {
  fill: string
  /** Edge around the letters where the city is behind them. */
  halo?: string
  bold?: boolean
  box?: { fill: string; edge: string }
}

export interface MapLook {
  /** Edge between the route and the city. */
  casing: string
  /** Behind the legend's marks. */
  swatch?: string
  line: Record<
    LineKind,
    { color: string; width: number; casing: number; dash?: string }
  >
  stop: Record<
    StopKind,
    { r: number; width: number; fill: string; color: string }
  >
  label: Record<LabelKind, LabelLook>
}

const WHITE = "var(--ground)"
const BLUE = "var(--zg-blue)"
const INK = "var(--ink)"
const SLATE = "var(--ink-2)"

/** Name of a place or a street, on the city's own ground colour. */
const cityName = { fill: "var(--ink-muted)", halo: "var(--blue-wash)" }

const plan: MapLook = {
  casing: WHITE,
  line: {
    same: { color: SLATE, width: 3, casing: 7 },
    runs: { color: BLUE, width: 5, casing: 9 },
    new: { color: BLUE, width: 7, casing: 12 },
    closed: { color: "var(--ink-muted)", width: 3, casing: 9, dash: "4 4" },
  },
  stop: {
    same: { r: 3.5, width: 2, fill: WHITE, color: SLATE },
    runs: { r: 3.5, width: 2, fill: WHITE, color: BLUE },
    new: { r: 5.5, width: 3, fill: WHITE, color: BLUE },
    end: { r: 5, width: 3, fill: WHITE, color: BLUE },
    closed: { r: 5.5, width: 2, fill: WHITE, color: SLATE },
  },
  label: {
    "box-new": { fill: WHITE, bold: true, box: { fill: BLUE, edge: BLUE } },
    "box-end": { fill: INK, bold: true, box: { fill: WHITE, edge: BLUE } },
    "box-plain": {
      fill: INK,
      bold: true,
      box: { fill: WHITE, edge: "var(--hairline-strong)" },
    },
    tag: { fill: WHITE, bold: true, box: { fill: BLUE, edge: WHITE } },
    "tag-same": { fill: WHITE, bold: true, box: { fill: SLATE, edge: WHITE } },
    say: { fill: INK, halo: WHITE, bold: true },
    stop: { fill: SLATE, halo: WHITE },
    "stop-new": { fill: INK, halo: WHITE, bold: true },
    "stop-closed": { fill: SLATE, halo: WHITE },
    place: cityName,
    street: cityName,
    water: { fill: "var(--navy)" },
  },
}

const paleName = { fill: "var(--blue-pale)", halo: BLUE }
const onBlue = { fill: WHITE, bold: true, box: { fill: BLUE, edge: WHITE } }
const onWhite = { fill: BLUE, bold: true, box: { fill: WHITE, edge: WHITE } }

const negative: MapLook = {
  casing: BLUE,
  swatch: BLUE,
  line: {
    same: { color: WHITE, width: 2, casing: 7 },
    runs: { color: WHITE, width: 5, casing: 10 },
    new: { color: WHITE, width: 7, casing: 13 },
    closed: { color: WHITE, width: 2, casing: 9, dash: "3 5" },
  },
  stop: {
    same: { r: 3.5, width: 2, fill: BLUE, color: WHITE },
    runs: { r: 3.5, width: 2, fill: BLUE, color: WHITE },
    new: { r: 5.5, width: 3, fill: BLUE, color: WHITE },
    end: { r: 5, width: 3, fill: BLUE, color: WHITE },
    closed: { r: 5.5, width: 2, fill: BLUE, color: WHITE },
  },
  label: {
    "box-new": onWhite,
    "box-end": onWhite,
    "box-plain": onBlue,
    tag: { ...onWhite, box: { fill: WHITE, edge: BLUE } },
    "tag-same": onBlue,
    say: { fill: WHITE, halo: BLUE, bold: true },
    stop: { fill: WHITE, halo: BLUE },
    "stop-new": { fill: WHITE, halo: BLUE, bold: true },
    "stop-closed": { fill: WHITE, halo: BLUE },
    place: paleName,
    street: paleName,
    water: { fill: "var(--blue-pale)" },
  },
}

export const LOOKS: Record<Look, MapLook> = { plan, negative }
