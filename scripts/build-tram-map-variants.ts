/**
 * Pass 8 design variants of /karta-tramvaja for Paper (DOSE-16), drawn from
 * the committed layout with the style rules in the Captain drive's
 * handoffs/tram-research/style.md.
 *
 *   bun scripts/build-tram-map-basemap.ts --geo ~/.capy/work/variants/geo.json
 *   bun scripts/build-tram-map-variants.ts [out dir]
 *
 * TRAM_LAYOUT=path draws another layout instead, such as the grid
 * router's (build-tram-map.ts --router --out path).
 *
 * Every recipe shares one base: strands 5-6 px wide that touch, a 1 px
 * ground keyline only between neighbouring strands of one colour, one mark
 * per stop across the whole ribbon, one mark per interchange, one
 * centreline corner radius with concentric strands, and a background drawn
 * only as areas. Sizes are screen pixels at each viewport's opening zoom:
 * the strand pitch and radius are converted to map units there and the
 * layout is redrawn with them (assemble.ts), so the numbers hold in the
 * render. Writes, per recipe and viewport, <out>/<recipe>-<viewport>.json
 * ({ name, note, width, height, k, svg, labels }) and an HTML preview.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { readJson } from "./lib/json"
import { ANCHORS } from "./lib/tram-map/anchors"
import { assemble } from "./lib/tram-map/assemble"
import { chainPath, lineOffsets } from "./lib/tram-map/bundles"
import { loadNetwork } from "./lib/tram-map/graph"
import { draw, makeContext, stateFromLayout } from "./lib/tram-map/layout"
import { loadSava, riverFor, southBank } from "./lib/tram-map/river"
import { kvartHairlines } from "./lib/tram-map/kvart-hairlines"
import { rounded, segPath } from "./lib/tram-map/octilinear"
import { kvartNames as placeKvarts } from "./lib/tram-map/kvart-names"
import { score } from "./lib/tram-map/score"
import { toSeg } from "./lib/tram-map/schematic"
import { openingView } from "@/app/karta-tramvaja/framing"
import {
  LEADING,
  labelAt,
  labelFont,
  labelLines,
  obstacles,
  placeLabels,
  withBand,
  vertexRuns,
} from "@/app/karta-tramvaja/label-placement"
import type { Obstacles } from "@/app/karta-tramvaja/label-placement"
import type { TramMapNetwork } from "@/lib/generated/TramMapNetwork"
import type { TramMapData } from "@/lib/tram-map-data"
import { loadTramMap } from "@/lib/tram-map-data"
import { textWidth as herosWidth } from "@/lib/heros-metrics"
import { tramLineToken } from "@/lib/tram-lines"
import type { TramMapLayout, TramMapStationLayout } from "@/lib/tram-map-layout"

const OUT = process.argv[2] ?? join(homedir(), ".capy/work/variants")
const NETWORK = "data/karta-tramvaja/network.json"
/** Width, height and zoom over the opening view (one zoom button step is 1.3). */
const VIEWPORTS = {
  desktop: [1440, 900, 1],
  "desktop-in": [1440, 900, 1.3],
  mobile: [390, 844, 1],
  poster: [0, 0, 0],
  centre: [1440, 900, 0],
  "centre-mobile": [390, 844, 0],
  "desktop-open": [1440, 900, 1],
  "desktop-legend": [1440, 900, 1],
  "desktop-legend-in": [1440, 900, 1.3],
} as const
/**
 * The px a view fits the network into when a panel takes part of the
 * screen: the open layers panel on the right, the expanded line legend
 * along the bottom.
 */
function fitOf(vp: Viewport, width: number, height: number) {
  if (vp === "desktop-open") {
    return [1118, 900]
  }
  if (vp === "desktop-legend" || vp === "desktop-legend-in") {
    return [1440, 790]
  }
  return [width, height]
}
/** The expanded desktop line legend, px. */
const LEGEND: Rect = [16, 714, 1074, 884]
type Rect = [number, number, number, number]
/**
 * The page chrome a viewport draws over the map, px: header, zoom and
 * layers column, line legend and, on desktop-open, the layers panel. With
 * CHROME=1 labels keep clear of it.
 */
function chromeOf(vp: string, width: number, height: number): Array<Rect> {
  if (process.env.CHROME !== "1") {
    return []
  }
  if (width < 640) {
    return [
      [12, 16, 314, 106],
      [width - 58, 16, width - 12, 161],
      [12, height - 82, width - 12, height - 12],
    ]
  }
  return [
    [16, 16, 333, 106],
    [width - 62, 16, width - 16, 161],
    vp.startsWith("desktop-legend")
      ? LEGEND
      : [16, height - 58, 336, height - 16],
    ...(vp === "desktop-open" ? [[1050, 16, 1370, 346] as Rect] : []),
  ]
}
/** Px per layout unit for the poster and centre views (SCALE). */
const SCALE = Number(process.env.SCALE ?? "1")
/** Px of ground the poster keeps around the stations: names, then a margin. */
const POSTER_PAD = 160
/**
 * Px of ground each page level keeps around the stations, so the kvart
 * washes still reach the screen edges at the widest zoom.
 */
const LOD_PAD = 640
/**
 * Below this zoom (a phone fitted to the whole network) a level names only
 * the termini and the main hubs.
 */
const LOW_K = 0.09
/** Px beside the network's own width that low-zoom names may reach. */
const LOW_EDGE = 28
/**
 * The main hubs, and the way each one's leader runs first when its name
 * needs one: Jelačić's up into Gornji grad, the station's down into Trnje.
 */
const HUBS = new Map([
  ["Trg bana Josipa Jelačića", -1],
  ["Glavni kolodvor", 1],
])
/** Termini at the network's far ends that may take a leader too. */
const LEADERED = new Map([
  ["Dubec", -1],
  ["Savišće", 1],
  ["Sopot", 1],
  ["Prečko", 1],
  ["Savski most", 1],
  ["Žitnjak", 1],
  ["Mihaljevac", -1],
])
/** Px a leader grows by while looking for clear ground, and its longest. */
const LEADER_STEP = 4
const LEADER_MAX = 160
/** The core interchanges that keep the Heros voice in recipe C. */
const CORE = new Set([
  "Frankopanska",
  "Trg bana Josipa Jelačića",
  "Draškovićeva",
  "Branimir centar",
  "Glavni kolodvor",
  "Vodnikova",
])

type Viewport = keyof typeof VIEWPORTS
const VIEWS: Array<Viewport> = [
  "desktop",
  "desktop-in",
  "desktop-open",
  "desktop-legend",
  "desktop-legend-in",
  "mobile",
  "poster",
  "centre",
  "centre-mobile",
]
/** tick: a line-coloured tick past the outer edge; dot: a white bar inside the ribbon; ink: an ink tick through it. */
type Stop = "tick" | "dot" | "ink"
/** bar: a sharp white bar with an ink outline; capsule: rounded, a dot per line. */
type Hub = "bar" | "capsule"

interface Recipe {
  name: string
  note: string
  /** Strand width and centreline corner radius, px; strands touch, so the pitch is w. */
  w: number
  radius: number
  stop: Stop
  hub: Hub
  /** How far a stop's mark reaches past the ribbon edge, px (label anchor). */
  reach: number
  /** Every stop but the core interchanges in Geist Mono. */
  monoHubs: boolean
  background: (g: Ground) => string
  /** Kvart names in the free space: 16px Heros or 12px mono lowercase. */
  kvarts?: "heros" | "mono"
  /** The octilinear Sava, with or without the octilinear main railway. */
  schematic?: { rail: boolean }
  /** Interchange names in Heros 400, only termini in 700 (the NYC weights). */
  lightHubs?: boolean
}

