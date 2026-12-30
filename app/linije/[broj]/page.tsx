import type { Metadata } from "next"
import { notFound } from "next/navigation"

import {
  Provenijencija,
  SectionHeader,
} from "@/app/statistika/editorial/blocks"
import { CestaPitanja, faqJsonLd } from "@/app/statistika/editorial/faq"
import type { FaqItem } from "@/app/statistika/editorial/faq"
import { Footer } from "@/app/statistika/editorial/footer"
import {
  JsonLd,
  breadcrumbJsonLd,
  lineStopsJsonLd,
} from "@/app/statistika/editorial/json-ld"
import { EditorialShell, Section } from "@/app/statistika/editorial/primitives"
import { RememberPage } from "@/components/remember-page"
import type { LinePageData } from "@/lib/generated/LinePageData"
import type { LinePagesIndex } from "@/lib/generated/LinePagesIndex"
import { loadHeroMeta, loadLineData, loadLineIndex } from "@/lib/line-data"
import { missedStopOf } from "@/lib/missed-stop"
import { AfterFirstPaint } from "@/components/after-first-paint"
import { TimetableCut } from "@/components/timetable-cut"
import { pseoMetadata } from "@/lib/pseo-metadata"
import { kvartoviOnRoute, resolveStopSlugs } from "@/lib/stop-data"
import { suspensionsOf } from "@/lib/suspensions"
import { cn } from "@/lib/utils"

import {
  departureTerminals,
  depotNote,
  everRuns,
  lineMetaDescription,
  lineTitle,
  plural,
  stopCounts,
  terminalChips,
  vozniRedNote,
  routeName,
} from "../copy"
import { LineChangeMap, LineChanges, LineNotice } from "../line-changes"
import { lineChangesOf } from "../line-changes-data"
import { LineHero, LineNav } from "../line-hero"
import { LineService } from "../line-service"
import { MyStopProvider } from "../my-stop"
import { ordinaryCopy } from "../ordinary-copy"
import {
  Cinjenice,
  DosegLinije,
  Frekvencija,
  KvartoviNaTrasi,
  Naslov,
  Polasci,
  PovezaneLinije,
  PrevNext,
  Uvod,
  buildFaq,
  frekvencijaCopy,
} from "../sections"
import type { LineSchedule } from "../service-day"
import { Stanice } from "../stanice"
import { terminalSchedule } from "../stop-times"
import type { LineCalls } from "../stop-times"
import { VozniRed } from "../vozni-red"

export function generateStaticParams() {
  return loadLineIndex().lines.map((l) => ({ broj: l.broj }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ broj: string }>
}): Promise<Metadata> {
  const { broj } = await params
  const data = loadLineData(broj)
  if (!data) {
    return {}
  }
  const index = loadLineIndex()
  const title = lineTitle(data)
  const description = lineMetaDescription(data, index.generatedAt)
  // The v param busts X/Telegram per-URL caches when the feed rolls.
  const ogVersion = index.serviceDates.radniDan
  return pseoMetadata({
    title,
    description,
    path: `/linije/${data.broj}`,
    ogType: "article",
    ogImage: `/api/og?linija=${data.broj}&v=${ogVersion}`,
  })
}

export const ensureStatic = "navigation"

function StopsSection({
  data,
  stopSlugs,
}: {
  data: LinePageData
  stopSlugs: Record<string, string>
}) {
  const stops = data.directions[0].stops.length
  const counts = stopCounts(data)
  return (
    <>
      <Section id="stanice" width="article" className="pb-0 sm:pb-0">
        <SectionHeader
          eyebrow="stanice"
          hook={
            counts === String(stops)
              ? `${stops} ${plural(stops, "stanica", "stanice", "stanica")} ${data.oneWay ? "na trasi" : "u svakom smjeru"}.`
              : `Broj stanica po smjeru: ${counts}.`
          }
        >
          <span className={ordinaryCopy("route", suspensionsOf(data.broj))}>
            Vremena su tipična radnim danom, mjerena od polazne stanice.{" "}
          </span>
          Veze na tramvaj označene su uz stanicu.
        </SectionHeader>
      </Section>
      <Section width="full" className="py-0" innerClassName="max-w-[1240px]">
        <Stanice
          directions={data.directions.map(({ headsign, stops: list }) => ({
            headsign,
            stops: list.map(({ name, offsetMin, tramInterchange }) => ({
              name,
              offsetMin,
              tramInterchange,
            })),
          }))}
          terminalChips={terminalChips(data)}
          stopSlugs={stopSlugs}
        />
      </Section>
    </>
  )
}

function VozniRedSection({
  data,
  schedule,
}: {
  data: LinePageData
  schedule: LineSchedule
}) {
  const { suspensions } = schedule
  return (
    <Section id="vozni-red" width="article" className="pb-0 sm:pb-0">
      <SectionHeader
        eyebrow="vozni red"
        hook={data.oneWay ? "Svi polasci." : "Svi polasci, oba smjera."}
      >
        Plavi čip je sljedeći polazak.
        <span className={ordinaryCopy("days", suspensions)}>
          {vozniRedNote(data)}
        </span>
        {depotNote(data)}
      </SectionHeader>
      <VozniRed schedule={schedule} terminals={departureTerminals(data)} />
    </Section>
  )
}

