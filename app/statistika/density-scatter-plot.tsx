"use client"

import { scaleLinear, scaleSqrt } from "@visx/scale"
import { Group } from "@visx/group"
import { GridRows } from "@visx/grid"
import { useElementWidth } from "@/hooks/use-element-width"
import type { computeScatterData, DensityDatum } from "./stat-data"

type ScatterData = ReturnType<typeof computeScatterData>

export function ScatterPlot({ scatter }: { scatter: ScatterData }) {
  const [ref, scatterW] = useElementWidth<HTMLDivElement>()
  const scatterMargin = { top: 20, right: 16, bottom: 50, left: 40 }
  const scatterH = 320
  const scatterInnerW = Math.max(
    0,
    scatterW - scatterMargin.left - scatterMargin.right
  )
  const scatterInnerH = scatterH - scatterMargin.top - scatterMargin.bottom
  const scatterCeilDensity =
    Math.ceil(scatter.maxDensity / 100) * 100 || scatter.maxDensity + 10
  const scatterXScale = scaleLinear<number>({
    domain: [0, scatterCeilDensity],
    range: [0, scatterInnerW],
  })
  const scatterYScale = scaleLinear<number>({
    domain: [0, 100],
    range: [scatterInnerH, 0],
  })
  const scatterMaxPop = Math.max(
    ...scatter.densityData.map((d) => d.population)
  )
  const scatterRScale = scaleSqrt<number>({
    domain: [0, scatterMaxPop],
    range: [4, 18],
  })

  return (
    <div ref={ref} className="w-full" style={{ height: scatterH }}>
      {scatterW > 0 && (
        <svg
          width={scatterW}
          height={scatterH}
          className="block"
          role="img"
          aria-label="Raspršeni dijagram gustoće stanovništva i rezultata povezanosti po kvartovima"
        >
          <Group top={scatterMargin.top} left={scatterMargin.left}>
            <ScatterGrid
              scatterYScale={scatterYScale}
              scatterInnerW={scatterInnerW}
              scatterInnerH={scatterInnerH}
            />
            <ScatterAxes
              scatterXScale={scatterXScale}
              scatterYScale={scatterYScale}
              scatterInnerW={scatterInnerW}
              scatterInnerH={scatterInnerH}
              scatterCeilDensity={scatterCeilDensity}
            />
            <ScatterPoints
              densityData={scatter.densityData}
              scatterXScale={scatterXScale}
              scatterYScale={scatterYScale}
              scatterRScale={scatterRScale}
            />
            <ScatterLabels
              scatter={scatter}
              scatterXScale={scatterXScale}
              scatterYScale={scatterYScale}
              scatterRScale={scatterRScale}
            />
          </Group>
        </svg>
      )}
    </div>
  )
}

function ScatterGrid({
  scatterYScale,
  scatterInnerW,
  scatterInnerH,
}: {
  scatterYScale: ReturnType<typeof scaleLinear<number>>
  scatterInnerW: number
  scatterInnerH: number
}) {
  return (
    <>
      <GridRows
        scale={scatterYScale}
        width={scatterInnerW}
        tickValues={[25, 50, 75]}
        stroke="var(--ink-faint)"
        strokeOpacity={0.15}
        strokeWidth={1}
        strokeDasharray="3,3"
      />
      {[0, 25, 50, 75, 100].map((v) => (
        <text
          key={v}
          x={-6}
          y={scatterYScale(v) + 1}
          textAnchor="end"
          dominantBaseline="middle"
          className="fill-ink-muted font-mono text-label"
        >
          {v}
        </text>
      ))}
      <line
        x1={0}
        y1={0}
        x2={0}
        y2={scatterInnerH}
        stroke="var(--ink-ghost)"
        strokeWidth={0.5}
      />
      <line
        x1={0}
        y1={scatterInnerH}
        x2={scatterInnerW}
        y2={scatterInnerH}
        stroke="var(--ink-ghost)"
        strokeWidth={0.5}
      />
    </>
  )
}