/** Everything a background needs, in screen pixels. */
interface Ground {
  width: number
  height: number
  tx: (d: string) => string
  river: string
  geo: Geo
  fabric: Fabric | null
  token: (name: string) => string
  /** Strand centrelines in px and the strand width, for what must give way. */
  trams: Array<[number, number, number, number]>
  strand: number
}

interface Geo {
  kvarts: Array<Kvart>
  /** The Sava and the main railway as octilinear lines, map units. */
  savaLine: Array<[number, number]>
  railLine: Array<[number, number]>
  /** Kvart boundaries snapped like the network, shared arcs once. */
  arcs: Array<Array<[number, number]>>
  sava: string
  rail: string
  parks: string
  water: string
  oldTown: string
}

/** A kvart's outline in map units (data/districts.geojson, warped). */
interface Kvart {
  name: string
  rings: Array<Array<[number, number]>>
  real: Array<Array<[number, number]>>
}

interface Fabric {
  buildings: string
  roads: string
  parks: string
  water: string
  disc: { cx: number; cy: number; r: number }
}

/** Hex values of the design tokens in app/globals.css :root. */
function tokens(): Map<string, string> {
  const css = readFileSync("app/globals.css", "utf8")
  return new Map(
    [...css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{3,8})\s*;/giu)].map((m) => [
      m[1],
      m[2],
    ])
  )
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** A dot hatch for parks: 1 px dots on a 6 px grid. */
const hatch = (id: string, fill: string) =>
  `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="${fill}"/></pattern>`

const savaStroke = (g: Ground, d: string, width: number, corner = "round") =>
  `<path d="${d}" fill="none" stroke="${g.token("sava")}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="${corner}"/>`

/** An 80 px index grid and a blue-wash south bank under a mitred Sava. */
function vignelliGround(g: Ground) {
  const runs = vertexRuns(g.river)
  const first = runs[0]?.[0] ?? [0, 0]
  const last = runs.at(-1)?.at(-1) ?? first
  const [x1, x0] =
    first[0] < last[0] ? [g.width + 40, -40] : [-40, g.width + 40]
  const south = `${g.river}L${x1} ${last[1]}L${x1} ${g.height + 40}L${x0} ${g.height + 40}L${x0} ${first[1]}Z`
  const grid = [
    ...Array.from(
      { length: Math.ceil(g.width / 80) },
      (_, i) => `M${i * 80} 0V${g.height}`
    ),
    ...Array.from(
      { length: Math.ceil(g.height / 80) },
      (_, i) => `M0 ${i * 80}H${g.width}`
    ),
  ].join("")
  return [
    `<path d="${grid}" fill="none" stroke="${g.token("hairline")}" stroke-width="1"/>`,
    `<path d="${south}" fill="${g.token("blue-wash")}"/>`,
    savaStroke(g, g.river, 26, "miter"),
  ].join("")
}

/** Building blocks, knocked-out streets, hatched parks and water inside a disc. */
function fabricGround(g: Ground) {
  const river = savaStroke(g, g.river, 24)
  if (g.fabric === null) {
    return river
  }
  const f = g.fabric
  const disc = `cx="${f.disc.cx}" cy="${f.disc.cy}" r="${f.disc.r}"`
  return [
    `<defs>${hatch("park-d", g.token("blue-pale"))}<clipPath id="disc"><circle ${disc}/></clipPath></defs>`,
    river,
    `<g clip-path="url(#disc)">`,
    `<path d="${f.buildings}" fill="${g.token("hairline")}"/>`,
    `<path d="${f.roads}" fill="${g.token("ground")}"/>`,
    `<path d="${f.parks}" fill="url(#park-d)"/>`,
    `<path d="${f.water}" fill="${g.token("sava")}"/></g>`,
    `<circle ${disc} fill="none" stroke="${g.token("hairline-strong")}" stroke-width="1"/>`,
  ].join("")
}

/** The snapped kvart boundaries as 1 px hairlines that give way to strands. */
function hairlineGround(g: Ground) {
  const px = ([x, y]: [number, number]) => vertexRuns(g.tx(`M${x} ${y}`))[0][0]
  return kvartHairlines(
    g.geo.arcs.map((arc) => arc.map((p) => px(p))),
    g.trams,
    g.strand,
    g.token("hairline")
  )
}

/**
 * Each kvart filled in a near-white tone so no two neighbours match; the
 * last tone only where the first three cannot do it.
 */
function kvartWashes(g: Ground, tones = WASHES, opacity = 1) {
  const { kvarts } = g.geo
  const pts = kvarts.map(
    (k) => new Set(k.rings.flat().map(([x, y]) => `${x},${y}`))
  )
  const touches = (a: number, b: number) =>
    [...pts[a]].filter((p) => pts[b].has(p)).length >= 2
  const tone: Array<number> = []
  const colour = (i: number): boolean =>
    i === kvarts.length ||
    tones.some((_, t) => {
      if (tone.some((u, j) => u === t && touches(i, j))) {
        return false
      }
      tone[i] = t
      return colour(i + 1) || (tone.splice(i), false)
    })
  if (!colour(0)) {
    throw new Error("kvarts need a fifth wash")
  }
  return kvarts
    .map((k, i) => {
      const d = k.rings
        .map(
          (ring) =>
            ring
              .map(([x, y], j) => `${j === 0 ? "M" : "L"}${x} ${y}`)
              .join("") + "Z"
        )
        .join("")
      const fade =
        opacity < 1 && tone[i] > 0 ? ` fill-opacity="${opacity}"` : ""
      return `<path d="${g.tx(d)}" fill="${g.token(tones[tone[i]])}" fill-rule="evenodd"${fade}/>`
    })
    .join("")
}

/**
 * Every shared kvart boundary as a plain stroke over the washes and under
 * the Sava: a ground-coloured cut between blocks, or a hairline.
 */
function kvartCuts(g: Ground, colour: string, width: number) {
  const d = g.geo.arcs
    .map((arc) =>
      arc.map(([x, y], j) => `${j === 0 ? "M" : "L"}${x} ${y}`).join("")
    )
    .join("")
  return `<path d="${g.tx(d)}" fill="none" stroke="${g.token(colour)}" stroke-width="${width}" stroke-linejoin="miter"/>`
}

/** The real Sava, main railway, hatched parks and Gornji grad. */
function geoGround(g: Ground) {
  return [
    `<defs>${hatch("park", g.token("blue-pale"))}</defs>`,
    `<path d="${g.tx(g.geo.oldTown)}" fill="${g.token("blue-wash")}"/>`,
    `<path d="${g.tx(g.geo.parks)}" fill="url(#park)"/>`,
    `<path d="${g.tx(g.geo.water)}" fill="${g.token("sava")}"/>`,
    savaStroke(g, g.tx(g.geo.sava), 26),
    `<path d="${g.tx(g.geo.rail)}" fill="none" stroke="${g.token("ink-ghost")}" stroke-width="3" stroke-linejoin="round"/>`,
    `<path d="${g.tx(g.geo.rail)}" fill="none" stroke="${g.token("ground")}" stroke-width="1" stroke-dasharray="5 5"/>`,
  ].join("")
}

/** An octilinear line in px with the network's corner radius, as path data. */
function octiPath(g: Ground, line: Array<[number, number]>, radius: number) {
  const pts = line.map(([x, y]) => {
    const [[[px, py]]] = vertexRuns(g.tx(`M${x} ${y}`))
    return { x: px, y: py }
  })
  return segPath(rounded(pts, radius, false))
}

/**
 * The ground in the network's own geometry: the Sava as an octilinear band
 * with the tram lines' corners and nothing else, so the network dominates.
 */
function schematicGround(g: Ground) {
  return `<path d="${octiPath(g, g.geo.savaLine, SAVA_RADIUS)}" fill="none" stroke="${g.token("sava")}" stroke-width="${SAVA_W}" stroke-linejoin="miter" stroke-miterlimit="4"/>`
}

