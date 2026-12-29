import { cn } from "@/lib/utils"

import { FOCUS } from "./change-parts"
import type {
  ChangeMapData,
  LabelKind,
  LegendKind,
  LineKind,
  MapFrame,
  MapLabel,
  StopKind,
} from "./map-types"

/** The map of one ZET change: a ready-made image of the city under SVG lines
 *  and names, from scripts/change-maps/build.ts. Both sit at 1 unit = 1 CSS
 *  pixel, centred, and the column crops the sides, so type stays at 12 and
 *  16 px. The only place that knows how a map is drawn. */

const BLUE = "var(--zg-blue)"
const INK = "var(--ink)"
const SLATE = "var(--ink-2)"
const WHITE = "var(--ground)"

const LINE: Record<LineKind, { color: string; width: number }> = {
  same: { color: SLATE, width: 4 },
  runs: { color: BLUE, width: 7 },
  new: { color: BLUE, width: 7 },
  closed: { color: INK, width: 7 },
}

const STRONG = "font-heros text-body font-bold fill-ink"
const NAME = "font-heros text-label"
/** Each kind of name has its own voice. */
const TEXT: Record<LabelKind, string> = {
  "box-new": STRONG,
  "box-end": STRONG,
  "box-plain": STRONG,
  say: STRONG,
  tag: "font-mono text-label font-bold fill-ground",
  "tag-same": "font-mono text-label font-bold fill-ground",
  stop: cn(NAME, "fill-ink-2"),
  "stop-new": cn(NAME, "fill-zg-blue font-bold"),
  "stop-closed": cn(NAME, "fill-ink font-bold"),
  place: "font-heros text-body tracking-[0.04em] fill-ink-muted",
  street: cn(NAME, "fill-ink-muted"),
  water: cn(NAME, "fill-zg-blue italic"),
}

const RING = {
  same: { r: 3.5, width: 2, color: SLATE },
  end: { r: 6, width: 4, color: BLUE },
  new: { r: 6, width: 3, color: BLUE },
}

function Stop({ kind, x, y }: { kind: StopKind; x: number; y: number }) {
  if (kind === "runs") {
    return <circle cx={x} cy={y} r={2.25} fill={WHITE} />
  }
  if (kind === "closed") {
    return (
      <>
        <circle cx={x} cy={y} r={8.5} fill={WHITE} />
        <circle cx={x} cy={y} r={7} fill={INK} />
        <path
          d={`M${x - 2.5} ${y - 2.5}l5 5m0 -5l-5 5`}
          stroke={WHITE}
          strokeWidth={2}
        />
      </>
    )
  }
  const { r, width, color } = RING[kind]
  return (
    <>
      <circle cx={x} cy={y} r={r + width / 2 + 1.5} fill={WHITE} />
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={WHITE}
        stroke={color}
        strokeWidth={width}
      />
    </>
  )
}

/** The route as strokes of falling width: a white edge, its colour, and for a
 *  closed stretch white again, since that is the same line emptied. */
function Route({
  kind,
  d,
  edge = false,
}: {
  kind: LineKind
  d: string
  edge?: boolean
}) {
  const { color, width } = LINE[kind]
  const closed = kind === "closed"
  const strokes = edge
    ? [{ stroke: WHITE, strokeWidth: width + 4 }]
    : [
        { stroke: color, strokeWidth: width },
        ...(closed ? [{ stroke: WHITE, strokeWidth: width - 3 }] : []),
      ]
  return strokes.map((stroke) => (
    <path
      key={stroke.strokeWidth}
      d={d}
      fill="none"
      strokeLinejoin="round"
      strokeLinecap={closed && !edge ? "butt" : "round"}
      {...stroke}
    />
  ))
}

/** A line number as on the chips of the page, with words beside it, read from
 *  the side that faces the line. */
function Plate({
  label: { x, w, kind, anchor, note },
  number,
  y,
}: {
  label: MapLabel
  number: string
  y: number
}) {
  const width = Math.round(number.length * 7.2 + 10)
  const end = anchor === "end"
  const left = end ? x + w - width : x
  return (
    <>
      <rect
        x={left}
        y={y}
        width={width}
        height={20}
        fill={kind === "tag-same" ? SLATE : BLUE}
      />
      <text
        x={left + width / 2}
        y={y + 14}
        textAnchor="middle"
        className={TEXT.tag}
      >
        {number}
      </text>
      {note !== undefined && (
        <text
          x={end ? left - 6 : left + width + 6}
          y={y + 14}
          textAnchor={end ? "end" : "start"}
          className={TEXT.stop}
        >
          {note}
        </text>
      )}
    </>
  )
}

/** Where the text touches its stop. */
const SIDE = { start: 0, middle: 0.5, end: 1 }

