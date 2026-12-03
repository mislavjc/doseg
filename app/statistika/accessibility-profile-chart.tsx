"use client"

import { scaleLinear } from "@visx/scale"
import { Group } from "@visx/group"
import { LinePath } from "@visx/shape"
import { GridRows, GridColumns } from "@visx/grid"
import { useElementWidth } from "@/hooks/use-element-width"

export type HourDatum = { hour: number; cells: number }

export interface ChartLine {
  id: string
  data: Array<HourDatum>
  color: string
  width: number
  dash?: string
}

const CHART_H = 300
const MARGIN = { top: 28, right: 24, bottom: 36, left: 44 }

export function ProfileChart({
  lines,
  hours,
  peak,
  trough,
}: {
  lines: Array<ChartLine>
  hours: Array<number>
  peak: HourDatum
  trough: HourDatum
}) {
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const innerW = Math.max(0, w - MARGIN.left - MARGIN.right)
  const innerH = CHART_H - MARGIN.top - MARGIN.bottom

  const maxCells = Math.max(...lines.flatMap((l) => l.data.map((d) => d.cells)))
  const yMax = Math.ceil(maxCells / 100) * 100 || maxCells + 50

  const xScale = scaleLinear<number>({
    domain: [hours[0], hours[hours.length - 1]],
    range: [0, innerW],
  })
  const yScale = scaleLinear<number>({ domain: [0, yMax], range: [innerH, 0] })
  const yTicks = Array.from(
    { length: Math.min(6, Math.ceil(yMax / 100) + 1) },
    (_, i) => Math.round((yMax / 5) * i)
  )
  return (
    <div ref={ref} className="relative w-full" style={{ height: CHART_H }}>
      {w > 0 && (
        <svg
          width={w}
          height={CHART_H}
          className="block"
          role="img"
          aria-label="24-satni profil dostupnosti - linijski grafikon"
        >
          <Group top={MARGIN.top} left={MARGIN.left}>
            <ChartGrid
              xScale={xScale}
              yScale={yScale}
              innerW={innerW}
              innerH={innerH}
              yTicks={yTicks}
              hours={hours}
            />
            <ChartAxes
              xScale={xScale}
              yScale={yScale}
              innerW={innerW}
              innerH={innerH}
              yTicks={yTicks}
              hours={hours}
            />
            <ChartLines lines={lines} xScale={xScale} yScale={yScale} />
            <ChartMarkers
              peak={peak}
              trough={trough}
              xScale={xScale}
              yScale={yScale}
              innerW={innerW}
            />
          </Group>
        </svg>
      )}
    </div>
  )
}

type LinearScale = ReturnType<typeof scaleLinear<number>>

function ChartGrid({
  xScale,
  yScale,
  innerW,
  innerH,
  yTicks,
  hours,
}: {
  xScale: LinearScale
  yScale: LinearScale
  innerW: number
  innerH: number
  yTicks: Array<number>
  hours: Array<number>
}) {
  return (
    <>
      <GridRows
        scale={yScale}
        width={innerW}
        tickValues={yTicks}
        stroke="var(--ink-faint)"
        strokeOpacity={0.15}
        strokeWidth={1}
      />
      <GridColumns
        scale={xScale}
        height={innerH}
        tickValues={hours.filter((h) => h % 3 === 0)}
        stroke="var(--ink-faint)"
        strokeOpacity={0.1}
        strokeWidth={1}
      />
      <line
        x1={0}
        y1={0}
        x2={0}
        y2={innerH}
        stroke="var(--ink-ghost)"
        strokeWidth={0.5}
      />
      <line
        x1={0}
        y1={innerH}
        x2={innerW}
        y2={innerH}
        stroke="var(--ink-ghost)"
        strokeWidth={0.5}
      />
    </>
  )
}

function ChartAxes({
  xScale,
  yScale,
  innerW,
  innerH,
  yTicks,
  hours,
}: {
  xScale: LinearScale
  yScale: LinearScale
  innerW: number
  innerH: number
  yTicks: Array<number>
  hours: Array<number>
}) {
  return (
    <>
      {yTicks.map((v) => (
        <text
          key={v}
          x={-8}
          y={yScale(v) + 1}
          textAnchor="end"
          dominantBaseline="middle"
          className="fill-ink-muted font-mono text-label"
        >
          {v}
        </text>
      ))}
      {hours
        .filter((h) =>
          innerW < 400 ? h % 6 === 5 : h % 2 === 1 || h === 5 || h === 23
        )
        .map((h) => (
          <text
            key={h}
            x={xScale(h)}
            y={innerH + 16}
            textAnchor="middle"
            className="fill-ink-muted font-mono text-label"
          >
            {h}:00
          </text>
        ))}
      <text
        x={innerW / 2}
        y={innerH + 30}
        textAnchor="middle"
        className="fill-ink-muted font-mono text-label font-bold"
      >
        sat
      </text>
      <text
        x={-30}
        y={-14}
        textAnchor="start"
        className="fill-ink-muted font-mono text-label font-bold"
      >
        ćelije
      </text>
    </>
  )
}

function ChartLines({
  lines,
  xScale,
  yScale,
}: {
  lines: Array<ChartLine>
  xScale: LinearScale
  yScale: LinearScale
}) {
  return (
    <>
      {lines.map((line) => (
        <LinePath<HourDatum>
          key={line.id}
          data={line.data}
          x={(d) => xScale(d.hour)}
          y={(d) => yScale(d.cells)}
          stroke={line.color}
          strokeWidth={line.width}
          strokeDasharray={line.dash}
          strokeLinecap="round"
        />
      ))}
    </>
  )
}

function ChartMarkers({
  peak,
  trough,
  xScale,
  yScale,
  innerW,
}: {
  peak: HourDatum
  trough: HourDatum
  xScale: LinearScale
  yScale: LinearScale
  innerW: number
}) {
  const labelAt = (hour: number) =>
    xScale(hour) > innerW - 40
      ? { x: xScale(hour) - 6, textAnchor: "end" as const }
      : { x: xScale(hour) + 6, textAnchor: "start" as const }

  return (
    <>
      <circle
        cx={xScale(peak.hour)}
        cy={yScale(peak.cells)}
        r={4}
        fill="var(--ink-muted)"
        stroke="white"
        strokeWidth={1.5}
      />
      <circle
        cx={xScale(trough.hour)}
        cy={yScale(trough.cells)}
        r={4}
        fill="var(--ink-muted)"
        stroke="white"
        strokeWidth={1.5}
      />
      <text
        {...labelAt(peak.hour)}
        y={yScale(peak.cells) - 6}
        className="fill-ink-muted font-mono text-label"
      >
        vrh
      </text>
      <text
        {...labelAt(trough.hour)}
        y={yScale(trough.cells) + 12}
        className="fill-ink-muted font-mono text-label"
      >
        dno
      </text>
    </>
  )
}