/**
 * The main railway as one solid octilinear line, broken where a stop name
 * sits over it so the names never have to give way to the ground.
 */
function railStroke(g: Ground, boxes: Array<[number, number, number, number]>) {
  const holes = boxes
    .map(
      ([x0, y0, x1, y1]) =>
        `M${x0 - RAIL_GAP} ${y0 - RAIL_GAP}H${x1 + RAIL_GAP}V${y1 + RAIL_GAP}H${x0 - RAIL_GAP}Z`
    )
    .join("")
  return [
    `<clipPath id="rail-clear"><path d="M-1 -1H${g.width + 1}V${g.height + 1}H-1Z${holes}" clip-rule="evenodd"/></clipPath>`,
    `<path d="${octiPath(g, g.geo.railLine, RAIL_RADIUS)}" fill="none" stroke="${g.token("ink-faint")}" stroke-width="3" stroke-linejoin="round" clip-path="url(#rail-clear)"/>`,
  ].join("")
}

/** The railway turns tighter than the Sava, so it visibly reaches Zapadni kolodvor. */
const RAIL_RADIUS = 20
/**
 * A recipe with the railway keeps it legible: plain stop names it would
 * cross give way, and only terminus and interchange names break it.
 */
function railYields(r: Recipe, g: Ground, stops: Array<Label>) {
  if (r.schematic?.rail !== true) {
    return stops
  }
  const pts = g.geo.railLine.map(
    ([x, y]) => vertexRuns(g.tx(`M${x} ${y}`))[0][0]
  )
  const along = pts.slice(1).flatMap(([x, y], i) => {
    const [x0, y0] = pts[i]
    const n = Math.ceil(Math.hypot(x - x0, y - y0) / 2)
    return Array.from({ length: n + 1 }, (_, j): [number, number] => [
      x0 + ((x - x0) * j) / n,
      y0 + ((y - y0) * j) / n,
    ])
  })
  return stops.filter((l) => {
    const [x0, y0, x1, y1] = labelBox(l)
    return (
      l.font !== "mono" ||
      !along.some(
        ([x, y]) =>
          x > x0 - RAIL_GAP &&
          x < x1 + RAIL_GAP &&
          y > y0 - RAIL_GAP &&
          y < y1 + RAIL_GAP
      )
    )
  })
}

/** Room left around a stop name where the railway breaks, px. */
const RAIL_GAP = 4
const WASHES = ["ground", "surface", "blue-wash", "hairline"]
/** Neutral washes first, so the only blue on the ground is the Sava. */
const GREY_WASHES = ["ground", "surface", "hairline", "blue-wash"]
/**
 * How strongly the washes show over the ground (pass 14, Mislav's pick):
 * enough that neighbours differ, with a 2 px cut of ground between them.
 */
const KVART_CONTRAST = 0.8
const SAVA_W = 24
/** Clear space between a name and the Sava's edge, px. */
const SAVA_GAP = 6
/** The Sava bends with sharp 45° mitres, never curves. */
const SAVA_RADIUS = 0

/** Recipe K, the chosen ground (pass 14), which L and M vary. */
const NETWORK_AND_NAMES: Recipe = {
  name: "K Mreža i imena",
  note: "Pass 12. J's ground with the washes at 55% so kvarts read as areas without slabs, line-coloured stubs outside the ribbon for stops instead of white bars across it, and labels that keep a word space from each other and clear of every line.",
  w: 5,
  radius: 40,
  stop: "tick",
  hub: "bar",
  reach: 4,
  monoHubs: false,
  background: (g) =>
    layer(
      "kvartovi",
      kvartWashes(g, GREY_WASHES, KVART_CONTRAST) + kvartCuts(g, "ground", 2)
    ) + layer("sava", schematicGround(g)),
  kvarts: "heros",
  schematic: { rail: false },
}

const RECIPES = {
  A: {
    name: "A Sava",
    note: "Pure Beck schematic. 6 px touching strands, one 28 px radius, a line-coloured tick for each stop, a sharp white bar per interchange, and the schematic Sava as the only background.",
    w: 6,
    radius: 28,
    stop: "tick",
    hub: "bar",
    reach: 5,
    monoHubs: false,
    background: (g) => savaStroke(g, g.river, 24),
  },
  B: {
    name: "B INAT-geo",
    note: "INAT-style geographic ground. 5 px touching strands, a generous 40 px radius, a white bar inside the ribbon for each stop, a rounded capsule with one dot per line at interchanges (the one variant that shows capsules), over the real Sava, the main railway, hatched parks and Gornji grad.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "capsule",
    reach: 2,
    monoHubs: false,
    background: geoGround,
  },
  C: {
    name: "C Vignelli",
    note: "Vignelli 1972 on our sharp system. 5 px touching strands with mitred corners, an ink tick through the ribbon for each stop, sharp white bars at interchanges, mono labels for everything but the core interchanges, a mitred Sava over a blue-wash south bank and an 80 px index grid.",
    w: 5,
    radius: 0,
    stop: "ink",
    hub: "bar",
    reach: 3,
    monoHubs: true,
    background: vignelliGround,
  },
  D: {
    name: "D Tiho",
    note: "A quiet city under the network. Closed building blocks in hairline grey with the main streets knocked out, hatched parks and water inside a 5.5 km disc around Jelačić, and only the network and the Sava outside it. 5 px strands, a soft 60 px radius, white bars for stops and sharp white bars at interchanges.",
    w: 5,
    radius: 60,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: fabricGround,
  },
  E: {
    name: "E Kvartovi Heros",
    note: "Pass 9. B's geography (the real Sava, the main railway, dotted parks, Gornji grad) with A's sharp white bars at interchanges, white bars inside the ribbon for stops, 5 px strands and a 40 px radius. Kvart names in 16px Heros regular in --ink-faint, set in the open space inside each kvart, clear of every line, mark and stop name.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: geoGround,
    kvarts: "heros",
  },
  F: {
    name: "F Kvartovi mono",
    note: "Pass 9. The same map as E with kvart names in 12px Geist Mono lowercase in --ink-faint, the label voice.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: geoGround,
    kvarts: "mono",
  },
  G: {
    name: "G Kvart hairlines",
    note: "Pass 10. E's map with the kvart boundaries snapped like the network, 0, 45 and 90 degrees on its grid, shared edges snapped once. Drawn as 1 px --hairline under the rail, parks and Sava, broken wherever a boundary would run along a tram line.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: (g) => hairlineGround(g) + geoGround(g),
    kvarts: "heros",
  },
  H: {
    name: "H Kvart washes",
    note: "Pass 10. The same snapped kvarts with no stroke: each kvart filled in --ground, --surface or --blue-wash so neighbours differ and the kvarts read as areas under everything else.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: (g) => kvartWashes(g) + geoGround(g),
    kvarts: "heros",
  },
  I: {
    name: "I Shematska Sava, pruga",
    note: "Pass 11. H's washes with the Sava as an octilinear band and the main railway as one solid octilinear line through Zapadni and Glavni kolodvor.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: (g) => kvartWashes(g, GREY_WASHES) + schematicGround(g),
    kvarts: "heros",
    schematic: { rail: true },
  },
  J: {
    name: "J Shematska Sava, bez pruge",
    note: "Pass 11. I without the railway.",
    w: 5,
    radius: 40,
    stop: "dot",
    hub: "bar",
    reach: 2,
    monoHubs: false,
    background: (g) => kvartWashes(g, GREY_WASHES) + schematicGround(g),
    kvarts: "heros",
    schematic: { rail: false },
  },
  K: NETWORK_AND_NAMES,
  L: {
    ...NETWORK_AND_NAMES,
    name: "L Mreža i imena, pruga",
    note: "Pass 12. K with the main railway.",
    schematic: { rail: true },
  },
  M: {
    ...NETWORK_AND_NAMES,
    name: "M Mreža i imena, NYC težine",
    note: "Pass 15. K with only termini in Heros 700; interchanges in Heros 400, ink, after the NYC diagram's two-weight setting.",
    lightHubs: true,
  },
} satisfies Record<string, Recipe>

