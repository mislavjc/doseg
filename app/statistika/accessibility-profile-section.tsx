import { join } from "node:path"
import { getDataDir } from "@/lib/data-dir"
import { readJsonCached } from "@/lib/page-data"
import { fmtHR } from "@/lib/format"
import { StatEyebrow, StatModuleLead, StatModuleTitle } from "./stat-typography"
import { ProfileChart } from "./accessibility-profile-chart"
import type { ChartLine, HourDatum } from "./accessibility-profile-chart"
import type {
  AccessibilityProfileOutput,
  DistrictHourlyProfile,
} from "@/lib/generated"

const TOP_COLORS = ["var(--navy)", "var(--zg-blue)", "var(--blue-pale)"]
const BOTTOM_COLORS = ["var(--ink)", "var(--ink-muted)", "var(--ink-ghost)"]

interface ProfileInsights {
  sorted: Array<DistrictHourlyProfile>
  top3: Array<DistrictHourlyProfile>
  bottom3: Array<DistrictHourlyProfile>
  cityAvgByHour: Array<number>
  cityPeakHour: number
  cityPeakCells: number
  cityTroughHour: number
  cityTroughCells: number
  cityDropPct: number
  biggestDrop: DistrictHourlyProfile
  smallestDrop: DistrictHourlyProfile
  hours: Array<number>
}

function computeInsights(data: AccessibilityProfileOutput): ProfileInsights {
  const districts = data.districts
  const hours = districts[0]?.hours ?? []

  const sorted = districts.toSorted((a, b) => b.peakCells - a.peakCells)
  const top3 = sorted.slice(0, 3)
  const bottom3 = sorted.slice(-3).toReversed()

  const cityAvgByHour = hours.map((_, hi) => {
    const sum = districts.reduce((s, d) => s + d.reachableCells[hi], 0)
    return sum / districts.length
  })

  let cityPeakIdx = 0
  let cityTroughIdx = 0
  for (let i = 0; i < cityAvgByHour.length; i++) {
    if (cityAvgByHour[i] > cityAvgByHour[cityPeakIdx]) {
      cityPeakIdx = i
    }
    if (cityAvgByHour[i] < cityAvgByHour[cityTroughIdx]) {
      cityTroughIdx = i
    }
  }
  const cityPeakCells = cityAvgByHour[cityPeakIdx]
  const cityTroughCells = cityAvgByHour[cityTroughIdx]
  const cityDropPct =
    cityPeakCells > 0
      ? Math.round(((cityPeakCells - cityTroughCells) / cityPeakCells) * 1000) /
        10
      : 0

  const dropSorted = districts.toSorted(
    (a, b) => b.serviceDropPct - a.serviceDropPct
  )

  return {
    sorted,
    top3,
    bottom3,
    cityAvgByHour,
    cityPeakHour: hours[cityPeakIdx],
    cityPeakCells,
    cityTroughHour: hours[cityTroughIdx],
    cityTroughCells,
    cityDropPct,
    biggestDrop: dropSorted[0],
    smallestDrop: dropSorted[dropSorted.length - 1],
    hours,
  }
}

function buildChartLines(insights: ProfileInsights): Array<ChartLine> {
  const makeLine = (cells: Array<number>): Array<HourDatum> =>
    insights.hours.map((h, i) => ({ hour: h, cells: cells[i] }))

  const lines: Array<ChartLine> = []
  for (const [idx, d] of insights.bottom3.entries()) {
    lines.push({
      id: d.name,
      data: makeLine(d.reachableCells),
      color: BOTTOM_COLORS[idx],
      width: 1.5,
      dash: "4 2",
    })
  }
  for (const [idx, d] of insights.top3.entries()) {
    lines.push({
      id: d.name,
      data: makeLine(d.reachableCells),
      color: TOP_COLORS[idx],
      width: 2.5,
    })
  }
  lines.push({
    id: "Prosjek grada",
    data: makeLine(insights.cityAvgByHour),
    color: "var(--ink-muted)",
    width: 2,
    dash: "6 3",
  })
  return lines
}

// ---------------------------------------------------------------------------

export default function AccessibilityProfileSection() {
  const data = readJsonCached<AccessibilityProfileOutput>(
    join(getDataDir(), "accessibility-profile.json")
  )
  if (!data || data.districts.length === 0) {
    return null
  }

  const insights = computeInsights(data)

  return (
    <section
      id="24h-profil"
      className="mt-16 flex flex-col border-t border-hairline-strong py-16 sm:py-24"
    >
      <ProfileHeader />
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_320px]">
        <ProfileChartCard insights={insights} />
        <ProfileInterpretation insights={insights} />
      </div>
      <ProfileTable data={data} insights={insights} />
    </section>
  )
}

function ProfileHeader() {
  return (
    <div className="mb-12 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <StatModuleTitle>24-satni profil dostupnosti</StatModuleTitle>
        <StatModuleLead>
          Kada se tvoj kvart &ldquo;budi&rdquo;, a kada &ldquo;zaspi&rdquo;?
          Svaki sat od 5 do 23h mjeri koliko je grada dostupno autobusom i
          tramvajem u 30 minuta. Mjeri se subotom, iz najbolje povezane točke
          kvarta, pa brojke nisu usporedive s rezultatom, koji je prosjek kvarta
          radnim danom.
        </StatModuleLead>
      </div>
    </div>
  )
}

