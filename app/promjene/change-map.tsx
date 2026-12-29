import { cn } from "@/lib/utils"

import { FOCUS } from "./change-parts"
import { LOOKS } from "./map-looks"
import type { MapLook } from "./map-looks"
import type {
  ChangeMapData,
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

const CROSS = 2.4

function Stop({
  kind,
  x,
  y,
  look,
}: {
  kind: StopKind
  x: number
  y: number
  look: MapLook
}) {
  const { r, width, fill, color } = look.stop[kind]
  return (
    <>
      <circle cx={x} cy={y} r={r + width / 2 + 1.5} fill={look.casing} />
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={fill}
        stroke={color}
        strokeWidth={width}
      />
      {kind === "closed" && (
        <path
          d={`M${x - CROSS} ${y - CROSS}l${CROSS * 2} ${CROSS * 2}m0 ${-CROSS * 2}l${-CROSS * 2} ${CROSS * 2}`}
          stroke={color}
          strokeWidth={1.8}
        />
      )}
    </>
  )
}

function Route({
  kind,
  d,
  look,
  casing = false,
}: {
  kind: LineKind
  d: string
  look: MapLook
  casing?: boolean
}) {
  const line = look.line[kind]
  return (
    <path
      d={d}
      fill="none"
      stroke={casing ? look.casing : line.color}
      strokeWidth={casing ? line.casing : line.width}
      strokeDasharray={casing ? undefined : line.dash}
      strokeLinejoin="round"
      strokeLinecap={casing || line.dash === undefined ? "round" : "butt"}
    />
  )
}

function Label({ label, look }: { label: MapLabel; look: MapLook }) {
  const { kind, text, x, y, w, h, angle } = label
  const { fill, halo, bold, box } = look.label[kind]
  const large = kind.startsWith("box")
  const [cx, cy] = box ? [x + w / 2, y + h / 2] : [x, y]
  const rows = text.split("\n")
  const top = cy + (large ? 5.6 : 4.2) - (rows.length - 1) * 8
  return (
    <>
      {box && (
        <rect
          x={x + 0.5}
          y={y + 0.5}
          width={w - 1}
          height={h - 1}
          fill={box.fill}
          stroke={box.edge}
        />
      )}
      <text
        textAnchor="middle"
        className={cn(
          large ? "font-heros text-body" : "font-mono text-label",
          bold && "font-bold"
        )}
        fill={fill}
        stroke={halo}
        strokeWidth={halo === undefined ? undefined : 4}
        strokeLinejoin="round"
        paintOrder="stroke"
        transform={
          angle === undefined ? undefined : `rotate(${angle} ${cx} ${cy})`
        }
      >
        {rows.map((row, i) => (
          <tspan key={row} x={cx} y={top + i * 16}>
            {row}
          </tspan>
        ))}
      </text>
    </>
  )
}

/** Draw order: what stopped, what stays, what is new. */
const RANK: Record<LineKind, number> = { closed: 0, same: 1, runs: 2, new: 3 }

function Frame({
  frame: { w, h, lines, stops, labels },
  look,
  className,
}: {
  frame: MapFrame
  look: MapLook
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
        <Route key={l.d} {...l} look={look} casing />
      ))}
      {ranked.map((l) => (
        <Route key={l.d} {...l} look={look} />
      ))}
      {stops.map((s) => (
        <Stop key={`${s.x} ${s.y}`} {...s} look={look} />
      ))}
      {labels.map((l) => (
        <Label key={`${l.text} ${l.x} ${l.y}`} label={l} look={look} />
      ))}
    </svg>
  )
}

/** The desktop frame starts where the phone image runs out of width. */
const WIDE = "(min-width: 512px)"

function City({ map: { id, look, phone, desktop } }: { map: ChangeMapData }) {
  const file = (size: string, end: string) =>
    `/promjene/${id}-${look}-${size}@${end}`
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

function Swatch({ kind, look }: { kind: LegendKind; look: MapLook }) {
  return (
    <svg
      width={28}
      height={16}
      aria-hidden
      className="shrink-0"
      style={{ background: look.swatch }}
    >
      {kind === "closed-stop" || kind === "new-stop" ? (
        <Stop
          kind={kind === "new-stop" ? "new" : "closed"}
          x={14}
          y={8}
          look={look}
        />
      ) : (
        <Route kind={kind} d="M0 8H28" look={look} />
      )}
    </svg>
  )
}

export function ChangeMap({ map }: { map: ChangeMapData }) {
  const { phone, desktop, alt, legend, note } = map
  const look = LOOKS[map.look]
  return (
    <div className="max-w-[620px]">
      <div
        role="img"
        aria-label={alt}
        className="relative h-(--phone) overflow-hidden min-[512px]:h-(--desktop)"
        style={{
          ["--phone" as string]: `${phone.h}px`,
          ["--desktop" as string]: `${desktop.h}px`,
        }}
      >
        <City map={map} />
        <Frame frame={phone} look={look} className="min-[512px]:hidden" />
        <Frame
          frame={desktop}
          look={look}
          className="hidden min-[512px]:block"
        />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2 font-mono text-label text-ink-muted">
        {legend.map(({ kind, text }) => (
          <span key={text} className="flex gap-2">
            <Swatch kind={kind} look={look} />
            {text}
          </span>
        ))}
        <a
          href="https://www.openstreetmap.org/copyright"
          className={cn(
            "ml-auto text-ink-faint transition-colors hover:text-ink",
            FOCUS
          )}
        >
          © OpenStreetMap
        </a>
      </div>
      {note !== undefined && (
        <p className="pt-1 font-mono text-label text-ink-faint">{note}</p>
      )}
    </div>
  )
}