/** A toggleable ground layer, tagged so a layers mock-up can drop it. */
const layer = (name: string, svg: string) =>
  `<g data-layer="${name}">${svg}</g>`

/** Night lines 31-34 as one navy dashed network over the day ribbons. */
function nightLines(
  layout: ReturnType<typeof assemble>,
  tx: (d: string) => string,
  token: (name: string) => string
) {
  const d = layout.lines
    .filter((l) => l.isNight)
    .map((l) => tx(l.d))
    .join("")
  return layer(
    "nocne",
    `<path d="${d}" fill="none" stroke="${token("navy")}" stroke-width="2" stroke-dasharray="6 4" stroke-linejoin="round"/>`
  )
}

/** Map units to screen pixels at a view: an affine x' = ox + k x. */
interface Screen {
  k: number
  ox: number
  oy: number
}

/**
 * The frame and screen of a view: the opening view, the whole map at SCALE
 * (poster), or a viewport at SCALE centred on Jelačić.
 */
function viewOf(
  data: TramMapData,
  vp: Viewport,
  scale = SCALE,
  pad = POSTER_PAD
) {
  const [width, height, zoom] = VIEWPORTS[vp]
  if (zoom > 0) {
    return { width, height, s: screenOf(data, vp) }
  }
  const k = scale
  if (vp === "poster") {
    const xs = data.stations.map((st) => st.x)
    const ys = data.stations.map((st) => st.y)
    const [vx, vy] = [Math.min(...xs), Math.min(...ys)]
    const [vw, vh] = [Math.max(...xs) - vx, Math.max(...ys) - vy]
    return {
      width: Math.ceil(vw * k + 2 * pad),
      height: Math.ceil(vh * k + 2 * pad),
      s: { k, ox: pad - vx * k, oy: pad - vy * k },
    }
  }
  const c = data.stations.find((st) => st.name === "Trg bana Josipa Jelačića")
  const [x, y] = c === undefined ? [0, 0] : [c.x, c.y]
  return {
    width,
    height,
    s: { k, ox: width / 2 - x * k, oy: height / 2 - y * k },
  }
}

function screenOf(data: TramMapData, vp: Viewport): Screen {
  const [full, tall, zoom] = VIEWPORTS[vp]
  const [width, height] = fitOf(vp, full, tall)
  const [vx, vy, vw, vh] = data.viewBox
  const k0 = Math.min(width / vw, height / vh)
  const v = openingView(data)(width, height)
  const ox = v.x + v.s * ((width - vw * k0) / 2 - vx * k0)
  const oy = v.y + v.s * ((height - vh * k0) / 2 - vy * k0)
  return {
    k: zoom * v.s * k0,
    ox: width / 2 - zoom * (width / 2 - ox),
    oy: height / 2 - zoom * (height / 2 - oy),
  }
}

/**
 * A path's M, L, H, V, A and Z commands, absolute or relative, as absolute
 * commands in screen pixels.
 */
function transform(d: string, s: Screen): string {
  const parts = d.match(/[MLAHVZ]|-?\d*\.?\d+(?:e-?\d+)?/giu) ?? []
  const out: Array<string> = []
  const at = (x: number, y: number) =>
    `${r1(s.ox + x * s.k)} ${r1(s.oy + y * s.k)}`
  let cmd = ""
  let [x, y, x0, y0] = [0, 0, 0, 0]
  let i = 0
  while (i < parts.length) {
    if (/[a-z]/iu.test(parts[i])) {
      cmd = parts[i]
      i += 1
      if (cmd.toUpperCase() === "Z") {
        out.push("Z")
        ;[x, y] = [x0, y0]
      }
      continue
    }
    const rel = cmd === cmd.toLowerCase()
    const v = parts.slice(i, i + 7).map(Number)
    const up = cmd.toUpperCase()
    if (up === "H" || up === "V") {
      ;[x, y] =
        up === "H" ? [rel ? x + v[0] : v[0], y] : [x, rel ? y + v[0] : v[0]]
      out.push(`L${at(x, y)}`)
      i += 1
      continue
    }
    const k = up === "A" ? 5 : 0
    ;[x, y] = rel ? [x + v[k], y + v[k + 1]] : [v[k], v[k + 1]]
    if (up === "A") {
      out.push(
        `A${r1(v[0] * s.k)} ${r1(v[1] * s.k)} ${v[2]} ${v[3]} ${v[4]} ${at(x, y)}`
      )
    } else {
      out.push(`${up === "M" ? "M" : "L"}${at(x, y)}`)
    }
    if (up === "M") {
      ;[x0, y0] = [x, y]
      cmd = rel ? "l" : "L"
    }
    i += k + 2
  }
  return out.join("")
}

/** Subpaths of an absolute screen path that reach the frame and cover min px². */
function cull(d: string, width: number, height: number, min: number): string {
  return d
    .split(/(?=M)/u)
    .filter((sub) => {
      const xs = [...sub.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/gu)]
      const px = xs.map((m) => Number(m[1]))
      const py = xs.map((m) => Number(m[2]))
      const [l, r, t, b] = [
        Math.min(...px),
        Math.max(...px),
        Math.min(...py),
        Math.max(...py),
      ]
      return (
        r >= 0 &&
        l <= width &&
        b >= 0 &&
        t <= height &&
        (r - l) * (b - t) >= min
      )
    })
    .join("")
}

interface Frame {
  /** Station centre in px, the unit vector across the ribbon, the strands. */
  x: number
  y: number
  nx: number
  ny: number
  strands: number
}

/** Unit direction along the nearest day line at a point, map units. */
function nearestDirection(layout: TramMapLayout, x: number, y: number) {
  let best = { d: Infinity, ux: 1, uy: 0 }
  for (const l of layout.lines.filter((q) => !q.isNight)) {
    for (const run of vertexRuns(l.d)) {
      for (let i = 1; i < run.length; i++) {
        const [ax, ay] = run[i - 1]
        const [bx, by] = run[i]
        const sl = Math.hypot(bx - ax, by - ay) || 1
        const t = Math.max(
          0,
          Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (sl * sl))
        )
        const d = Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y)
        if (d < best.d) {
          best = { d, ux: (bx - ax) / sl, uy: (by - ay) / sl }
        }
      }
    }
  }
  return best
}

/** Where a station sits on screen and which way its ribbon runs. */
function frameOf(
  st: TramMapStationLayout,
  layout: TramMapLayout,
  s: Screen,
  pitch: number
): Frame {
  const { x1, y1, x2, y2 } = st.mark
  const len = Math.hypot(x2 - x1, y2 - y1)
  const centre = { x: s.ox + st.x * s.k, y: s.oy + st.y * s.k }
  if (st.kind === "tick") {
    const half = Math.hypot(x1 - st.x, y1 - st.y) + 0.5
    return {
      ...centre,
      nx: (x2 - x1) / len,
      ny: (y2 - y1) / len,
      strands: Math.max(1, Math.round((2 * half) / pitch)),
    }
  }
  if (len > 1e-6) {
    return {
      ...centre,
      nx: (x2 - x1) / len,
      ny: (y2 - y1) / len,
      strands: Math.round(len / pitch) + 1,
    }
  }
  const dir = nearestDirection(layout, st.x, st.y)
  return { ...centre, nx: -dir.uy, ny: dir.ux, strands: 2 }
}