/** What the line runs, and from its terminals, as its timetable shows it. */
function runs(data: LinePageData, index: LinePagesIndex) {
  const suspensions = suspensionsOf(data.broj)
  const missed = missedStopOf(data.broj, data)
  const line: LineCalls = {
    stopTimes: data.stopTimes,
    directions: data.directions.map(({ headsign, stops }) => ({
      headsign,
      end: stops[stops.length - 1].name,
    })),
    feedDates: index.feedDates,
    serviceDates: index.serviceDates,
    published: index.generatedAt.slice(0, 10),
    ...(suspensions.length > 0 && { suspensions }),
    ...(missed && {
      missed: { stop: missed.stop, toward: missed.toward, note: missed.note },
    }),
  }
  const schedule = terminalSchedule(
    line,
    data.directions.map(({ stops }) => stops[0].name),
    {
      timetable: data.timetable,
      specialDays: data.specialDays,
      feedDates: index.feedDates,
    }
  )
  return { line, schedule }
}

/** Title, next departures, stops and timetable: the part that follows the
 *  stop the rider picks. */
function Departures({
  data,
  index,
  stopSlugs,
}: {
  data: LinePageData
  index: LinePagesIndex
  stopSlugs: Record<string, string>
}) {
  const { line, schedule } = runs(data, index)
  const changes = lineChangesOf(data.broj)
  return (
    <MyStopProvider broj={data.broj} line={line}>
      <Section width="article" className="pt-10 pb-0 sm:pt-14 sm:pb-0">
        <Naslov data={data} />
        <TimetableCut className="mt-7" />
        <div className="mt-7">
          <LineNotice {...changes} />
          <Polasci data={data} schedule={schedule} />
          <LineChangeMap {...changes} />
          <LineChanges {...changes} />
        </div>
      </Section>
      <AfterFirstPaint>
        <StopsSection data={data} stopSlugs={stopSlugs} />
        {everRuns(data) && <VozniRedSection data={data} schedule={schedule} />}
      </AfterFirstPaint>
    </MyStopProvider>
  )
}

function Ucestalost({ data }: { data: LinePageData }) {
  const copy = frekvencijaCopy(data)
  return (
    copy && (
      <Section
        id="frekvencija"
        width="article"
        className={cn(
          "pb-0 sm:pb-0",
          ordinaryCopy("runs", suspensionsOf(data.broj))
        )}
      >
        <SectionHeader eyebrow="koliko često vozi" hook={copy.hook}>
          {copy.body}
        </SectionHeader>
        <Frekvencija data={data} />
      </Section>
    )
  )
}

function Pitanja({
  data,
  items,
}: {
  data: LinePageData
  items: Array<FaqItem>
}) {
  return (
    <Section
      width="article"
      className={cn(
        "pb-0 sm:pb-0",
        items.every((item) => item.className) &&
          ordinaryCopy("runs", suspensionsOf(data.broj))
      )}
    >
      <CestaPitanja items={items} />
    </Section>
  )
}

export default async function LinijaPage({
  params,
}: {
  params: Promise<{ broj: string }>
}) {
  const { broj } = await params
  const data = loadLineData(broj)
  if (!data) {
    notFound()
  }
  const index = loadLineIndex()
  const { timetable } = runs(data, index).schedule
  const faq = buildFaq(data, timetable)
  const suspensions = suspensionsOf(data.broj)
  const route = ordinaryCopy("route", suspensions)
  // Link each stop to its own page; duplicate names resolve by nearest coords.
  const stopSlugs = resolveStopSlugs([
    ...data.stopTimes.extraStops,
    ...data.directions.flatMap((d) => d.stops),
  ])
  const kvartovi = kvartoviOnRoute(data.directions[0].stops, stopSlugs)
  const jumps = [
    frekvencijaCopy(data) && {
      href: "#frekvencija",
      label: "koliko često vozi",
      className: ordinaryCopy("runs", suspensions),
    },
    kvartovi.length > 0 && { href: "#kvartovi", label: "kvartovi" },
  ].filter((j) => j !== false && j !== null)

  return (
    <EditorialShell>
      <LineService suspensions={suspensions}>
        <JsonLd data={faqJsonLd(faq)} />
        <JsonLd
          data={breadcrumbJsonLd([
            { name: "Linije", path: "/linije" },
            { name: `Linija ${data.broj}`, path: `/linije/${data.broj}` },
          ])}
        />
        <JsonLd
          data={lineStopsJsonLd(data.broj, data.directions[0].stops, stopSlugs)}
        />

        <RememberPage
          href={`/linije/${broj}`}
          label={routeName(data.terminals)}
          broj={broj}
        />

        <LineNav />

        <Departures data={data} index={index} stopSlugs={stopSlugs} />

        <AfterFirstPaint>
          <Section width="article" className="pb-0 sm:pb-0">
            <Uvod data={data} jumps={jumps} />
          </Section>

          <div className="pt-14 sm:pt-20">
            <LineHero data={data} meta={loadHeroMeta(broj)} />
          </div>

          <Section width="article" className={cn("pb-0 sm:pb-0", route)}>
            <Cinjenice data={data} />
          </Section>

          {kvartovi.length > 0 && (
            <Section id="kvartovi" width="article" className="pb-0 sm:pb-0">
              <KvartoviNaTrasi kvartovi={kvartovi} />
            </Section>
          )}

          <Section width="article" className={cn("pb-0 sm:pb-0", route)}>
            <DosegLinije data={data} />
          </Section>

          <Ucestalost data={{ ...data, timetable }} />

          <Pitanja data={data} items={faq} />

          <Section width="article" className="pb-0 sm:pb-0">
            <PovezaneLinije data={data} />
          </Section>

          <Section width="article" className="pb-6 sm:pb-8">
            <PrevNext data={data} />
            <div className="pt-12">
              <Provenijencija date={index.generatedAt} />
            </div>
          </Section>

          <Footer updated={index.generatedAt} />
        </AfterFirstPaint>
      </LineService>
    </EditorialShell>
  )
}
