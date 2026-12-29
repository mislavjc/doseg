import { IconArrowUpRight } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowUpRight"
import Link from "next/link"

import {
  Breadcrumb,
  FactRow,
  JumpLinks,
  PillLink,
  PrevNext as KitPrevNext,
  SectionHeader,
} from "@/app/statistika/editorial/blocks"
import type { FaqItem } from "@/app/statistika/editorial/faq"
import {
  Body,
  Eyebrow,
  MonoLabel,
  PageTitle,
} from "@/app/statistika/editorial/primitives"
import type { LinePageData } from "@/lib/generated/LinePageData"
import { kvartSlug } from "@/lib/kvart-slug"
import { suspensionsOf } from "@/lib/suspensions"
import { cn } from "@/lib/utils"

import {
  MODE_ADJ,
  MODE_NOUN,
  cap,
  departureTerminals,
  depotNote,
  downstreamTerminal,
  everRuns,
  firstAndLast,
  introText,
  nightAnswer,
  numberWord,
  peakRange,
  unevenPeak,
  unevenPeakText,
  busierDirection,
  plural,
  routeHeading,
  serviceHistogram,
  serviceStatus,
  stopCounts,
  weekendKind,
} from "./copy"
import { ordinaryCopy } from "./ordinary-copy"
import type { LineSchedule } from "./service-day"
import { SljedeciPolasci } from "./sljedeci-polasci"

/**
 * Server sections of the /linije/[broj] page (Paper "Linija 109 — pSEO V1").
 * All copy is templated from line data — terminal names stay nominative.
 * Shared chrome (SectionHeader, FactRow, Breadcrumb, chips, JsonLd) comes from
 * the editorial kit; only line-specific copy + layout lives here.
 */

// ── Naslov (breadcrumb + title) ──────────────────────────────────────

export function Naslov({ data }: { data: LinePageData }) {
  const modeAdj = MODE_ADJ[data.mode]
  return (
    <>
      <Breadcrumb
        trail={[
          { label: "sve linije", href: "/linije" },
          { label: modeAdj },
          { label: `linija ${data.broj} · vozni red` },
        ]}
      />
      <PageTitle className="mt-4">
        Linija {data.broj}: {routeHeading(data)}.
      </PageTitle>
      <Body className="mt-1 text-ink-muted">
        {data.isNight && "noćni "}
        {MODE_NOUN[data.mode]}
        {data.via.length > 0 && ` preko ${data.via.join(" i ")}`}
        {data.oneWay && " · kružna linija"}
      </Body>
    </>
  )
}

/** Lede and links to what follows it, below the timetable. */
export function Uvod({
  data,
  jumps,
}: {
  data: LinePageData
  jumps: Array<{ href: string; label: string; className?: string }>
}) {
  return (
    <>
      <Body
        className={cn(
          "max-w-[520px]",
          ordinaryCopy("runs", suspensionsOf(data.broj))
        )}
      >
        {introText(data)}
        {data.terminals.includes("Hrelić") &&
          data.directions[1]?.stops[0].name === "Kamenarka" &&
          " Na terminalu Hrelić tramvaj polazi sa stanice Kamenarka."}
        {depotNote(data)}
      </Body>
      {jumps.length > 0 && <JumpLinks links={jumps} />}
    </>
  )
}

// ── Sljedeći polasci ────────────────────────────────────────────────────────

export function Polasci({
  data,
  schedule,
}: {
  data: LinePageData
  schedule: LineSchedule
}) {
  if (!everRuns(data)) {
    return (
      <div>
        <h2 className="border-b border-ink pb-2.5 font-mono text-label text-zg-blue">
          sljedeći polasci
        </h2>
        <Body className="mt-3 text-ink-muted">
          Linija trenutno ne prometuje, pa u voznom redu nema polazaka.
        </Body>
      </div>
    )
  }
  return (
    <SljedeciPolasci
      broj={data.broj}
      schedule={schedule}
      terminals={departureTerminals(data)}
      places={[
        ...data.directions.flatMap(({ stops }) =>
          stops.map(({ name, lat, lon }) => ({ name, lat, lon }))
        ),
        ...data.stopTimes.extraStops.map((s) => ({ ...s, extra: true })),
      ]}
    />
  )
}

// ── Kvartovi na trasi ───────────────────────────────────────────────────────

export function KvartoviNaTrasi({ kvartovi }: { kvartovi: Array<string> }) {
  const n = kvartovi.length
  return (
    <>
      <SectionHeader
        eyebrow="kvartovi na trasi"
        hook={`Trasa prolazi kroz ${n} ${plural(n, "kvart", "kvarta", "kvartova")}.`}
      >
        Stranica kvarta pokazuje koliko se daleko iz njega stiže javnim
        prijevozom i koje ga linije povezuju.
      </SectionHeader>
      <div className="flex flex-wrap gap-2">
        {kvartovi.map((k) => (
          <PillLink key={k} href={`/kvartovi/${kvartSlug(k)}`}>
            {k}
          </PillLink>
        ))}
      </div>
    </>
  )
}

