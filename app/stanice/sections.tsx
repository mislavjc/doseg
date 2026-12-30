import { IconArrowUpRight } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowUpRight"
import Link from "next/link"

import {
  Breadcrumb,
  FactRow,
  LineBadge,
  PillLink,
  PrevNext as KitPrevNext,
  SectionHeader,
} from "@/app/statistika/editorial/blocks"
import type { FaqItem } from "@/app/statistika/editorial/faq"
import { Body, Hook, PageTitle } from "@/app/statistika/editorial/primitives"
import { TimetableCut } from "@/components/timetable-cut"
import { fmtDist } from "@/lib/format"
import { fastDistKm } from "@/lib/geo"
import type { StopPageData } from "@/lib/generated/StopPageData"
import { kvartSlug } from "@/lib/kvart-slug"
import { missedStopOf } from "@/lib/missed-stop"
import { loadStopData, serviceWindow } from "@/lib/stop-data"
import type { SiblingStop } from "@/lib/stop-data"
import { suspensionsOf } from "@/lib/suspensions"

import {
  arenaDirections,
  directionLabel,
  directionNote,
  dosegCopy,
  introLines,
  introService,
  lineHeadway,
  lineListProse,
  lineModeNoun,
  mostFrequentLine,
  onlyChangedLine,
  serviceScope,
  subtitle,
} from "./copy"
import { lineDays } from "./line-days"
import { LineLink } from "./line-link"
import { LineToday } from "./line-today"
import { cap, numberWordF, plural } from "../linije/copy"
import { ordinaryCopy } from "../linije/ordinary-copy"

/**
 * Server sections of the /stanice/[slug] page (Paper "Stanica Reljkovićeva —
 * pSEO V1"). Mirrors the line-page editorial system; shared chrome comes from
 * the editorial kit. All copy is templated from the committed stop data, with
 * no live "next departure" — headway only.
 */

/** Class for a stop's times, intervals and reach when its only line is one ZET has
 *  suspended or shortened: see app/linije/ordinary-copy.ts. */
export function serviceCopy(data: StopPageData): string | undefined {
  const broj = onlyChangedLine(data)
  return broj ? ordinaryCopy("runs", suspensionsOf(broj)) : undefined
}

// ── Naslov (breadcrumb + title + subtitle + lede) ───────────────────────────

export function Naslov({ data }: { data: StopPageData }) {
  const directions = arenaDirections(data)
  return (
    <>
      <Breadcrumb
        trail={[
          { label: "sve stanice", href: "/stanice" },
          ...(data.kvart
            ? [
                {
                  label: data.kvart,
                  href: `/kvartovi/${kvartSlug(data.kvart)}`,
                },
              ]
            : []),
          { label: data.name.toLowerCase() },
        ]}
      />
      <PageTitle className="mt-4">
        Stanica {data.name}
        {directions && `: ${directions}`}.
      </PageTitle>
      <TimetableCut className="mt-5" />
      <Body className="mt-1 text-ink-muted">{subtitle(data)}</Body>
      <Body className="mt-5 max-w-[520px]">
        {introLines(data)}{" "}
        <span className={serviceCopy(data)}>{introService(data)}</span>
      </Body>
    </>
  )
}

// ── Činjenice ───────────────────────────────────────────────────────────────

export function Cinjenice({ data }: { data: StopPageData }) {
  const mf = mostFrequentLine(data)
  const window = serviceWindow(data)
  return (
    <div>
      <FactRow label="linije koje staju" value={String(data.lineCount)} />
      {data.kvart && (
        <FactRow
          label="kvart"
          value={data.kvart}
          href={`/kvartovi/${kvartSlug(data.kvart)}`}
        />
      )}
      <div className={serviceCopy(data)}>
        {window && (
          <FactRow
            label={`${serviceScope(data).toLowerCase()} · radni dan`}
            value={`${window.first} · ${window.last}`}
          />
        )}
        {mf && (
          <FactRow
            label="najčešća linija"
            value={`${mf.line.broj} · ${mf.headway}`}
          />
        )}
      </div>
    </div>
  )
}

// ── Linije koje ovdje staju (rows) ──────────────────────────────────────────

