"use client"

import type { TramMapData, TramMapLine } from "@/lib/tram-map-data"
import { tramLineColor } from "@/lib/tram-lines"
import { badgeInk } from "./line-badge"
import type { Lod, LodLabel } from "./lod"
import type { Layers } from "./layers"
import { hits, lodToScreen } from "./screen"
import type { Rect, Screen } from "./screen"

const FADE = 0.3
const BADGE_W = 22
const BADGE_H = 16
/** Below this zoom the termini carry no badges unless a line is selected. */
const BADGE_K = 0.17

/** A label's box on screen: its anchor moves with the map, its size stays. */
function screenBox(lod: Lod, s: Screen, l: LodLabel): Rect {
  const [ax, ay] = lodToScreen(lod, s, l.x, l.y)
  return [
    ax + l.box[0] - l.x,
    ay + l.box[1] - l.y,
    ax + l.box[2] - l.x,
    ay + l.box[3] - l.y,
  ]
}

/** Lines that end at each station: the selected one, else every day line (and night ones when shown). */
function termini(
  lines: Array<TramMapLine>,
  activeLine: string | null,
  night: boolean
) {
  const at = new Map<string, Array<string>>()
  for (const l of lines) {
    const shown =
      activeLine === null ? !l.isNight || night : l.broj === activeLine
    if (!shown) {
      continue
    }
    for (const id of new Set([l.stations[0], l.stations.at(-1)])) {
      if (id !== undefined) {
        at.set(id, [...(at.get(id) ?? []), l.broj])
      }
    }
  }
  return at
}

type Placed = { x: number; y: number; lines: Array<string> }

/**
 * A stack of line badges at each terminus, below its mark where that is
 * free, else above, right or left; nothing along shared runs.
 */
function placeBadges(
  data: Pick<TramMapData, "stations" | "lines">,
  screen: Screen,
  taken: Array<Rect>,
  activeLine: string | null,
  night: boolean
) {
  const pos = new Map(data.stations.map((s) => [s.id, s]))
  const out: Array<Placed> = []
  for (const [id, lines] of termini(data.lines, activeLine, night)) {
    const s = pos.get(id)
    if (!s) {
      continue
    }
    const [x, y] = [screen.ox + s.x * screen.k, screen.oy + s.y * screen.k]
    const h = lines.length * (BADGE_H + 1) - 1
    const spot = [
      [x - BADGE_W / 2, y + 10],
      [x - BADGE_W / 2, y - 10 - h],
      [x + 12, y - h / 2],
      [x - 12 - BADGE_W, y - h / 2],
    ]
      .map(([bx, by]): Rect => [bx, by, bx + BADGE_W, by + h])
      .find((r) => !taken.some((t) => hits(t, r)))
    if (spot) {
      taken.push(spot)
      out.push({
        x: spot[0],
        y: spot[1],
        lines: lines.toSorted((a, b) => Number(a) - Number(b)),
      })
    }
  }
  return out
}

function Badges({
  placed,
  lod,
  screen,
}: {
  placed: Array<Placed>
  lod: Lod
  screen: Screen
}) {
  const f = screen.k / lod.k
  const at = (b: Placed) =>
    "translate(" +
    (lod.ox + ((b.x - screen.ox) / screen.k) * lod.k) +
    " " +
    (lod.oy + ((b.y - screen.oy) / screen.k) * lod.k) +
    ") scale(" +
    1 / f +
    ")"
  return (
    <g aria-hidden>
      {placed.map((b) => (
        <g key={b.lines.join("-") + "@" + b.x} transform={at(b)}>
          {b.lines.map((broj, i) => (
            <g key={broj} transform={"translate(0 " + i * (BADGE_H + 1) + ")"}>
              <rect
                width={BADGE_W}
                height={BADGE_H}
                fill={tramLineColor(broj)}
              />
              <text
                x={BADGE_W / 2}
                y={12}
                textAnchor="middle"
                className="font-mono"
                fontSize={12}
                fill={badgeInk(broj)}
              >
                {broj}
              </text>
            </g>
          ))}
        </g>
      ))}
    </g>
  )
}

/** Hairlines from a mark to a name set away from it in clear ground. */
function Leaders({ shown, f }: { shown: Array<LodLabel>; f: number }) {
  return shown.flatMap((l) =>
    l.leader
      ? [
          <line
            key={"leader-" + (l.id ?? "")}
            x1={l.leader[0]}
            y1={l.leader[1]}
            x2={l.x + l.leader[2] / f}
            y2={l.y + l.leader[3] / f}
            stroke="var(--ink)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />,
        ]
      : []
  )
}

/**
 * The level's placed names, kept at their design size whatever the zoom
 * within the level, hidden where the page chrome or the screen edge cuts
 * them, and the terminus badges in the space they leave.
 */
export function LodLabels({
  lod,
  screen,
  chrome,
  activeLine,
  data,
  layers,
}: {
  lod: Lod
  screen: Screen
  chrome: Array<Rect>
  activeLine: string | null
  data: Pick<TramMapData, "stations" | "lines">
  layers: Layers
}) {
  const f = screen.k / lod.k
  const onLine = new Set(
    activeLine === null
      ? []
      : data.stations
          .filter((s) => s.lines.includes(activeLine))
          .map((s) => s.id)
  )
  const shown = lod.labels
    .filter((l) =>
      l.id === undefined
        ? layers.kvartNames && layers.kvartovi
        : layers.stopNames
    )
    .map((l) => ({ l, box: screenBox(lod, screen, l) }))
    .filter(({ box }) => !chrome.some((c) => hits(c, box)))
  const badges =
    activeLine === null && screen.k < BADGE_K
      ? []
      : placeBadges(
          data,
          screen,
          [...chrome, ...shown.map((s) => s.box)],
          activeLine,
          layers.nocne
        )
  return (
    <g aria-hidden>
      <Badges placed={badges} lod={lod} screen={screen} />
      <Leaders shown={shown.map(({ l }) => l)} f={f} />
      {shown.map(({ l }) => {
        const heros = l.font === "heros"
        const faded =
          activeLine !== null && l.id !== undefined && !onLine.has(l.id)
        return (
          <text
            key={(l.id ?? "k") + "-" + l.lines.join(" ")}
            transform={
              "translate(" + l.x + " " + l.y + ") scale(" + 1 / f + ")"
            }
            className={heros ? "font-heros" : "font-mono"}
            fontSize={l.size}
            fontWeight={l.weight ?? (heros ? 700 : 400)}
            fill={"var(--" + (l.fill ?? (heros ? "ink" : "ink-2")) + ")"}
            stroke="var(--ground)"
            strokeWidth={3}
            paintOrder="stroke"
            strokeLinejoin="round"
            opacity={faded ? FADE : 1}
          >
            {l.lines.map((line, i) => (
              <tspan key={line} x={0} y={i * (l.lh ?? 22)}>
                {line}
              </tspan>
            ))}
          </text>
        )
      })}
    </g>
  )
}