// ── Činjenice ───────────────────────────────────────────────────────────────

function FactGroup({ label }: { label: string }) {
  return <p className="pb-2 font-mono text-label text-zg-blue">{label}</p>
}

export function Cinjenice({ data }: { data: LinePageData }) {
  const range = peakRange(data)
  const peaks =
    unevenPeak(data)?.map(({ headsign, range: minutes }) => ({
      label: `razmak u špici · smjer ${headsign}`,
      range: minutes,
    })) ?? (range ? [{ label: "razmak u špici", range }] : [])
  const status = serviceStatus(data)
  const km = data.stats.distanceKm.toLocaleString("hr-HR", {
    maximumFractionDigits: 1,
  })
  return (
    <div>
      <div
        className={cn("pb-6", ordinaryCopy("runs", suspensionsOf(data.broj)))}
      >
        <FactGroup label="usluga" />
        {status === "weekday" ? (
          <>
            {peaks.map(({ label, range: [lo, hi] }) => (
              <FactRow
                key={label}
                label={label}
                value={lo === hi ? `${lo} min` : `${lo}-${hi} min`}
              />
            ))}
            <FactRow
              label="polazaka radnim danom"
              value={String(data.stats.dailyDepartures)}
            />
            <FactRow
              label="prvi i zadnji polazak"
              value={firstAndLast(data).join(" · ")}
            />
          </>
        ) : (
          <FactRow
            label="status"
            value={
              status === "weekendOnly"
                ? "vozi samo vikendom"
                : "trenutno ne vozi"
            }
          />
        )}
      </div>
      <FactGroup label="trasa" />
      <FactRow label="broj stanica" value={stopCounts(data)} />
      <FactRow label="duljina trase" value={`${km} km`} />
      <FactRow
        label="vožnja od kraja do kraja"
        value={`${Math.round(data.stats.travelTimeMin)} min`}
      />
    </div>
  )
}

// ── Koliko često vozi (histogram) ───────────────────────────────────────────

export function Frekvencija({ data }: { data: LinePageData }) {
  const hist = serviceHistogram(data)
  const hasNight = hist.slice(0, 4).some((c) => c > 0)
  const hours = hasNight
    ? Array.from({ length: 24 }, (_, h) => h)
    : Array.from({ length: 20 }, (_, i) => i + 4)
  const max = Math.max(...hist, 1)
  return (
    <div className="-mx-4 flex items-end justify-between gap-px overflow-x-auto px-4">
      {hours.map((h) => {
        const count = hist[h]
        const height = count > 0 ? Math.max((count / max) * 84, 6) : 2
        return (
          <div
            key={h}
            className="flex w-full max-w-5 flex-col items-center gap-1"
          >
            <div
              className={cn(
                "w-full",
                count === max ? "bg-zg-blue" : "bg-blue-pale"
              )}
              style={{ height }}
            />
            <MonoLabel>{h}</MonoLabel>
          </div>
        )
      })}
    </div>
  )
}

export function frekvencijaCopy(data: LinePageData): {
  hook: string
  body: string
} | null {
  const status = serviceStatus(data)
  if (status === "none") {
    return null
  }
  const hist = serviceHistogram(data)
  const peak = Math.max(...hist, 0)
  const hook = `${cap(numberWord(peak))} ${plural(peak, "polazak", "polaska", "polazaka")} na sat u špici.`
  // Most lines keep one rhythm for hours, and then no hour is the busiest.
  const busiest = hist.flatMap((count, hour) => (count === peak ? [hour] : []))
  const dayLabel = status === "weekendOnly" ? "vikendom" : "radnim danom"
  // Single busier direction (the number a rider experiences), not both summed —
  // so no "oba smjera" claim here.
  const uneven = status === "weekday" ? unevenPeakText(data) : null
  const smjer = uneven
    ? `u smjeru ${data.directions[busierDirection(data)].headsign}`
    : "u jednom smjeru"
  const body = `Polasci ${dayLabel} po satu, ${smjer}.${busiest.length <= 2 ? ` Najgušće vozi oko ${busiest.join(" i ")} h.` : ""}${uneven ? ` U špici vozi ${uneven}.` : ""}`
  return { hook, body }
}

// ── Doseg linije ────────────────────────────────────────────────────────────