function LinijaRow({
  line,
  stop,
}: {
  line: StopPageData["lines"][number]
  stop: string
}) {
  const hw = lineHeadway(line)
  return (
    <li>
      <LineLink
        broj={line.broj}
        stop={stop}
        className="group flex items-center gap-3.5 border-b border-hairline py-2.5"
      >
        <LineBadge broj={line.broj} />
        <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-2">
          <span className="block font-heros text-body leading-6 wrap-anywhere text-ink transition-colors group-hover:text-zg-blue">
            smjer {line.headsign}
          </span>
          <span className="shrink-0 font-mono text-label text-ink-faint">
            {line.isNight && "noćni "}
            {lineModeNoun(line)}
            {line.isLoop && " · kružna"}
            <span className="sm:hidden"> · </span>
          </span>
          <span className="hidden h-3 min-w-3 flex-1 border-b border-dotted border-hairline-strong sm:block" />
          <span
            className={`shrink-0 font-mono text-label ${hw ? "text-ink-muted" : "text-ink-faint"}`}
          >
            <LineToday
              suspensions={suspensionsOf(line.broj)}
              stop={stop}
              line={lineDays(line.broj, stop)}
            >
              {hw ?? "bez podataka o intervalu"}
            </LineToday>
          </span>
        </span>
      </LineLink>
    </li>
  )
}

/** What to know before waiting here for a line that turns off before the stop. */
function missedNotes({ name, lat, lon, lines }: StopPageData): Array<string> {
  const notes = lines.flatMap(({ broj }) => {
    const missed = missedStopOf(broj)
    // The stop across the road has the same name.
    return missed?.stop === name &&
      fastDistKm(lat, lon, missed.lat, missed.lon) < 0.05
      ? [missed.note]
      : []
  })
  return [...new Set(notes)]
}

export function LinijeKojeStaju({ data }: { data: StopPageData }) {
  const n = data.lineCount
  const dir = directionLabel(data)
  return (
    <div>
      <SectionHeader
        eyebrow="linije koje ovdje staju"
        hook={`${cap(numberWordF(n))} ${plural(n, "linija", "linije", "linija")}${dir ? `, ${dir}.` : "."}`}
      >
        Svaka linija vodi na svoju stranicu s punim voznim redom. Brojke su
        tipičan razmak vozila radnim danom u špici.
      </SectionHeader>
      {missedNotes(data).map((note) => (
        <Body key={note} className="pb-4">
          {note}
        </Body>
      ))}
      <ul>
        {data.lines.map((line) => (
          <LinijaRow
            key={`${line.mode}-${line.broj}`}
            line={line}
            stop={data.name}
          />
        ))}
      </ul>
    </div>
  )
}

// ── Doseg odavde (15 / 30 / 45 reach bands) ─────────────────────────────────

export function DosegOdavde({ data }: { data: StopPageData }) {
  const copy = dosegCopy(data)
  if (!copy || !data.reach) {
    return null
  }
  const bands: Array<[string, number]> = [
    ["za 15 min", data.reach.stations15],
    ["za 30 min", data.reach.stations30],
    ["za 45 min", data.reach.stations45],
  ]
  return (
    <div>
      <SectionHeader eyebrow="doseg odavde" hook={copy.hook}>
        {copy.lede}
      </SectionHeader>
      <div className="flex flex-wrap gap-6 sm:gap-10">
        {bands.map(([label, count]) => (
          <div key={label} className="flex-1 border-t-2 border-zg-blue pt-3">
            <p className="font-mono text-label text-ink-faint">{label}</p>
            <Hook as="p" className="mt-1">
              {count}{" "}
              <span className="font-normal text-ink-muted">stanica</span>
            </Hook>
          </div>
        ))}
      </div>
      <Link
        href={`/karta?lat=${data.lat}&lon=${data.lon}`}
        rel="nofollow"
        className="mt-5 inline-flex items-center gap-1.5 font-mono text-body leading-6 text-zg-blue transition-colors hover:text-navy"
      >
        otvori kartu dosega odavde
        <IconArrowUpRight size={16} className="shrink-0" />
      </Link>
    </div>
  )
}

// ── Susjedne stanice ────────────────────────────────────────────────────────

export function SusjedneStanice({ data }: { data: StopPageData }) {
  if (data.neighbors.length === 0) {
    return null
  }
  return (
    <div>
      <SectionHeader eyebrow="susjedne stanice" hook="Stanice u blizini.">
        Stanice prije i poslije, na istim linijama.
      </SectionHeader>
      <div className="flex flex-wrap gap-2.5">
        {data.neighbors.map((n) =>
          n.slug ? (
            <PillLink key={n.slug} href={`/stanice/${n.slug}`}>
              {n.name}
            </PillLink>
          ) : (
            <PillLink key={n.name} muted>
              {n.name}
            </PillLink>
          )
        )}
      </div>
    </div>
  )
}

