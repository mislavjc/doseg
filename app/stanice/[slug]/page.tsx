import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { Provenijencija } from "@/app/statistika/editorial/blocks"
import { CestaPitanja, faqJsonLd } from "@/app/statistika/editorial/faq"
import { Footer } from "@/app/statistika/editorial/footer"
import { JsonLd, breadcrumbJsonLd } from "@/app/statistika/editorial/json-ld"
import { EditorialShell, Section } from "@/app/statistika/editorial/primitives"
import { AfterFirstPaint } from "@/components/after-first-paint"
import { RememberPage } from "@/components/remember-page"
import { pseoMetadata } from "@/lib/pseo-metadata"
import {
  loadStopData,
  loadStopHeroMeta,
  loadStopIndex,
  platformDirections,
  siblingStops,
} from "@/lib/stop-data"
import { suspensionsOf } from "@/lib/suspensions"
import { cn } from "@/lib/utils"

import { LineService } from "../../linije/line-service"
import { onlyChangedLine, stopDescription, stopTitle } from "../copy"
import {
  Cinjenice,
  DosegOdavde,
  IstoimeneStanice,
  LinijeKojeStaju,
  Naslov,
  PrevNext,
  SusjedneStanice,
  buildFaq,
  serviceCopy,
  stopJsonLd,
} from "../sections"
import { StopHero } from "../stop-hero"

export function generateStaticParams() {
  return loadStopIndex().stops.map((s) => ({ slug: s.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const data = loadStopData(slug)
  if (!data) {
    return {}
  }
  const title = stopTitle(data)
  const description = stopDescription(data)
  // The v param busts X/Telegram per-URL caches when the feed rolls.
  const ogVersion = loadStopIndex().serviceDates.radniDan
  return pseoMetadata({
    title,
    description,
    path: `/stanice/${data.slug}`,
    ogType: "article",
    ogImage: `/api/og?stanica=${data.slug}&v=${ogVersion}`,
  })
}

export const ensureStatic = "navigation"

export default async function StanicaPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const data = loadStopData(slug)
  if (!data) {
    notFound()
  }
  const index = loadStopIndex()
  const faq = buildFaq(data)
  const siblings = siblingStops(data)

  return (
    <EditorialShell>
      <LineService suspensions={suspensionsOf(onlyChangedLine(data) ?? "")}>
        <JsonLd data={faqJsonLd(faq)} />
        <JsonLd
          data={breadcrumbJsonLd([
            { name: "Stanice", path: "/stanice" },
            { name: `Stanica ${data.name}`, path: `/stanice/${data.slug}` },
          ])}
        />
        <JsonLd data={stopJsonLd(data)} />

        <RememberPage
          href={`/stanice/${data.slug}`}
          label={data.name}
          direction={platformDirections(
            index.stops.filter((s) => s.name === data.name)
          ).get(data.slug)}
        />

        <StopHero data={data} meta={loadStopHeroMeta(slug)} />

        <Section width="article" className="pt-10 pb-0 sm:pt-14 sm:pb-0">
          <Naslov data={data} />
        </Section>

        <AfterFirstPaint>
          <Section width="article" className="pb-0 sm:pb-0">
            <Cinjenice data={data} />
          </Section>

          <Section id="linije" width="article" className="pb-0 sm:pb-0">
            <LinijeKojeStaju data={data} />
          </Section>

          <Section
            id="doseg"
            width="article"
            className={cn("pb-0 sm:pb-0", serviceCopy(data))}
          >
            <DosegOdavde data={data} />
          </Section>

          <Section width="article" className="pb-0 sm:pb-0">
            <SusjedneStanice data={data} />
          </Section>

          {siblings.length > 0 && (
            <Section width="article" className="pb-0 sm:pb-0">
              <IstoimeneStanice name={data.name} siblings={siblings} />
            </Section>
          )}

          <Section width="article" className="pb-0 sm:pb-0">
            <CestaPitanja items={faq} />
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
