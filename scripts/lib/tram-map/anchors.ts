/**
 * The anchor structure for the tram map, modelled on the structure of Jug
 * Cerovic and Robert Čanak's INAT Zagreb map (2021): one straight
 * west-east spine from Črnomerec to Dubec with Borongaj parallel below it,
 * a compact centre rectangle, Vukovarska as a long horizontal, Savska and
 * the Savišće line as 45-degree diagonals off it, Ljubljanica and Prečko
 * coming in as horizontals, and Novi Zagreb as a hexagon south of the Sava.
 *
 * Grid coordinates (GRID units, y down) per station, keyed by display name.
 * Every anchored station is a skeleton node, so a station listed here that
 * is not a junction or terminal (Ferenščica) becomes the corner the
 * real street turns at. The optimizer starts from these positions and is
 * held to them and to the direction of every segment they produce
 * (score.ts, anchor term); it only settles spacing and labels.
 */

import type { Side } from "./labels"

export const ANCHORS = {
  Črnomerec: [-25, 0],
  "Trg dr. Franje Tuđmana": [-9, 0],
  Frankopanska: [-2, 0],
  "Trg bana Josipa Jelačića": [11, 0],
  Draškovićeva: [17, 0],
  "Kvaternikov trg": [33, 0],
  "Park Maksimir": [42, 0],
  Dubrava: [52, 0],
  Dubec: [76, 0],
  Mihaljevac: [17, -18],
  "Gračansko dolje": [17, -30],
  Talovčeva: [-9, 6],
  "Zapadni kolodvor": [-12, 9],
  Vodnikova: [-3, 14],
  "Glavni kolodvor": [9, 13],
  "Branimir centar": [13, 13],
  Sheraton: [13, 9],
  "Trg žrtava fašizma": [20, 9],
  Šubićeva: [24, 9],
  Borongaj: [47, 9],
  "Autobusni kolodvor": [24, 24],
  Držićeva: [28, 28],
  "Tehnički muzej": [-6, 17],
  Ljubljanica: [-31, 17],
  "Studentski centar": [-2, 21],
  Zagrepčanka: [-2, 28],
  Ferenščica: [45, 28],
  Žitnjak: [53, 36],
  Savišće: [61, 44],
  Veslačka: [-9, 35],
  "Savski most": [-11, 37],
  "Studentski dom Stjepan Radić": [-16, 37],
  Prečko: [-58, 37],
  Sopot: [14, 46],
  Zapruđe: [29, 46],
} satisfies Record<string, readonly [number, number]>

/**
 * Chains whose one-bend route must take the axis-parallel leg first (bend
 * choice 1), keyed "from>to" by display name.
 */
export const AXIS_FIRST = new Set([
  "Sheraton>Draškovićeva",
  "Trg bana Josipa Jelačića>Glavni kolodvor",
  "Veslačka>Studentski dom Stjepan Radić",
  "Studentski dom Stjepan Radić>Veslačka",
  "Zapruđe>Držićeva",
])

/**
 * Chains the grid router takes diagonal first, keyed "from>to" by display
 * name: Savski most leaves for Studentski dom down the bank, not along a
 * hairpin, and the Sopot line crosses the Sava at once so its stops sit on
 * the south bank.
 */
export const DIAGONAL_FIRST = new Set([
  "Savski most>Studentski dom Stjepan Radić",
  "Studentski dom Stjepan Radić>Sopot",
])

/**
 * Label sides fixed by hand where the greedy placement (labels.ts) reads
 * ambiguously, as INAT labels its tight spots: the Trg žrtava fašizma and
 * Šubićeva pair, and the stops crowded around them.
 */
export const LABEL_SIDES = {
  Šubićeva: "se",
  "Trg Republike Hrvatske": "e",
  Zrinjevac: "w",
  Badalićeva: "s",
  "Trešnjevački trg": "n",
  Nehajska: "s",
  Selska: "n",
  "Tehnički muzej": "nw",
} satisfies Record<string, Side>