function ScatterAxes({
  scatterXScale,
  scatterInnerW,
  scatterInnerH,
  scatterCeilDensity,
}: {
  scatterXScale: ReturnType<typeof scaleLinear<number>>
  scatterYScale: ReturnType<typeof scaleLinear<number>>
  scatterInnerW: number
  scatterInnerH: number
  scatterCeilDensity: number
}) {
  return (
    <>
      {[0, Math.round(scatterCeilDensity / 2), scatterCeilDensity].map((v) => (
        <text
          key={v}
          x={scatterXScale(v)}
          y={scatterInnerH + 16}
          textAnchor="middle"
          className="fill-ink-muted font-mono text-label"
        >
          {v}
        </text>
      ))}
      <text
        x={scatterInnerW / 2}
        y={scatterInnerH + 32}
        textAnchor="middle"
        className="fill-ink-muted font-mono text-label"
      >
        gustoća (stan. / uzorak)
      </text>
      <text
        x={-28}
        y={scatterInnerH / 2}
        textAnchor="middle"
        dominantBaseline="middle"
        transform={`rotate(-90, -28, ${scatterInnerH / 2})`}
        className="fill-ink-muted font-mono text-label"
      >
        rezultat
      </text>
    </>
  )
}

function ScatterPoints({
  densityData,
  scatterXScale,
  scatterYScale,
  scatterRScale,
}: {
  densityData: Array<DensityDatum>
  scatterXScale: ReturnType<typeof scaleLinear<number>>
  scatterYScale: ReturnType<typeof scaleLinear<number>>
  scatterRScale: ReturnType<typeof scaleSqrt<number>>
}) {
  return (
    <>
      {densityData.map((d) => {
        const cx = scatterXScale(d.density)
        const cy = scatterYScale(d.score)
        const r = scatterRScale(d.population)
        const title = `${d.name}: rezultat ${d.score}, gustoća ${Math.round(d.density)}, ${d.population} stan.`
        if (d.hasTram) {
          return (
            <circle
              key={d.name}
              cx={cx}
              cy={cy}
              r={r}
              fill="var(--zg-blue)"
              fillOpacity={0.6}
              stroke="var(--navy)"
              strokeWidth={0.5}
            >
              <title>{title}</title>
            </circle>
          )
        }
        const s = r * 1.2
        return (
          <polygon
            key={d.name}
            points={`${cx},${cy - s} ${cx + s},${cy} ${cx},${cy + s} ${cx - s},${cy}`}
            fill="var(--ink-2)"
            fillOpacity={0.6}
            stroke="var(--ink-2)"
            strokeWidth={0.5}
          >
            <title>{title}</title>
          </polygon>
        )
      })}
    </>
  )
}

function ScatterLabels({
  scatter,
  scatterXScale,
  scatterYScale,
  scatterRScale,
}: {
  scatter: ScatterData
  scatterXScale: ReturnType<typeof scaleLinear<number>>
  scatterYScale: ReturnType<typeof scaleLinear<number>>
  scatterRScale: ReturnType<typeof scaleSqrt<number>>
}) {
  return (
    <>
      {scatter.scatterDonjiGrad && (
        <text
          x={
            scatterXScale(scatter.scatterDonjiGrad.density) -
            scatterRScale(scatter.scatterDonjiGrad.population) -
            3
          }
          y={scatterYScale(scatter.scatterDonjiGrad.score) + 1}
          textAnchor="end"
          dominantBaseline="middle"
          className="fill-ink font-mono text-label"
        >
          Donji grad
        </text>
      )}
      {scatter.scatterSesvete && (
        <text
          x={
            scatterXScale(scatter.scatterSesvete.density) +
            scatterRScale(scatter.scatterSesvete.population) +
            3
          }
          y={scatterYScale(scatter.scatterSesvete.score) + 1}
          textAnchor="start"
          dominantBaseline="middle"
          className="fill-ink font-mono text-label"
        >
          Sesvete
        </text>
      )}
      {scatter.scatterNovizg && (
        <text
          x={
            scatterXScale(scatter.scatterNovizg.density) +
            scatterRScale(scatter.scatterNovizg.population) +
            3
          }
          y={scatterYScale(scatter.scatterNovizg.score) + 1}
          textAnchor="start"
          dominantBaseline="middle"
          className="fill-ink font-mono text-label"
        >
          {scatter.scatterNovizg.name}
        </text>
      )}
    </>
  )
}