/** A rotated rectangle centred on (x, y), its long side across the ribbon. */
function across(
  f: Frame,
  long: number,
  short: number,
  attrs: string,
  rx = 0
): string {
  const deg = (Math.atan2(f.ny, f.nx) * 180) / Math.PI
  return `<rect x="${r1(-long / 2)}" y="${r1(-short / 2)}" width="${r1(long)}" height="${r1(short)}" rx="${rx}" transform="translate(${r1(f.x)} ${r1(f.y)}) rotate(${r1(deg)})" ${attrs}/>`
}

interface Paint {
  color: (broj: string) => string
  ink: string
  ground: string
}

/** One mark for a plain stop, spanning the whole ribbon. */
function stopMark(
  r: Recipe,
  f: Frame,
  st: TramMapStationLayout,
  lines: Array<string>,
  p: Paint
) {
  const ribbon = f.strands * r.w
  if (r.stop === "dot") {
    return across(f, Math.max(2, ribbon - 2), 2, `fill="${p.ground}"`)
  }
  if (r.stop === "ink") {
    return across(f, ribbon + 2 * r.reach, 2, `fill="${p.ink}"`)
  }
  const out = (ribbon + r.reach) / 2
  const tip = { ...f, x: f.x + f.nx * out, y: f.y + f.ny * out }
  return across(
    tip,
    r.reach,
    3,
    `fill="${p.color(st.mark.broj ?? lines[0] ?? "")}"`
  )
}

/** One mark for an interchange or terminus: a sharp bar or a capsule. */
function hubMark(r: Recipe, f: Frame, lines: Array<string>, p: Paint) {
  const ribbon = f.strands * r.w
  if (r.hub === "bar") {
    return across(
      f,
      ribbon + 6,
      6,
      `fill="${p.ground}" stroke="${p.ink}" stroke-width="2"`
    )
  }
  const long = Math.max(ribbon, lines.length * 6) + 8
  const dots = lines.map((l, i) => {
    const o = ((lines.length - 1) / 2 - i) * 6
    return `<circle cx="${r1(f.x + f.nx * o)}" cy="${r1(f.y + f.ny * o)}" r="2.2" fill="${p.color(l)}"/>`
  })
  return (
    across(
      f,
      long,
      12,
      `fill="${p.ground}" stroke="${p.ink}" stroke-width="2"`,
      6
    ) + dots.join("")
  )
}

/**
 * Every station's mark. With stop ticks, a terminus or interchange left
 * unnamed at this zoom gets an ordinary stop's tick, so a bar always carries
 * a name.
 */
function marks(
  r: Recipe,
  layout: TramMapLayout,
  s: Screen,
  pitch: number,
  p: Paint,
  named: Set<string | undefined>
) {
  const day = new Set(layout.lines.filter((l) => !l.isNight).map((l) => l.broj))
  const frames = new Map(
    layout.stations.map((st) => [st.id, frameOf(st, layout, s, pitch)])
  )
  const links: Array<string> = []
  const groups = Map.groupBy(
    layout.stations.filter((st) => st.kind !== "tick"),
    (st) => st.name
  )
  for (const group of groups.values()) {
    const pts = group.flatMap((st) => frames.get(st.id) ?? [])
    for (let i = 1; i < pts.length; i++) {
      links.push(
        `M${r1(pts[i - 1].x)} ${r1(pts[i - 1].y)}L${r1(pts[i].x)} ${r1(pts[i].y)}`
      )
    }
  }
  const own = layout.stations.flatMap((st) => {
    const f = frames.get(st.id)
    if (f === undefined) {
      return []
    }
    const lines = st.lines.filter((l) => day.has(l))
    const plain = st.kind === "tick" || (r.stop === "tick" && !named.has(st.id))
    return [plain ? stopMark(r, f, st, lines, p) : hubMark(r, f, lines, p)]
  })
  const link = `<path d="${links.join("")}" fill="none" stroke="${p.ink}" stroke-width="2"/>`
  return link + own.join("")
}

/** Stations as the label placement sees them: marks reaching r.reach past the ribbon. */
/** Clear space between a hub's drawn bar and its name, px, beyond GAP. */
const BAR_GAP = 2

/**
 * A hub's mark as long as the bar hubMark draws (the ribbon plus 6 px and
 * its stroke) and BAR_GAP more, so a name keeps a visible gap from its bar.
 */
function barMark(r: Recipe, st: TramMapStationLayout, k: number, lw: number) {
  const { x1, y1, x2, y2 } = st.mark
  const len = Math.hypot(x2 - x1, y2 - y1)
  if (len < 1e-6) {
    return st.mark
  }
  const strands = Math.round(len / (r.w / k)) + 1
  const pad = st.kind === "interchange" ? lw * 1.7 : lw / 2
  const grow = Math.max(
    0,
    ((strands * r.w + 6) / 2 + 1 + BAR_GAP) / k - len / 2 - pad
  )
  const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len]
  return {
    ...st.mark,
    x1: x1 - ux * grow,
    y1: y1 - uy * grow,
    x2: x2 + ux * grow,
    y2: y2 + uy * grow,
  }
}

function labelStations(r: Recipe, layout: TramMapLayout, k: number) {
  const reach = r.reach / k
  const lw = layout.lineWidth
  return layout.stations.map((st): TramMapStationLayout => {
    const kind =
      r.monoHubs && st.kind === "interchange" && !CORE.has(st.name)
        ? "tick"
        : st.kind
    if (st.kind !== "tick") {
      return kind === "tick"
        ? { ...st, kind }
        : { ...st, mark: barMark(r, st, k, lw) }
    }
    const { x1, y1, x2, y2 } = st.mark
    const len = Math.hypot(x2 - x1, y2 - y1) || 1
    return {
      ...st,
      kind,
      mark: {
        ...st.mark,
        x2: x2 + ((x2 - x1) / len) * reach,
        y2: y2 + ((y2 - y1) / len) * reach,
      },
    }
  })
}

interface Label {
  lines: Array<string>
  x: number
  y: number
  size: number
  font: "heros" | "mono"
  /** Stop names only: the station named. */
  id?: string
  /** Kvart names only: weight, colour token and line spacing. */
  weight?: number
  fill?: string
  lh?: number
  /**
   * Low-zoom names away from their mark: the leader's start at the mark,
   * px, and its end as an offset from the name's baseline start.
   */
  leader?: [number, number, number, number]
}

/** A stop name's box in px, from its first baseline. */
function labelBox(l: Label): [number, number, number, number] {
  const heros = l.font === "heros"
  const w = Math.max(
    ...l.lines.map((line) =>
      heros
        ? herosWidth(line.normalize("NFC"), true)
        : line.normalize("NFC").length * 12 * 0.6
    )
  )
  const [up, down] = heros ? [12, 4] : [9, 3]
  return [l.x, l.y - up, l.x + w, l.y + down + (l.lines.length - 1) * LEADING]
}

/**
 * Kvart names for a recipe that asks for them, clear of the drawn network,
 * the Sava and the railway.
 */
function kvartNames(
  r: Recipe,
  env: Env,
  layout: TramMapLayout,
  s: Screen,
  taken: Array<Rect>,
  frame: [number, number]
): Array<Label> {
  if (r.kvarts === undefined) {
    return []
  }
  const px = ([x, y]: [number, number]): [number, number] => [
    s.ox + x * s.k,
    s.oy + y * s.k,
  ]
  const { sava, rail, water } = env.geo
  const ground =
    r.schematic === undefined ? [sava, rail, water] : schematicLines(r, env.geo)
  const lines = [
    ...layout.lines.filter((l) => !l.isNight).map((l) => l.d),
    ...ground,
  ]
    .flatMap((d) => vertexRuns(d))
    .flatMap((run) =>
      run.slice(1).map((p, i): [number, number, number, number] => {
        const [x1, y1] = px(run[i])
        const [x2, y2] = px(p)
        return [x1, y1, x2, y2]
      })
    )
  const stopMarks = layout.stations.map(
    ({ mark }): [number, number, number, number] => {
      const [x1, y1] = px([mark.x1, mark.y1])
      const [x2, y2] = px([mark.x2, mark.y2])
      return [x1, y1, x2, y2]
    }
  )
  return placeKvarts({
    kvarts: env.geo.kvarts.map((k) => ({
      name: k.name,
      rings: k.rings.map((ring) => ring.map((p) => px(p))),
      real: k.real.map((ring) => ring.map((p) => px(p))),
    })),
    voice: r.kvarts,
    lines,
    marks: stopMarks,
    taken,
    frame,
    w: r.w,
  })
}

