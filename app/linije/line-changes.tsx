"use client"

import type { ReactNode } from "react"
import Link from "next/link"

import { ChangeMap } from "@/app/promjene/change-map"
import {
  LABEL_LINK,
  MapLegend,
  SectionLine,
  Sentence,
  SourceLink,
  StartDay,
  Track,
  Until,
} from "@/app/promjene/change-parts"
import type { ChangeMapData } from "@/app/promjene/lib"
import { dayFor, dayNumber, isMajor } from "@/lib/changes"
import type { Change, LineView, Moment } from "@/lib/changes"
import { cn } from "@/lib/utils"

import { useMoment } from "./use-moment"

export interface LineChangesData {
  broj: string
  views: Array<LineView>
  map?: ChangeMapData
  /** The day the HTML was made for. */
  served: Moment
}

/**
 * Line pages are built once and days pass, so the HTML holds every view with
 * its days, and this shows the ones for today before the first paint. What
 * React does after hydration, in `Dated`, gives the same.
 */
const TODAY = `(s=>{const p=s.parentElement,z=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zagreb",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}),[y,m,a,h]=z.format(new Date).match(/\\d+/g),d=[y,m,a].join("-"),n=Date.parse(d)/864e5;let any=false;p.style.setProperty("--today",n);for(const e of p.querySelectorAll("[data-from]")){const t="night"in e.dataset&&+h<5?new Date((n-1)*864e5).toISOString().slice(0,10):d;e.hidden=t<e.dataset.from||t>e.dataset.until;any||=!e.hidden}p.hidden=!any})(document.currentScript)`

const isOn = ({ from, until, change }: LineView, now: Moment) => {
  const day = dayFor(change, now)
  return from <= day && day <= until
}

function Dated({
  views,
  served,
  className,
  before,
  after,
  children,
}: {
  views: Array<LineView>
  served: Moment
  className?: string
  before?: ReactNode
  after?: ReactNode
  children: (view: LineView) => ReactNode
}) {
  const now = useMoment(served)
  if (views.length === 0) {
    return null
  }
  return (
    <section
      className={cn("group/changes", className)}
      hidden={!views.some((view) => isOn(view, now))}
      style={{ ["--today" as string]: dayNumber(now.date) }}
      suppressHydrationWarning
    >
      {before}
      {views.map((view) => (
        <div
          key={view.key}
          data-from={view.from}
          data-until={view.until}
          data-night={view.change.night ? "" : undefined}
          data-now={view.date === undefined ? "" : undefined}
          hidden={!isOn(view, now)}
          suppressHydrationWarning
        >
          {children(view)}
        </div>
      ))}
      {after}
      <script
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: typeof window === "undefined" ? TODAY : "",
        }}
      />
    </section>
  )
}

const sentence = (words: string) =>
  /[.!?]$/u.test(words) ? words : `${words.replace(/[:,]$/u, "")}.`

/** Whether it is said above the departures: see isMajor. */
const above = ({ change, date }: LineView) =>
  date === undefined && isMajor(change.lines[0])

function Notice({ broj, change }: { broj: string; change: Change }) {
  const { title, text } = change.one ?? change
  const [{ note = change.note ?? text, partial }] = change.lines
  const sheets = new Map(partial?.timetables.map((t) => [t.url, t.broj]))
  return (
    <div className="pb-10">
      <SectionLine title={`izmjena na liniji ${broj}`}>
        <Until change={change} length="long" />
      </SectionLine>
      <p className="pt-4 font-heros text-head font-bold text-ink">
        {sentence(title)}
      </p>
      {note !== undefined && (
        <p className="pt-1 font-heros text-body text-ink-2">{note}</p>
      )}
      <p className="flex flex-wrap gap-x-5 gap-y-1 pt-3">
        {[...sheets].map(([url, number], i) => (
          <a key={url} href={url} className={LABEL_LINK}>
            {i === 0 && "ZET-ov vozni red "}
            {number}
          </a>
        ))}
        <SourceLink
          url={change.source}
          prefix="izvor: "
          className={LABEL_LINK}
        />
        <Link href="/promjene" className={LABEL_LINK}>
          sve izmjene u prometu
        </Link>
      </p>
    </div>
  )
}

/** Above the departures: that the line does not run, runs otherwise, or skips
 *  stops today. */
export function LineNotice({ broj, views, served }: LineChangesData) {
  return (
    <Dated views={views.filter((view) => above(view))} served={served}>
      {({ change }) => <Notice broj={broj} change={change} />}
    </Dated>
  )
}

function Lesser({ change }: { change: Change }) {
  const { title, text } = change.one ?? change
  const [{ note }] = change.lines
  return (
    <div className="pt-4">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="font-mono text-label text-ink-faint">
          {change.kind ?? "izmjena"}
        </span>
        <Until change={change} />
      </div>
      <div className="pt-2 pb-3.5">
        {note === undefined ? (
          <Sentence title={title} text={change.note ?? text} />
        ) : (
          <Sentence title={sentence(title)} text={note} />
        )}
        <SourceLink
          url={change.source}
          prefix="izvor: "
          className={cn("inline-block pt-1.5", LABEL_LINK)}
        />
      </div>
      <Track change={change} />
    </div>
  )
}

/** Below the departures: what else changes on the line, and what will. */
export function LineChanges({ broj, views, served }: LineChangesData) {
  return (
    <Dated
      views={views
        .filter((view) => !above(view))
        .toSorted((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))}
      served={served}
      className="pt-10"
      before={
        <SectionLine title={`izmjene na liniji ${broj}`}>
          <span className="hidden font-mono text-label text-ink-faint group-has-[[data-now]:not([hidden])]/changes:inline">
            traje do
          </span>
        </SectionLine>
      }
      after={
        <Link
          href="/promjene"
          className={cn("inline-flex h-11 items-center", LABEL_LINK)}
        >
          sve izmjene u prometu
        </Link>
      }
    >
      {({ change, date }) =>
        date === undefined ? (
          <Lesser change={change} />
        ) : (
          <div className="flex border-b border-hairline py-3.5">
            <StartDay change={change} date={date} />
            <p className="min-w-0 flex-1 font-heros text-body text-ink-2">
              {sentence((change.one ?? change.full ?? change).title)}
            </p>
          </div>
        )
      }
    </Dated>
  )
}

/** The route that runs meanwhile, while it does. */
export function LineChangeMap({ broj, views, map, served }: LineChangesData) {
  return (
    map && (
      <Dated
        views={views.filter((view) => above(view))}
        served={served}
        className="pt-10"
        before={<SectionLine title={`linija ${broj} dok traje izmjena`} />}
      >
        {({ change }) => (
          <div className="pt-4">
            <ChangeMap
              map={map}
              label={`Karta: ${change.full?.title ?? change.title}`}
            />
            <MapLegend map={map} temporary />
          </div>
        )}
      </Dated>
    )
  )
}
