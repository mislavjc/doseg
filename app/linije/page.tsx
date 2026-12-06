import { IconArrowRight } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowRight"
import { IconArrowUp } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowUp"
import type { Metadata } from "next"

import { Breadcrumb, JumpLinks } from "@/app/statistika/editorial/blocks"
import { Footer } from "@/app/statistika/editorial/footer"
import { Hero } from "@/app/statistika/editorial/hero"
import { JsonLd } from "@/app/statistika/editorial/json-ld"
import {
  Body,
  EditorialShell,
  Eyebrow,
  Hook,
  PageTitle,
  Section,
} from "@/app/statistika/editorial/primitives"
import type { LineIndexEntry } from "@/lib/generated/LineIndexEntry"
import { formatHrDate } from "@/lib/hr-date"
import { loadLineIndex } from "@/lib/line-data"

import { plural, routeName } from "./copy"
import { LineRow } from "./line-row"

export function generateMetadata(): Metadata {
  const index = loadLineIndex()
  const trams = index.lines.filter((l) => l.mode === "tram").length
  const buses = index.lines.length - trams
  return {
    title: "ZET vozni red: sve tramvajske i autobusne linije u Zagrebu | Doseg",
    description: `ZET vozni red za ${trams} ${plural(trams, "tramvajsku", "tramvajske", "tramvajskih")} i ${buses} ${plural(buses, "autobusnu", "autobusne", "autobusnih")} ${plural(buses, "liniju", "linije", "linija")}, s noćnim linijama: polasci po satu, stanice i trasa svake linije. Vozni red vrijedi od ${formatHrDate(index.generatedAt)}`,
    alternates: { canonical: "/linije" },
    openGraph: {
      type: "website",
      images: [{ url: "/og.jpg", width: 1200, height: 630 }],
    },
  }
}

function LineGroup({
  lines,
  topCount,
  moreLabel,
}: {
  lines: Array<LineIndexEntry>
  topCount: number
  moreLabel: string
}) {
  const top = lines.slice(0, topCount)
  const rest = lines.slice(topCount)
  return (
    <div className="pt-6">
      <ul>
        {top.map((l) => (
          <LineRow key={l.broj} line={l} />
        ))}
      </ul>
      {rest.length > 0 && (
        <details className="group/det">
          <summary className="cursor-pointer list-none pt-4 font-mono text-body leading-6 text-zg-blue transition-colors hover:text-navy [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1 group-open/det:hidden">
              {moreLabel}
              <IconArrowRight size={16} className="shrink-0" />
            </span>
            <span className="hidden items-center gap-1 group-open/det:inline-flex">
              manje
              <IconArrowUp size={16} className="shrink-0" />
            </span>
          </summary>
          <ul className="pt-2">
            {rest.map((l) => (
              <LineRow key={l.broj} line={l} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const HUB_JUMPS = [
  { href: "#tramvaji", label: "tramvaji" },
  { href: "#autobusi", label: "autobusi" },
  { href: "#nocne-linije", label: "noćne linije" },
]

function HubIntro() {
  return (
    <Section width="article" className="pt-10 pb-0 sm:pt-14 sm:pb-0">
      <Breadcrumb trail={[{ label: "doseg.hr" }, { label: "sve linije" }]} />
      <PageTitle className="mt-4">
        ZET vozni red: sve tramvajske i autobusne linije.
      </PageTitle>
      <Body className="mt-1 text-ink-muted">
        polasci, stanice, trasa i doseg svake linije
      </Body>
      <Body className="mt-5 max-w-[520px]">
        Svaka linija ima svoju stranicu: polasci po satu za radni dan, subotu i
        nedjelju, popis stanica s presjedanjima i doseg s karte. Tu su i noćne
        linije. Podaci dolaze iz službenog GTFS feeda i osvježavaju se
        automatski.
      </Body>
      <JumpLinks links={HUB_JUMPS} />
    </Section>
  )
}

function NightLines({ lines }: { lines: Array<LineIndexEntry> }) {
  const headway = lines[0]?.avgHeadwayMin
  return (
    <Section id="nocne-linije" width="article">
      <Eyebrow>
        noćne linije · {lines.length}{" "}
        {plural(lines.length, "linija", "linije", "linija")}
      </Eyebrow>
      <Hook className="mt-4">Grad ne spava skroz.</Hook>
      <Body className="mt-3 max-w-[520px] text-ink-muted">
        Noćni tramvaji 31 do 34 preuzimaju mrežu dok dnevne linije spavaju
        {headway !== null && headway !== undefined && headway !== 0
          ? `, s polascima otprilike svakih ${Math.round(headway)} minuta`
          : ""}
        .
      </Body>
      <div className="pt-2">
        <ul>
          {lines.map((l) => (
            <LineRow key={l.broj} line={l} />
          ))}
        </ul>
      </div>
    </Section>
  )
}

export const ensureStatic = "navigation"

export default function LinijeIndexPage() {
  // index.json is already numerically sorted by the generator.
  const index = loadLineIndex()
  const dayTrams = index.lines.filter((l) => l.mode === "tram" && !l.isNight)
  const nightLines = index.lines.filter((l) => l.isNight)
  const buses = index.lines.filter((l) => l.mode === "bus" && !l.isNight)

  // Declares /linije as the machine-readable hub for the 154 line pages, so
  // Googlebot treats them as one curated set rather than orphaned spokes.
  const lineListJsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Sve ZET linije",
    itemListElement: index.lines.map((l, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: `Linija ${l.broj}: ${routeName(l.terminals)}`,
      url: `https://doseg.hr/linije/${l.broj}`,
    })),
  }

  return (
    <EditorialShell>
      <JsonLd data={lineListJsonLd} />
      <Hero active="linije" />

      <HubIntro />

      <Section id="tramvaji" width="article" className="pb-0 sm:pb-0">
        <Eyebrow>
          tramvaji · {dayTrams.length}{" "}
          {plural(
            dayTrams.length,
            "dnevna linija",
            "dnevne linije",
            "dnevnih linija"
          )}
        </Eyebrow>
        <Hook className="mt-4">Tramvajska mreža.</Hook>
        <LineGroup
          lines={dayTrams}
          topCount={8}
          moreLabel={`svih ${dayTrams.length} tramvajskih linija`}
        />
      </Section>

      <Section id="autobusi" width="article" className="pb-0 sm:pb-0">
        <Eyebrow>
          autobusi · {buses.length}{" "}
          {plural(buses.length, "linija", "linije", "linija")}
        </Eyebrow>
        <Hook className="mt-4">Autobusna mreža.</Hook>
        <LineGroup
          lines={buses}
          topCount={8}
          moreLabel={`svih ${buses.length} autobusnih linija`}
        />
      </Section>

      <NightLines lines={nightLines} />

      <Footer updated={index.generatedAt} />
    </EditorialShell>
  )
}