export function DosegLinije({ data }: { data: LinePageData }) {
  const reach = data.reach
  const stops = data.directions[0].stops.length
  const mapHref = reach ? `/karta?lat=${reach.lat}&lon=${reach.lon}` : "/karta"
  return (
    <div>
      <SectionHeader
        eyebrow="doseg linije"
        hook={
          reach
            ? `${Math.round(reach.areaKm2)} km² grada u pola sata.`
            : "Dokle stigneš u pola sata?"
        }
      >
        {reach
          ? `Sa stanice ${reach.stopName}, na sredini trase, 30 minuta javnim prijevozom pokriva ${Math.round(reach.areaKm2)} km² grada. Provjeri dokle stigneš sa svake od ${stops} ${plural(stops, "stanice", "stanice", "stanica")} linije ${data.broj}.`
          : `Provjeri dokle stigneš za 30 minuta javnim prijevozom sa svake od ${stops} ${plural(stops, "stanice", "stanice", "stanica")} linije ${data.broj}.`}
      </SectionHeader>
      <Link
        href={mapHref}
        className="inline-flex items-center gap-1.5 font-mono text-body leading-6 text-zg-blue transition-colors hover:text-navy"
      >
        otvori liniju {data.broj} na karti
        <IconArrowUpRight size={16} className="shrink-0" />
      </Link>
    </div>
  )
}

// ── Česta pitanja: FAQ copy builder (rendering = shared CestaPitanja) ────────

// Suspended / weekend-only lines: answer honestly instead of "0 polazaka radnim
// danom" + a "00:00" night claim.
function suspendedFaq(
  data: LinePageData,
  status: ReturnType<typeof serviceStatus>
): Array<FaqItem> {
  const weekendSentence = {
    both: "Vozi subotom i nedjeljom.",
    saturday: "Vozi samo subotom.",
    sunday: "Vozi samo nedjeljom.",
    none: "",
  }[weekendKind(data)]
  const items: Array<FaqItem> = [
    {
      q: `Koliko često vozi linija ${data.broj}?`,
      a:
        status === "weekendOnly"
          ? `Linija ${data.broj} radnim danom ne vozi. ${weekendSentence}`
          : `Linija ${data.broj} trenutno ne prometuje. U aktualnom voznom redu nema polazaka.`,
      className: ordinaryCopy("runs", suspensionsOf(data.broj)),
    },
  ]
  if (data.oneWay) {
    items.push({
      q: `Zašto linija ${data.broj} ima samo jedan smjer?`,
      a: `Linija ${data.broj} vozi kružno: ${MODE_NOUN[data.mode]} kreće s terminala ${data.terminals[0]} i istom se trasom vraća bez zasebnog povratnog smjera.`,
    })
  }
  return items
}

function frequencyAnswer(data: LinePageData): string {
  const range = peakRange(data)
  const uneven = unevenPeakText(data)

  const freqParts: Array<string> = []
  if (uneven) {
    freqParts.push(`Radnim danom u špici vozi ${uneven}`)
  } else if (range) {
    freqParts.push(
      range[0] === range[1]
        ? `Radnim danom svakih ${range[0]} minuta u špici`
        : `Radnim danom svakih ${range[0]} do ${range[1]} minuta u špici`
    )
    if (data.stats.avgHeadwayMin !== null && data.stats.avgHeadwayMin !== 0) {
      freqParts.push(
        `a u prosjeku svakih ${Math.round(data.stats.avgHeadwayMin)} minuta tijekom dana`
      )
    }
  } else {
    freqParts.push(
      `${data.stats.dailyDepartures} ${plural(data.stats.dailyDepartures, "polazak", "polaska", "polazaka")} radnim danom`
    )
  }
  const weekend = {
    both: "Vozi i subotom i nedjeljom.",
    saturday: "Subotom vozi, nedjeljom ne.",
    sunday: "Nedjeljom vozi, subotom ne.",
    none: "Vikendom ne vozi.",
  }[weekendKind(data)]
  return `${freqParts.join(", ")}. ${weekend}`
}

/** `timetable` is the one the page shows, with trips that pass through a
 *  terminal; the line data alone has only those that start there. */