function Label({ label }: { label: MapLabel }) {
  const { kind, text, x, y, w, h, angle, anchor = "middle", badge } = label
  if (kind === "tag" || kind === "tag-same") {
    return <Plate label={label} number={text} y={y} />
  }
  const rows = text.split("\n")
  const large = kind === "say" || kind === "place"
  const [step, base] = large ? [20, 15.6] : [16, 12.2]
  const top = kind.startsWith("box")
    ? 16.5
    : (h - rows.length * step) / 2 + base
  return (
    <>
      <text
        textAnchor={anchor}
        className={TEXT[kind]}
        transform={
          angle === undefined
            ? undefined
            : `rotate(${angle} ${x + w / 2} ${y + h / 2})`
        }
      >
        {rows.map((row, i) => (
          <tspan key={row} x={x + w * SIDE[anchor]} y={y + top + i * step}>
            {row}
          </tspan>
        ))}
      </text>
      {badge !== undefined && <Plate label={label} number={badge} y={y + 24} />}
    </>
  )
}

/** Draw order: what stopped, what stays, what is new. */
const RANK: Record<LineKind, number> = { closed: 0, same: 1, runs: 2, new: 3 }

function Frame({
  frame: { w, h, lines, stops, labels },
  className,
}: {
  frame: MapFrame
  className: string
}) {
  const ranked = lines.toSorted((a, b) => RANK[a.kind] - RANK[b.kind])
  return (
    <svg
      width={w}
      height={h}
      aria-hidden
      className={cn(
        "absolute top-0 left-1/2 max-w-none -translate-x-1/2",
        className
      )}
    >
      {ranked.map((l) => (
        <Route key={l.d} {...l} edge />
      ))}
      {ranked.map((l) => (
        <Route key={l.d} {...l} />
      ))}
      {stops.map((s) => (
        <Stop key={`${s.x} ${s.y}`} {...s} />
      ))}
      {labels.map((l) => (
        <Label key={`${l.text} ${l.x} ${l.y}`} label={l} />
      ))}
    </svg>
  )
}

/** The desktop frame starts where the phone image runs out of width. */
const WIDE = "(min-width: 512px)"

function City({ map: { id, phone, desktop } }: { map: ChangeMapData }) {
  const file = (size: string, end: string) => `/promjene/${id}-${size}@${end}`
  const avif = (size: string) =>
    `${file(size, "2x.avif")} 2x, ${file(size, "3x.avif")} 3x`
  return (
    <picture>
      <source
        media={WIDE}
        type="image/avif"
        srcSet={avif("desktop")}
        width={desktop.w}
        height={desktop.h}
      />
      <source
        media={WIDE}
        srcSet={file("desktop", "2x.webp")}
        width={desktop.w}
        height={desktop.h}
      />
      <source type="image/avif" srcSet={avif("phone")} />
      <img
        src={file("phone", "2x.webp")}
        width={phone.w}
        height={phone.h}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute top-0 left-1/2 max-w-none -translate-x-1/2"
      />
    </picture>
  )
}

function Swatch({ kind }: { kind: LegendKind }) {
  return (
    <svg width={28} height={18} aria-hidden className="shrink-0">
      {kind === "closed-stop" || kind === "new-stop" ? (
        <Stop kind={kind === "new-stop" ? "new" : "closed"} x={14} y={9} />
      ) : (
        <Route kind={kind} d="M0 9H28" />
      )}
    </svg>
  )
}

/** Wording set by the licence of the elevation data. */
export const COPERNICUS_NOTICE =
  "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved"

const CREDIT = cn("text-ink-faint transition-colors hover:text-ink", FOCUS)

/** Under the map: what its lines mean, where they do not say so themselves,
 *  and the credits its data asks for. */
function Legend({ map: { legend, relief } }: { map: ChangeMapData }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2 font-mono text-label text-ink-muted">
      {legend.map(({ kind, text }) => (
        <span key={text} className="flex gap-2">
          <Swatch kind={kind} />
          {text}
        </span>
      ))}
      <span className="ml-auto flex flex-wrap justify-end gap-x-4">
        {relief && (
          <a
            href="https://dataspace.copernicus.eu/"
            title={COPERNICUS_NOTICE}
            className={CREDIT}
          >
            reljef: Copernicus
          </a>
        )}
        <a href="https://www.openstreetmap.org/copyright" className={CREDIT}>
          © OpenStreetMap
        </a>
      </span>
    </div>
  )
}

export function ChangeMap({ map }: { map: ChangeMapData }) {
  const { phone, desktop, alt, note } = map
  return (
    <div className="max-w-[620px]">
      <div
        role="img"
        aria-label={alt}
        // With larger text the page's margins grow; the map keeps its width.
        className="relative h-(--phone) overflow-hidden max-[511px]:mx-[min(0px,16px-1rem)] min-[512px]:h-(--desktop)"
        style={{
          ["--phone" as string]: `${phone.h}px`,
          ["--desktop" as string]: `${desktop.h}px`,
        }}
      >
        <City map={map} />
        <Frame frame={phone} className="min-[512px]:hidden" />
        <Frame frame={desktop} className="hidden min-[512px]:block" />
      </div>
      <Legend map={map} />
      {note !== undefined && (
        <p className="pt-1 font-mono text-label text-ink-faint">{note}</p>
      )}
    </div>
  )
}