// ── Istoimene stanice (same-name disambiguation) ────────────────────────────

export function IstoimeneStanice({
  name,
  siblings,
}: {
  name: string
  siblings: Array<SiblingStop>
}) {
  if (siblings.length === 0) {
    return null
  }
  const n = siblings.length
  const count = `${numberWordF(n)} ${plural(n, "stanica", "stanice", "stanica")}`
  const verb = plural(n, "Postoji", "Postoje", "Postoji")
  return (
    <div>
      <SectionHeader
        eyebrow="istoimene stanice"
        hook={`${verb} još ${count} imena ${name}.`}
      >
        Različite lokacije s istim imenom. Provjeri kvart i udaljenost da ne
        zamijeniš stanicu.
      </SectionHeader>
      <div className="flex flex-wrap gap-2.5">
        {siblings.map((s) => (
          <PillLink key={s.slug} href={`/stanice/${s.slug}`}>
            {(name === "Arena centar"
              ? arenaDirections(loadStopData(s.slug))
              : null) ??
              s.kvart ??
              "Zagreb"}{" "}
            · {fmtDist(s.distM)}
          </PillLink>
        ))}
      </div>
    </div>
  )
}

// ── Prev / next ─────────────────────────────────────────────────────────────

export function PrevNext({ data }: { data: StopPageData }) {
  return (
    <KitPrevNext
      prev={
        data.prevSlug
          ? { href: `/stanice/${data.prevSlug}`, label: "prethodna stanica" }
          : null
      }
      next={
        data.nextSlug
          ? { href: `/stanice/${data.nextSlug}`, label: "sljedeća stanica" }
          : null
      }
    />
  )
}

// ── FAQ + JSON-LD ───────────────────────────────────────────────────────────

export function buildFaq(data: StopPageData): Array<FaqItem> {
  const items: Array<FaqItem> = []
  const n = data.lineCount

  items.push({
    q: `Koje linije staju na stanici ${data.name}?`,
    a: `${lineListProse(data)}. Ukupno ${numberWordF(n)} ${plural(n, "linija", "linije", "linija")}${directionNote(data)}.`,
  })

  const nearest = data.neighbors.slice(0, 2).map((x) => x.name)
  const locParts: Array<string> = []
  if (data.kvart) {
    locParts.push(`Stanica ${data.name} nalazi se u kvartu ${data.kvart}.`)
  }
  if (nearest.length > 0) {
    locParts.push(
      `Najbliže susjedne stanice su ${nearest.join(nearest.length > 1 ? " i " : "")}.`
    )
  }
  if (locParts.length > 0) {
    items.push({
      q: `Gdje se nalazi stanica ${data.name}?`,
      a: locParts.join(" "),
    })
  }

  const mf = mostFrequentLine(data)
  const freq = mf
    ? ` Najčešća linija (${lineModeNoun(mf.line)} ${mf.line.broj}) ${
        mf.inPeak ? "u špici " : ""
      }vozi ${mf.headway}.`
    : ""
  const window = serviceWindow(data)
  if (window) {
    items.push({
      q: `Kada radnim danom voze linije sa stanice ${data.name}?`,
      a: `${serviceScope(data)}: prvi polazak je u ${window.first}, a zadnji u ${window.last}.${freq}`,
      className: serviceCopy(data),
    })
  }

  return items
}

/**
 * Geo schema for the stop. `BusStop` only when the stop is bus-only — a tram or
 * mixed stop would be mislabelled, so those emit the generic `Place`.
 */
export function stopJsonLd(data: StopPageData) {
  return {
    "@context": "https://schema.org",
    "@type": data.mode === "bus" ? "BusStop" : "Place",
    name: `Stanica ${data.name}`,
    geo: {
      "@type": "GeoCoordinates",
      latitude: data.lat,
      longitude: data.lon,
    },
    ...(data.kvart && {
      address: {
        "@type": "PostalAddress",
        addressLocality: "Zagreb",
        addressRegion: data.kvart,
      },
    }),
    url: `https://doseg.hr/stanice/${data.slug}`,
  }
}