export function buildFaq(
  data: LinePageData,
  timetable: Pick<LineSchedule["timetable"], "radniDan"> = data.timetable
): Array<FaqItem> {
  const status = serviceStatus(data)
  if (status !== "weekday") {
    return suspendedFaq(data, status)
  }

  const items: Array<FaqItem> = []
  const className = ordinaryCopy("runs", suspensionsOf(data.broj))
  for (const [i, direction] of data.directions.entries()) {
    const stop = downstreamTerminal(data, i)
    if (stop) {
      items.push({
        q: `Odakle kreće linija ${data.broj} u smjeru ${direction.headsign}?`,
        a: `Polasci u voznom redu su s terminala ${direction.stops[0].name}. Do stanice ${stop.name} vožnja traje oko ${stop.offsetMin} ${plural(stop.offsetMin, "minutu", "minute", "minuta")}.`,
        className,
      })
    }
  }
  const noun = MODE_NOUN[data.mode]
  items.push(
    {
      q: `Koliko često vozi linija ${data.broj}?`,
      a: frequencyAnswer({
        ...data,
        timetable: { ...data.timetable, radniDan: timetable.radniDan },
      }),
      className,
    },
    {
      q: `Vozi li ${data.broj} noću?`,
      a: nightAnswer(data, timetable.radniDan),
      className,
    }
  )

  // Tram transfer — only when the line actually meets daytime trams (the
  // generator already excludes night trams from interchange data).
  const terminalTrams = data.directions[0].stops[0].tramInterchange
  const crossings = data.related.tramCrossings
  if (
    data.mode === "bus" &&
    (crossings.length > 0 || terminalTrams.length > 0)
  ) {
    const parts: Array<string> = []
    if (crossings.length > 0) {
      // Stop with the most tram lines wins.
      const byStop = new Map<string, Array<string>>()
      for (const c of crossings) {
        byStop.set(c.stopName, [...(byStop.get(c.stopName) ?? []), c.broj])
      }
      const [stopName, trams] = [...byStop.entries()].toSorted(
        (a, b) => b[1].length - a[1].length
      )[0]
      parts.push(
        `Na stanici ${stopName} na ${plural(trams.length, "tramvaj", "tramvaje", "tramvaje")} ${trams.join(" i ")}`
      )
    }
    if (terminalTrams.length > 0) {
      parts.push(
        `na polazištu ${data.terminals[0]} na ${plural(terminalTrams.length, "tramvaj", "tramvaje", "tramvaje")} ${terminalTrams.join(", ")}`
      )
    }
    items.push({
      q: "Gdje presjedam na tramvaj?",
      a: `${parts.join(", ili ")}.`,
    })
  }

  // One-way loops get an explainer instead.
  if (data.oneWay) {
    items.push({
      q: `Zašto linija ${data.broj} ima samo jedan smjer?`,
      a: `Linija ${data.broj} vozi kružno: ${noun} kreće s terminala ${data.terminals[0]} i istom se trasom vraća bez zasebnog povratnog smjera.`,
    })
  }

  return items
}

// ── Povezane linije ─────────────────────────────────────────────────────────

export function PovezaneLinije({ data }: { data: LinePageData }) {
  // Night lines connect with each other; day lines list day connections.
  const related = data.related.sharedTerminal.filter(
    (r) => r.isNight === data.isNight
  )
  const describe = (t: string) => {
    const lines = related.filter((r) => r.terminal === t)
    if (lines.length === 0) {
      return null
    }
    const trams = lines.filter((l) => l.mode === "tram").map((l) => l.broj)
    const buses = lines.filter((l) => l.mode === "bus").map((l) => l.broj)
    const parts: Array<string> = []
    if (trams.length > 0) {
      parts.push(
        `${plural(trams.length, "tramvaj", "tramvaji", "tramvaji")} ${trams.join(", ")}`
      )
    }
    if (buses.length > 0) {
      parts.push(
        `${plural(buses.length, "autobus", "autobusi", "autobusi")} ${buses.slice(0, 6).join(", ")}`
      )
    }
    return parts.join(" i ")
  }

  const fromA = describe(data.terminals[0])
  const fromB = describe(data.terminals[1])
  const sentence = [
    fromA && `S terminala ${data.terminals[0]} kreću i ${fromA}`,
    fromB && `s terminala ${data.terminals[1]} ${fromB}`,
  ]
    .filter(Boolean)
    .join(", a ")

  const chips = [
    ...related.filter((r) => r.mode === "tram").slice(0, 3),
    ...related.filter((r) => r.mode === "bus").slice(0, 3),
  ]

  return (
    <div>
      <Eyebrow>povezane linije</Eyebrow>
      {sentence && (
        <Body className="mt-4 max-w-[520px] text-ink-muted">{sentence}.</Body>
      )}
      <div className="mt-5 flex flex-wrap gap-2.5">
        {chips.map((r) => (
          <PillLink key={r.broj} href={`/linije/${r.broj}`}>
            {r.mode === "tram" ? "tram" : "bus"} {r.broj}
          </PillLink>
        ))}
        <PillLink href="/linije">sve linije</PillLink>
      </div>
    </div>
  )
}

// ── Prev / next ─────────────────────────────────────────────────────────────

export function PrevNext({ data }: { data: LinePageData }) {
  return (
    <KitPrevNext
      prev={
        data.prevBroj
          ? {
              href: `/linije/${data.prevBroj}`,
              label: "prethodna linija",
              value: data.prevBroj,
            }
          : null
      }
      next={
        data.nextBroj
          ? {
              href: `/linije/${data.nextBroj}`,
              label: "sljedeća linija",
              value: data.nextBroj,
            }
          : null
      }
    />
  )
}
