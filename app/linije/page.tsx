import type { Metadata } from "next"

import { Breadcrumb } from "@/app/statistika/editorial/blocks"
import { Footer } from "@/app/statistika/editorial/footer"
import { JsonLd } from "@/app/statistika/editorial/json-ld"
import {
  EditorialShell,
  PageTitle,
  Section,
} from "@/app/statistika/editorial/primitives"
import type { LineIndexEntry } from "@/lib/generated/LineIndexEntry"
import { formatHrDate } from "@/lib/hr-date"
import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { listedSuspensions } from "@/lib/suspensions"

import { plural, routeName, serviceStatus } from "./copy"
import type { DirectoryLine } from "./find-lines"
import { LineDirectory } from "./line-directory"
import type { DirectorySection } from "./line-directory"
import { LineNav } from "./line-hero"

export function generateMetadata(): Metadata {
  const index = loadLineIndex()
  const trams = index.lines.filter((l) => l.mode === "tram").length
  const buses = index.lines.length - trams
  return {
    title: "ZET vozni red: sve tramvajske i autobusne linije u Zagrebu | Doseg",
    description: `ZET vozni red za ${trams} ${plural(trams, "tramvajsku", "tramvajske", "tramvajskih")} i ${buses} ${plural(buses, "autobusnu", "autobusne", "autobusnih")} ${plural(buses, "liniju", "linije", "linija")}, s noćnim linijama: polasci po satu, stanice i trasa svake linije. Podaci ažurirani ${formatHrDate(index.generatedAt)}`,
    alternates: { canonical: "/linije" },
    openGraph: {
      type: "website",
      images: [{ url: "/og.jpg", width: 1200, height: 630 }],
    },
  }
}

function lineFact(line: LineIndexEntry): DirectoryLine["fact"] {
  const headway = line.isNight ? line.avgHeadwayMin : line.peakHeadwayMin
  if (headway !== null && headway > 0 && headway <= 60) {
    return { wide: "svakih", unit: `${Math.round(headway)} min` }
  }
  if (line.dailyDepartures > 0) {
    const n = line.dailyDepartures
    return {
      count: String(n),
      wide: plural(n, "polazak", "polaska", "polazaka"),
      unit: "dnevno",
    }
  }
  const data = loadLineData(line.broj)
  return data && serviceStatus(data) === "weekendOnly"
    ? { wide: "samo", unit: "vikendom" }
    : { unit: "ne vozi" }
}

function buildSection(
  id: string,
  title: string,
  lines: Array<LineIndexEntry>,
  groupKey: (line: LineIndexEntry) => string = () => id
): DirectorySection {
  const groups = Map.groupBy(lines, groupKey)
  return {
    id,
    title,
    groups: [...groups].map(([key, members]) => ({
      id: key,
      lines: members.map((l) => ({
        broj: l.broj,
        terminals: l.terminals,
        fact: lineFact(l),
        suspensions: listedSuspensions(l.broj),
      })),
    })),
  }
}

export const ensureStatic = "navigation"

export default function LinijeIndexPage() {
  // index.json is already numerically sorted by the generator.
  const index = loadLineIndex()
  const dayTrams = index.lines.filter((l) => l.mode === "tram" && !l.isNight)
  const nightLines = index.lines.filter((l) => l.isNight)
  const buses = index.lines.filter((l) => l.mode === "bus" && !l.isNight)
  const sections = [
    buildSection("tramvaji", "Tramvaji", dayTrams),
    buildSection("nocne-linije", "Noćne linije", nightLines),
    buildSection(
      "autobusi",
      "Autobusi",
      buses,
      (l) => `linije-${Math.floor(Number(l.broj) / 10)}x`
    ),
  ].filter((s) => s.groups.length > 0)

  // Declares /linije as the machine-readable hub for all line pages, so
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
      <LineNav />

      <Section width="article" className="pt-6 pb-0 sm:pt-10 sm:pb-0">
        <Breadcrumb trail={[{ label: "doseg.hr" }, { label: "sve linije" }]} />
        <PageTitle className="mt-3">
          ZET vozni red: sve tramvajske i autobusne linije.
        </PageTitle>
        <LineDirectory sections={sections} />
      </Section>

      <Footer updated={index.generatedAt} />
    </EditorialShell>
  )
}