function ProfileChartCard({ insights }: { insights: ProfileInsights }) {
  return (
    <div className="flex flex-col">
      <StatEyebrow className="mb-6">Dostupnost kroz dan</StatEyebrow>
      <p className="mb-8 text-body text-ink-2">
        Broj dosežnih ćelija po satu za odabrane kvartove i prosjek svih
        kvartova.
      </p>
      <ProfileChart
        lines={buildChartLines(insights)}
        hours={insights.hours}
        peak={{ hour: insights.cityPeakHour, cells: insights.cityPeakCells }}
        trough={{
          hour: insights.cityTroughHour,
          cells: insights.cityTroughCells,
        }}
      />
      <ProfileLegend insights={insights} />
    </div>
  )
}

function ProfileLegend({ insights }: { insights: ProfileInsights }) {
  const items = [
    ...insights.top3.map((d, idx) => ({
      name: d.name,
      color: TOP_COLORS[idx],
      dash: false,
    })),
    ...insights.bottom3.map((d, idx) => ({
      name: d.name,
      color: BOTTOM_COLORS[idx],
      dash: true,
    })),
    { name: "Prosjek najboljih točaka", color: "var(--ink-muted)", dash: true },
  ]

  return (
    <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1">
      {items.map((item) => {
        const swatchStyle: React.CSSProperties = {
          backgroundColor: item.color,
        }
        if (item.dash) {
          swatchStyle.backgroundImage = `repeating-linear-gradient(90deg, ${item.color} 0 4px, transparent 4px 6px)`
          swatchStyle.backgroundColor = "transparent"
        }
        return (
          <div key={item.name} className="flex items-center gap-1.5">
            <span className="inline-block h-[2px] w-4" style={swatchStyle} />
            <span className="font-mono text-label text-ink-muted">
              {item.name}
            </span>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Interpretation panel
// ---------------------------------------------------------------------------

function ProfileInterpretation({ insights }: { insights: ProfileInsights }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="mt-4 flex flex-col border-l-2 border-zg-blue py-2 pl-6">
        <h3 className="mb-2 font-mono text-label font-bold text-zg-blue">
          Kada grad diše?
        </h3>
        <InterpretationStats insights={insights} />
        <InterpretationText insights={insights} />
      </div>
    </div>
  )
}

function InterpretationStats({ insights }: { insights: ProfileInsights }) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-4">
      <div>
        <div className="font-sans text-head font-bold text-zg-blue tabular-nums">
          {insights.cityPeakHour}:00
        </div>
        <div className="mt-2 text-body text-ink-2">
          vršni sat
          <br />({Math.round(insights.cityPeakCells)} ćelija prosjek)
        </div>
      </div>
      <div>
        <div className="font-sans text-head font-bold text-ink tabular-nums">
          {insights.cityTroughHour}:00
        </div>
        <div className="mt-2 text-body text-ink-2">
          najslabiji sat
          <br />
          (-{fmtHR(insights.cityDropPct, 1)}% pad)
        </div>
      </div>
    </div>
  )
}

function InterpretationText({ insights }: { insights: ProfileInsights }) {
  return (
    <div className="space-y-4 text-body text-ink-2">
      <p>
        Vršna dostupnost je u{" "}
        <span className="font-medium text-ink">{insights.cityPeakHour}:00</span>{" "}
        sa prosječno{" "}
        <span className="font-medium text-ink">
          {Math.round(insights.cityPeakCells)}
        </span>{" "}
        dosežnih ćelija. Najslabiji sat je{" "}
        <span className="font-medium text-ink">
          {insights.cityTroughHour}:00
        </span>{" "}
        s padom od{" "}
        <span className="font-medium text-ink">
          {fmtHR(insights.cityDropPct, 1)}%
        </span>
        .
      </p>
      <p>
        Najveći pad tijekom dana ima{" "}
        <span className="font-medium text-ink">
          {insights.biggestDrop.name}
        </span>{" "}
        (-{fmtHR(insights.biggestDrop.serviceDropPct, 1)}%), dok{" "}
        <span className="font-medium text-ink">
          {insights.smallestDrop.name}
        </span>{" "}
        ({fmtHR(insights.smallestDrop.serviceDropPct, 1)}%) ima najstabilniju
        uslugu kroz dan.
      </p>
      <p>
        Rubni kvartovi s rijetkim autobusima pokazuju oštre padove u kasnim
        satima, dok centar s gustom tramvajskom mrežom zadržava relativno
        stabilnu razinu dostupnosti.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

function ProfileTable({
  data,
  insights,
}: {
  data: AccessibilityProfileOutput
  insights: ProfileInsights
}) {
  const sorted = data.districts.toSorted(
    (a, b) => b.serviceDropPct - a.serviceDropPct
  )

  return (
    <div className="mt-12 flex flex-col">
      <ProfileTableHeader cityDropPct={insights.cityDropPct} />
      <DesktopTable sorted={sorted} />
      <MobileCards sorted={sorted} />
    </div>
  )
}

function ProfileTableHeader({ cityDropPct }: { cityDropPct: number }) {
  return (
    <div className="mb-6 flex flex-col gap-2 border-l-2 border-hairline-strong pl-4">
      <div className="flex items-baseline justify-between">
        <h3 className="font-mono text-label font-bold text-ink-muted">
          Dnevna stabilnost po kvartovima
        </h3>
        <span className="font-sans text-body text-ink-muted">
          prosječni pad -{fmtHR(cityDropPct, 1)}%
        </span>
      </div>
      <p className="text-body text-ink-2">
        Poredano po padu usluge - kvartovi s najvećim raskorakom između
        najboljeg i najgoreg sata.
      </p>
    </div>
  )
}

function DesktopTable({ sorted }: { sorted: Array<DistrictHourlyProfile> }) {
  return (
    <div className="hidden overflow-x-auto sm:block">
      <table className="w-full text-body">
        <thead>
          <tr className="border-b-2 border-hairline-strong text-left font-mono text-label font-bold text-ink-muted">
            <th className="w-8 pr-4 pb-3">#</th>
            <th className="pr-4 pb-3">Kvart</th>
            <th className="pr-4 pb-3 text-right">Vrh</th>
            <th className="pr-4 pb-3 text-right">Dno</th>
            <th className="pr-4 pb-3 text-right">Pad</th>
            <th className="pb-3 text-right">Mini-profil</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((d, i) => (
            <ProfileTableRow key={d.key} d={d} rank={i + 1} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MobileCards({ sorted }: { sorted: Array<DistrictHourlyProfile> }) {
  return (
    <div className="flex flex-col gap-4 sm:hidden">
      {sorted.map((d, i) => (
        <ProfileMobileCard key={d.key} d={d} rank={i + 1} />
      ))}
    </div>
  )
}

function dropColorClass(pct: number): string {
  if (pct >= 50) {
    return "text-ink"
  }
  if (pct >= 30) {
    return "text-ink-muted"
  }
  return "text-zg-blue"
}

function ProfileTableRow({
  d,
  rank,
}: {
  d: DistrictHourlyProfile
  rank: number
}) {
  return (
    <tr className="border-b border-hairline last:border-0">
      <td className="py-3 pr-4 font-mono text-label text-ink-faint">
        {rank.toString().padStart(2, "0")}
      </td>
      <td className="py-3 pr-4 font-medium text-ink">{d.name}</td>
      <td className="py-3 pr-4 text-right text-ink-2 tabular-nums">
        {d.peakHour}:00{" "}
        <span className="ml-1 text-body text-ink-faint">
          ({Math.round(d.peakCells)})
        </span>
      </td>
      <td className="py-3 pr-4 text-right text-ink-2 tabular-nums">
        {d.troughHour}:00{" "}
        <span className="ml-1 text-body text-ink-faint">
          ({Math.round(d.troughCells)})
        </span>
      </td>
      <td className="py-3 pr-4 text-right font-medium tabular-nums">
        <span className={dropColorClass(d.serviceDropPct)}>
          -{fmtHR(d.serviceDropPct, 1)}%
        </span>
      </td>
      <td className="py-3 text-right">
        <Sparkline cells={d.reachableCells} />
      </td>
    </tr>
  )
}

function Sparkline({ cells }: { cells: Array<number> }) {
  const sparkW = 80
  const sparkH = 20
  const maxC = Math.max(...cells, 1)
  const minC = Math.min(...cells)
  const range = maxC - minC || 1
  const denom = Math.max(cells.length - 1, 1)
  return (
    <svg width={sparkW} height={sparkH} className="ml-auto" aria-hidden="true">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-ink-faint"
        points={cells
          .map(
            (c, i) =>
              `${(i / denom) * sparkW},${sparkH - ((c - minC) / range) * (sparkH - 2) - 1}`
          )
          .join(" ")}
      />
    </svg>
  )
}

function ProfileMobileCard({
  d,
  rank,
}: {
  d: DistrictHourlyProfile
  rank: number
}) {
  return (
    <div className="flex flex-col border-b border-hairline pb-4 last:border-0">
      <div className="mb-1 flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-label font-bold text-ink-faint">
            {rank.toString().padStart(2, "0")}
          </span>
          <span className="font-medium text-ink">{d.name}</span>
        </div>
        <span
          className={`font-medium tabular-nums ${dropColorClass(d.serviceDropPct)}`}
        >
          -{fmtHR(d.serviceDropPct, 1)}%
        </span>
      </div>
      <div className="ml-5 text-body text-ink-muted">
        Vrh {d.peakHour}:00 ({Math.round(d.peakCells)} ćelija) · Dno{" "}
        {d.troughHour}:00 ({Math.round(d.troughCells)} ćelija)
      </div>
    </div>
  )
}