const linePath = (line: Array<[number, number]>) =>
  line.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join("")

/** The schematic Sava and railway a recipe draws, as path data in map units. */
const schematicLines = (r: Recipe, geo: Geo) =>
  r.schematic === undefined
    ? []
    : [linePath(geo.savaLine), r.schematic.rail ? linePath(geo.railLine) : ""]

/** Page chrome as solid obstacles: one band per box, as thick as the box. */
function withChrome(chrome: Array<Rect>, s: Screen, obs: Obstacles) {
  return chrome.reduce((o, [a, b, c, e]) => {
    const [h, w] = [(e - b) / 2 + 4, (c - a) / 2 + 4]
    const [cx, cy] = [(a + c) / 2, (b + e) / 2]
    const [dx, dy] = w > h ? [w - h, 0] : [0, h - w]
    return withBand(
      o,
      linePath([
        [(cx - dx - s.ox) / s.k, (cy - dy - s.oy) / s.k],
        [(cx + dx - s.ox) / s.k, (cy + dy - s.oy) / s.k],
      ]),
      Math.min(w, h) / s.k
    )
  }, obs)
}

/**
 * Walls just outside the stations' own width, so low-zoom names stay over
 * the network and a phone fitted to it keeps them whole.
 */
function withSides(
  obs: Obstacles,
  stations: Array<TramMapStationLayout>,
  k: number
) {
  const xs = stations.map((st) => st.x)
  const ys = stations.map((st) => st.y)
  const half = 400 / k
  const [top, bottom] = [Math.min(...ys) - half, Math.max(...ys) + half]
  const edge = LOW_EDGE / k + half
  return [Math.min(...xs) - edge, Math.max(...xs) + edge].reduce(
    (o, x) =>
      withBand(
        o,
        linePath([
          [x, top],
          [x, bottom],
        ]),
        half
      ),
    obs
  )
}

/** Placed names as page labels: baseline-left px at the screen's zoom. */
function toLabels(
  stations: TramMapData["stations"],
  placed: Map<string, number>,
  s: Screen,
  lw: number,
  lightHubs: boolean
): Array<Label> {
  return stations.flatMap((st) => {
    const c = placed.get(st.id)
    if (c === undefined) {
      return []
    }
    const at = labelAt(st, c, s.k, lw)
    return [
      {
        lines: labelLines(st, c),
        x: r1(s.ox + at.x * s.k),
        y: r1(s.oy + at.y * s.k),
        size: labelFont(st, c).size,
        font: st.kind === "tick" ? "mono" : "heros",
        id: st.id,
        weight: lightHubs && st.kind === "interchange" ? 400 : undefined,
      },
    ]
  })
}

function labels(
  r: Recipe,
  layout: TramMapLayout,
  s: Screen,
  base: TramMapData,
  geo: Geo,
  [width, height]: [number, number],
  chrome: Array<Rect>
): Array<Label> {
  const all = labelStations(r, layout, s.k)
  const data: TramMapData = {
    ...base,
    lineWidth: layout.lineWidth,
    stations: all,
    lines: layout.lines.map((l) => ({ ...l, stations: [] })),
  }
  const [x0, y0] = [-s.ox / s.k, -s.oy / s.k]
  const [x1, y1] = [(width - s.ox) / s.k, (height - s.oy) / s.k]
  const framed = (d: TramMapData) =>
    withChrome(
      chrome,
      s,
      withBand(
        { ...obstacles(d), tickSide: true },
        linePath([
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ]),
        1 / s.k
      )
    )
  const clear = (d: TramMapData) =>
    r.schematic === undefined
      ? framed(d)
      : withBand(
          framed(d),
          linePath(geo.savaLine),
          (SAVA_W / 2 + SAVA_GAP) / s.k
        )
  if (s.k < LOW_K) {
    const ends = new Set(
      layout.lines.filter((l) => !l.isNight).flatMap((l) => l.terminals)
    )
    return lowPlacement(data, ends, clear, s.k).map(({ st, c, leader }) => {
      const at = labelAt(st, c, s.k, data.lineWidth)
      const [x, y] = [s.ox + at.x * s.k, s.oy + at.y * s.k]
      return {
        lines: labelLines(st, c),
        x: r1(x),
        y: r1(y),
        size: labelFont(st, c).size,
        font: "heros" as const,
        id: st.id,
        leader:
          leader &&
          ([
            r1(s.ox + leader[0] * s.k),
            r1(s.oy + leader[1] * s.k),
            r1(s.ox + leader[2] * s.k - x),
            r1(s.oy + leader[3] * s.k - y),
          ] as [number, number, number, number]),
      }
    })
  }
  const first = placeLabels(all, clear(data), s.k)
  const stations = all.map((st) =>
    st.kind === "tick" || first.has(st.id) || r.stop !== "tick"
      ? st
      : { ...st, kind: "tick" as const }
  )
  const placed = new Map(
    stations.every((st, i) => st === all[i])
      ? first
      : placeLabels(stations, clear({ ...data, stations }), s.k)
  )
  if (r.schematic !== undefined) {
    const bridge = onTheSava(stations, placed, framed({ ...data, stations }), {
      k: s.k,
      lw: data.lineWidth,
      sava: geo.savaLine,
    })
    for (const [id, c] of bridge) {
      placed.set(id, c)
    }
  }
  return toLabels(stations, placed, s, data.lineWidth, r.lightHubs === true)
}

/**
 * A phone fitted to the whole network names only the termini and the main
 * hubs, within the network's own width and clear of every strand. The termini
 * take the spots beside their marks first, kept off the drop below each hub
 * whose leader runs south. Then the northern hubs, the LEADERED termini left
 * unnamed and last the southern hubs, whose names go deepest, take the
 * nearest clear ground above or below their marks on a hairline leader that
 * crosses no name.
 */
function lowPlacement(
  data: TramMapData,
  ends: Set<string>,
  clear: (d: TramMapData) => Obstacles,
  k: number
) {
  const hubs = data.stations.filter((st) => HUBS.has(st.name))
  const south = hubs.filter((st) => HUBS.get(st.name) === 1)
  const termini = data.stations.filter(
    (st) => ends.has(st.name) && !HUBS.has(st.name)
  )
  const lined = withSides(
    clear({ ...data, stations: [...hubs, ...termini] }),
    data.stations,
    k
  )
  const drops = south.reduce((o, st) => {
    const from = Math.max(st.mark.y1, st.mark.y2)
    return withBand(
      o,
      linePath([
        [st.x, from],
        [st.x, from + LEADER_MAX / k],
      ]),
      SAVA_GAP / k
    )
  }, lined)
  const out: Array<Named> = []
  for (const [id, c] of placeLabels(termini, drops, k)) {
    const st = termini.find((t) => t.id === id)
    if (st) {
      out.push({ st, c })
    }
  }
  const away = [
    ...hubs.filter((st) => !south.includes(st)),
    ...termini.filter(
      (st) => LEADERED.has(st.name) && !out.some((n) => n.st.id === st.id)
    ),
    ...south,
  ]
  for (const st of away) {
    const names = out.map(
      ({ st: o, c }) => labelAt(o, c, k, lined.lineWidth).box
    )
    const n = onLeader(st, walled(lined, out, k), k, names)
    if (n) {
      out.push(n)
    }
  }
  return out
}

