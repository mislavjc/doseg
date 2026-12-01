import type { scaleLinear, scaleTime } from "@visx/scale"
import { Group } from "@visx/group"
import { Bar } from "@visx/shape"
import { GridRows } from "@visx/grid"
import { cn } from "@/lib/utils"
import { useElementWidth } from "@/hooks/use-element-width"

type XScale = ReturnType<typeof scaleTime<number>>
type YScale = ReturnType<typeof scaleLinear<number>>

const CHART_HEIGHT = 240
const MARGIN = { top: 16, right: 48, bottom: 40, left: 16 }
export const INNER_HEIGHT = CHART_HEIGHT - MARGIN.top - MARGIN.bottom

export function computeBarLayout(
  points: Array<{ ts: number }>,
  xScale: XScale,
  minWidth: number,
  factor: number
) {
  const gap =
    points.length > 1
      ? Math.abs(
          (xScale(new Date(points[1].ts * 1000)) ?? 0) -
            (xScale(new Date(points[0].ts * 1000)) ?? 0)
        )
      : 8
  return { gap, barWidth: Math.max(minWidth, gap * factor) }
}

export function useChartWidth() {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  return [ref, width, Math.max(0, width - MARGIN.left - MARGIN.right)] as const
}

export function ChartSvg({
  chartRef,
  width,
  clip,
  label,
  children,
}: {
  chartRef: ReturnType<typeof useChartWidth>[0]
  width: number
  clip?: boolean
  label: string
  children: React.ReactNode
}) {
  return (
    <div
      ref={chartRef}
      className={cn("relative w-full", clip && "overflow-hidden")}
      style={{ height: CHART_HEIGHT }}
    >
      {width > 0 && (
        <svg
          width={width}
          height={CHART_HEIGHT}
          className="block"
          role="img"
          aria-label={label}
        >
          <Group top={MARGIN.top} left={MARGIN.left}>
            {children}
          </Group>
        </svg>
      )}
    </div>
  )
}

export function ChartGrid({
  yScale,
  yTicks,
  innerWidth,
}: {
  yScale: YScale
  yTicks: Array<number>
  innerWidth: number
}) {
  return (
    <GridRows
      scale={yScale}
      width={innerWidth}
      tickValues={yTicks}
      stroke="var(--hairline-strong)"
      strokeOpacity={0.5}
      strokeWidth={1}
      strokeDasharray="4 4"
      className=""
    />
  )
}

export function TimeBars<P extends { ts: number }>({
  points,
  xScale,
  yScale,
  barWidth,
  hovered,
  value,
  color,
}: {
  points: Array<P>
  xScale: XScale
  yScale: YScale
  barWidth: number
  hovered: P | null
  value: (p: P) => number
  color: (v: number) => string
}) {
  return (
    <>
      {points.map((p) => {
        const v = value(p)
        const barHeight = Math.max(
          INNER_HEIGHT - (yScale(v) ?? INNER_HEIGHT),
          4
        )
        return (
          <Bar
            key={p.ts}
            x={(xScale(new Date(p.ts * 1000)) ?? 0) - barWidth / 2}
            y={INNER_HEIGHT - barHeight}
            width={barWidth}
            height={barHeight}
            fill={color(v)}
            fillOpacity={hovered === p ? 1 : 0.85}
          />
        )
      })}
    </>
  )
}

export function HitAreas<P extends { ts: number }>({
  points,
  xScale,
  gap,
  onHover,
}: {
  points: Array<P>
  xScale: XScale
  gap: number
  onHover: (p: P | null) => void
}) {
  return (
    <>
      {points.map((p) => (
        <rect
          key={p.ts}
          x={(xScale(new Date(p.ts * 1000)) ?? 0) - gap / 2}
          y={0}
          width={gap}
          height={INNER_HEIGHT}
          fill="transparent"
          onPointerEnter={() => onHover(p)}
          onPointerLeave={() => onHover(null)}
          className="cursor-crosshair outline-none"
        />
      ))}
    </>
  )
}

export function ChartYLabels({
  ticks,
  yScale,
  innerWidth,
  format,
}: {
  ticks: Array<number>
  yScale: YScale
  innerWidth: number
  format: (v: number) => string
}) {
  return (
    <>
      {ticks.map((v) => (
        <text
          key={v}
          x={innerWidth + 8}
          y={(yScale(v) ?? 0) + 1}
          textAnchor="start"
          dominantBaseline="middle"
          className="fill-ink-muted font-mono text-label"
        >
          {format(v)}
        </text>
      ))}
    </>
  )
}

export function SvgTooltip({
  x,
  y,
  innerWidth,
  title,
  value,
  subtitle,
  color,
}: {
  x: number
  y: number
  innerWidth: number
  title: string
  value: string
  subtitle?: string
  color: string
}) {
  const width = 156
  const height = subtitle ? 76 : 56
  const adjustedX = Math.max(0, Math.min(x - width / 2, innerWidth - width))
  const adjustedY = Math.max(0, y - height - 12)

  return (
    <g className="pointer-events-none transition-all duration-200 ease-out">
      <g transform={`translate(${adjustedX}, ${adjustedY})`}>
        <rect
          width={width}
          height={height}
          className="fill-white stroke-ink-ghost"
          strokeWidth={1}
        />
        <text x={14} y={22} className="fill-ink-muted font-mono text-label">
          {title}
        </text>
        <circle cx={18} cy={39} r={3.5} fill={color} />
        <text x={28} y={44} className="fill-ink font-heros text-head font-bold">
          {value}
        </text>
        {subtitle && (
          <text x={14} y={64} className="fill-ink-muted font-mono text-label">
            {subtitle}
          </text>
        )}
      </g>
    </g>
  )
}