type Named = {
  st: TramMapStationLayout
  c: number
  /** Map units: where the leader leaves the mark and meets the name. */
  leader?: [number, number, number, number]
}

/**
 * The nearest clear spot for a station's name along a leader straight up or
 * down from its mark, growing the leader LEADER_STEP px at a time: the mark
 * is stretched to the leader's end and the name placed beside that end.
 */
function onLeader(
  st: TramMapStationLayout,
  obs: Obstacles,
  k: number,
  names: Array<[number, number, number, number]>
): Named | undefined {
  const { x1, y1, x2, y2 } = st.mark
  const [top, bottom] = [Math.min(y1, y2), Math.max(y1, y2)]
  const first = HUBS.get(st.name) ?? LEADERED.get(st.name) ?? -1
  for (const dir of [first, -first]) {
    for (let px = 0; px <= LEADER_MAX; px += LEADER_STEP) {
      const from = dir < 0 ? top : bottom
      const to = from + (dir * px) / k
      const reach = {
        ...st,
        kind: "terminal" as const,
        mark: { x1: st.x, y1: from, x2: st.x, y2: to, broj: null },
        label: { ...st.label, x: st.x - st.label.w / 2, y: to + dir * 40 },
      }
      const c = placeLabels([reach], obs, k).get(st.id)
      if (c === undefined) {
        continue
      }
      if (px === 0) {
        return { st, c: placeLabels([st], obs, k).get(st.id) ?? c }
      }
      const box = labelAt(reach, c, k, obs.lineWidth).box
      const ex = Math.max(box[0], Math.min(box[2], st.x))
      const ey = Math.max(box[1], Math.min(box[3], to))
      const mx = (x1 + x2) / 2
      const pad = SAVA_GAP / k
      const crosses = names.some(([a, b, c2, d]) =>
        Array.from({ length: 33 }, (_, i) => i / 32).some((t) => {
          const [px2, py2] = [mx + (ex - mx) * t, from + (ey - from) * t]
          return (
            px2 > a - pad && px2 < c2 + pad && py2 > b - pad && py2 < d + pad
          )
        })
      )
      if (crosses) {
        continue
      }
      return { st: reach, c, leader: [(x1 + x2) / 2, from, ex, ey] }
    }
  }
  return undefined
}

/** The obstacles with every placed name's box and leader as a wall. */
function walled(obs: Obstacles, placed: Array<Named>, k: number) {
  return placed.reduce((o, { st, c, leader }) => {
    const [a, b, x, y] = labelAt(st, c, k, obs.lineWidth).box
    const led = leader
      ? withBand(
          o,
          linePath([
            [leader[0], leader[1]],
            [leader[2], leader[3]],
          ]),
          SAVA_GAP / k
        )
      : o
    return withBand(
      led,
      linePath([
        [a, b],
        [x, b],
        [x, y],
        [a, y],
        [a, b],
      ]),
      SAVA_GAP / k
    )
  }, obs)
}

/**
 * Names for stops the Sava band left unnamed because they sit on the river
 * (Most mladosti, at the bridge): placed over the band, clear of every
 * name already set.
 */
function onTheSava(
  stations: TramMapData["stations"],
  placed: Map<string, number>,
  framed: Obstacles,
  { k, lw, sava }: { k: number; lw: number; sava: Array<[number, number]> }
) {
  const near = stations.filter(
    (st) =>
      st.kind === "tick" &&
      !placed.has(st.id) &&
      toLine([st.x, st.y], sava) < SAVA_W / k
  )
  const walls = stations.flatMap((st) => {
    const c = placed.get(st.id)
    return c === undefined ? [] : [labelAt(st, c, k, lw).box]
  })
  const obs = walls.reduce(
    (o, [a, b, c, d]) =>
      withBand(
        o,
        linePath([
          [a, b],
          [c, b],
          [c, d],
          [a, d],
          [a, b],
        ]),
        SAVA_GAP / k
      ),
    framed
  )
  return placeLabels(near, obs, k)
}

/** Map units from a point to a polyline. */
const toLine = ([x, y]: [number, number], line: Array<[number, number]>) =>
  Math.min(
    ...line
      .slice(1)
      .map(([bx, by], i) =>
        toSeg({ x, y }, { x: line[i][0], y: line[i][1] }, { x: bx, y: by })
      )
  )

/** The day network's drawn segments, px. */
const daySegments = (layout: TramMapLayout, tx: (p: string) => string) =>
  layout.lines
    .filter((l) => !l.isNight)
    .flatMap((l) => vertexRuns(tx(l.d)))
    .flatMap((run) =>
      run
        .slice(1)
        .map(([x, y], i): [number, number, number, number] => [
          run[i][0],
          run[i][1],
          x,
          y,
        ])
    )

/** Whether a name sits wholly inside the frame, so none is cut at its edge. */
function inFrame(l: Label, width: number, height: number) {
  const [x0, y0, x1, y1] = labelBox(l)
  return x0 >= 0 && y0 >= 0 && x1 <= width && y1 <= height
}

/** The render with labels as SVG text over it, in the app's fonts. */
function preview(
  svg: string,
  placed: Array<Label>,
  token: (name: string) => string
) {
  const fonts = `@font-face{font-family:Heros;font-weight:700;src:url(TeXGyreHeros-Bold.woff2)}@font-face{font-family:Heros;font-weight:400;src:url(TeXGyreHeros-Regular.woff2)}`
  const text = placed.flatMap((l) =>
    l.lines.map((line, i) => {
      const heros = l.font === "heros"
      return `<text x="${l.x}" y="${r1(l.y + i * (l.lh ?? LEADING))}" font-family="${heros ? "Heros" : "Geist Mono"}" font-size="${l.size}" font-weight="${l.weight ?? (heros ? 700 : 400)}" fill="${token(l.fill ?? (heros ? "ink" : "ink-2"))}" stroke="${token("ground")}" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${line}</text>`
    })
  )
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fonts}body{margin:0;overflow:hidden}</style></head><body>${svg.replace("</svg>", `${text.join("")}</svg>`)}</body></html>`
}

/** What every recipe draws from: the committed layout and the shared ground. */
interface Env {
  ctx: ReturnType<typeof makeContext>
  state: ReturnType<typeof stateFromLayout>
  raw: TramMapNetwork
  sc: ReturnType<typeof score>
  d: ReturnType<typeof draw>
  sava: Awaited<ReturnType<typeof loadSava>>
  base: TramMapData
  geo: Geo
  fabric: Fabric | null
  paint: Paint
  token: (name: string) => string
}

/** 1 px ground keylines between neighbouring strands of one colour. */
function keylines(env: Env, pitch: number, radius: number) {
  const { offsets } = lineOffsets(env.ctx, env.d, pitch)
  return offsets.flatMap(({ a, b }, ci) => {
    if ([...a].some(([l, o]) => b.get(l) !== o)) {
      return []
    }
    const order = [...a.entries()].toSorted((p, q) => p[1] - q[1])
    return order
      .slice(1)
      .flatMap(([l, o], i) =>
        tramLineToken(l) === tramLineToken(order[i][0])
          ? [chainPath(env.ctx, env.d, ci, (o + order[i][1]) / 2, radius)]
          : []
      )
  })
}

function fabricAt(
  fabric: Fabric | null,
  s: Screen,
  tx: (d: string) => string,
  frame: [number, number]
) {
  const fit = (d: string, min: number) => cull(tx(d), frame[0], frame[1], min)
  return (
    fabric && {
      buildings: fit(fabric.buildings, 6),
      roads: fit(fabric.roads, 0),
      parks: fit(fabric.parks, 20),
      water: fit(fabric.water, 0),
      disc: {
        cx: r1(s.ox + fabric.disc.cx * s.k),
        cy: r1(s.oy + fabric.disc.cy * s.k),
        r: r1(fabric.disc.r * s.k),
      },
    }
  )
}

/** The railway a recipe draws, as a toggleable layer. */
const railLayer = (r: Recipe, g: Ground, stops: Array<Label>) =>
  r.schematic?.rail === true
    ? layer(
        "pruga",
        railStroke(
          g,
          stops.map((l) => labelBox(l))
        )
      )
    : ""

/** Line paths and station points in px, for overlays such as live trams. */
function onScreen(layout: TramMapLayout, s: Screen, tx: (d: string) => string) {
  return {
    paths: layout.lines.map((l) => ({ broj: l.broj, d: tx(l.d) })),
    stations: layout.stations.map((st) => ({
      id: st.id,
      name: st.name,
      x: r1(s.ox + st.x * s.k),
      y: r1(s.oy + st.y * s.k),
    })),
  }
}

/** One zoom level for the page (LODS=): K's layers in px at that zoom. */
function writeLod(
  file: string,
  [width, height]: [number, number],
  s: Screen,
  strand: number,
  layout: ReturnType<typeof assemble>,
  tx: (d: string) => string,
  parts: { ground: string; seams: string; marks: string; labels: Array<Label> }
) {
  const paths = (night: boolean) =>
    layout.lines
      .filter((l) => l.isNight === night)
      .map((l) => ({ broj: l.broj, d: tx(l.d) }))
  writeFileSync(
    file,
    JSON.stringify({
      k: s.k,
      ox: s.ox,
      oy: s.oy,
      width,
      height,
      strand,
      ground: parts.ground,
      strands: paths(false),
      night: paths(true),
      seams: parts.seams,
      marks: parts.marks,
      labels: parts.labels.map((l) => Object.assign({ box: labelBox(l) }, l)),
    })
  )
  console.log(`${file}: k ${s.k.toFixed(3)}, ${parts.labels.length} labels`)
}

/** The layout redrawn at a screen's strand pitch, its keylines and its ground. */
function drawn(
  env: Env,
  r: Recipe,
  s: Screen,
  frame: [number, number],
  tx: (d: string) => string
) {
  const strands = { pitch: r.w / s.k, radius: r.radius / s.k }
  const river = riverFor(env.ctx, env.sava)
  const layout = assemble(
    env.ctx,
    env.state,
    env.raw,
    env.sc,
    river,
    strands,
    r.schematic === undefined
      ? []
      : env.geo.savaLine.map(([x, y]) => ({ x, y }))
  )
  const seams = keylines(env, strands.pitch, strands.radius)
  const g: Ground = {
    width: frame[0],
    height: frame[1],
    tx,
    river: tx(layout.river.d),
    geo: env.geo,
    fabric: fabricAt(env.fabric, s, tx, frame),
    token: env.token,
    trams: daySegments(layout, tx),
    strand: r.w,
  }
  return { layout, seams, g, pitch: strands.pitch }
}

function render(
  env: Env,
  key: string,
  r: Recipe,
  vp: Viewport,
  lod?: { scale: number; file: string }
) {
  const { width, height, s } = viewOf(
    env.base,
    vp,
    lod?.scale,
    lod ? LOD_PAD : POSTER_PAD
  )
  const chrome = chromeOf(vp, width, height)
  const tx = (p: string) => transform(p, s)
  const { layout, seams, g, pitch } = drawn(env, r, s, [width, height], tx)
  const { paint, token } = env
  const strokes = [
    ...layout.lines
      .filter((l) => !l.isNight)
      .map(
        (l) =>
          `<path d="${tx(l.d)}" stroke="${paint.color(l.broj)}" stroke-width="${r.w}"/>`
      ),
    ...seams.map(
      (p) => `<path d="${tx(p)}" stroke="${paint.ground}" stroke-width="1"/>`
    ),
  ]
  const stops = railYields(
    r,
    g,
    labels(r, layout, s, env.base, g.geo, [width, height], chrome).filter((l) =>
      inFrame(l, width, height)
    )
  )
  const ground = r.background(g) + railLayer(r, g, stops)
  const stationMarks = marks(
    r,
    layout,
    s,
    pitch,
    paint,
    new Set(stops.map((l) => l.id))
  )
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="${paint.ground}"/>`,
    ground,
    `<g fill="none" stroke-linejoin="${r.radius === 0 ? "miter" : "round"}" stroke-linecap="butt">${strokes.join("")}</g>`,
    stationMarks,
    process.env.NIGHT_LINES === "1" ? nightLines(layout, tx, token) : "",
    "</svg>",
  ].join("")
  const placed = [
    ...stops,
    ...kvartNames(
      r,
      env,
      layout,
      s,
      [...stops.map((l) => labelBox(l)), ...chrome],
      [width, height]
    ),
  ]
  if (lod) {
    writeLod(lod.file, [width, height], s, r.w, layout, tx, {
      ground,
      seams: seams.map((p) => tx(p)).join(""),
      marks: stationMarks,
      labels: placed,
    })
    return
  }
  const file = join(OUT, `${key}-${vp}.json`)
  const out = {
    name: r.name,
    note: r.note,
    width,
    height,
    k: s.k,
    svg,
    labels: placed,
    ...onScreen(layout, s, tx),
  }
  writeFileSync(file, JSON.stringify(out))
  writeFileSync(join(OUT, `${key}-${vp}.html`), preview(svg, placed, token))
  console.log(
    `${file}: k ${s.k.toFixed(3)}, ${width}x${height}, ${stops.length}/${layout.stations.length} names, ${placed.length} labels`
  )
}

async function main() {
  const net = loadNetwork(NETWORK, new Set(Object.keys(ANCHORS)))
  const sava = await loadSava(".cache/tram-map/sava.json")
  const ctx = makeContext(net, southBank(net.stations, sava))
  const state = stateFromLayout(
    ctx,
    readJson<TramMapLayout>(
      process.env.TRAM_LAYOUT ?? "data/karta-tramvaja/layout.json"
    )
  )
  let fabric: Fabric | null = null
  try {
    fabric = readJson<Fabric>(join(OUT, "fabric.json"))
  } catch {
    console.warn("no fabric.json: recipe D draws only the Sava")
  }
  const tok = tokens()
  const token = (name: string) => tok.get(name) ?? "#ff00ff"
  const env: Env = {
    ctx,
    state,
    raw: readJson<TramMapNetwork>(NETWORK),
    sc: score(ctx, state),
    d: draw(ctx, state),
    sava,
    base: loadTramMap(),
    geo: {
      ...readJson<Geo>(join(OUT, "geo.json")),
    },
    fabric,
    paint: {
      color: (broj) => token(tramLineToken(broj)),
      ink: token("ink"),
      ground: token("ground"),
    },
    token,
  }
  mkdirSync(OUT, { recursive: true })
  for (const font of ["Bold", "Regular"]) {
    copyFileSync(
      `app/fonts/TeXGyreHeros-${font}.woff2`,
      join(OUT, `TeXGyreHeros-${font}.woff2`)
    )
  }
  const lods = process.env.LODS?.split(",").map(Number)
  if (lods) {
    lods.forEach((scale, i) =>
      render(env, "K", RECIPES.K, "poster", {
        scale,
        file: join(OUT, `lod-${i}.json`),
      })
    )
    return
  }
  const only = process.env.RECIPES?.split(",")
  const views = process.env.VIEWS?.split(",") ?? ["desktop", "mobile"]
  for (const vp of VIEWS) {
    if (!views.includes(vp)) {
      continue
    }
    for (const [key, r] of Object.entries(RECIPES)) {
      if (!only || only.includes(key)) {
        render(env, key, r, vp)
      }
    }
  }
}

await main()
