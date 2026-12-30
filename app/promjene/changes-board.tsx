"use client"

import { useEffect, useRef, useState } from "react"
import type { CSSProperties, ReactNode } from "react"
import Link from "next/link"
import { IconQuickSearch } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconQuickSearch"

import { useMoment } from "@/app/linije/use-moment"
import { Breadcrumb } from "@/app/statistika/editorial/blocks"
import { Body, PageTitle } from "@/app/statistika/editorial/primitives"
import {
  agenda,
  dayFor,
  freshUntil,
  numbersOf,
  partOf,
  plusDays,
  WINDOW,
} from "@/lib/changes"
import type { Agenda, Change, Moment, Upcoming } from "@/lib/changes"
import { TimetableCut } from "@/components/timetable-cut"
import { cn } from "@/lib/utils"

import { ChangeItem, COLUMNS } from "./change-item"
import {
  Chips,
  LABEL_LINK,
  onTrack,
  SectionLine,
  StartDay,
  trackToday,
} from "./change-parts"
import {
  checkedLabel,
  dayNumeric,
  forLine,
  heading,
  lead,
  shortDay,
  startName,
} from "./changes-copy"
import type { ChangeMapData } from "./map-types"

const NOTICES = "https://www.zet.hr/aktualnosti/izmjene-u-prometu/31"

interface Mark {
  date: string
  /** Its name on a wide screen; `end` is the one phones show too. */
  name: string
  end: boolean
}

/** Days worth naming on the track, clear of its two ends and of each other. */
function marksOf(next: Array<Upcoming>, today: string): Array<Mark> {
  const marks: Array<Mark> = []
  for (const { date, change, returns } of next) {
    const name = returns === undefined ? change.mark : change.returns?.mark
    const place = onTrack(date, today)
    const before = marks.at(-1)
    if (
      name !== undefined &&
      place >= 0.14 &&
      place <= 0.88 &&
      (!before || place - onTrack(before.date, today) >= 0.17)
    ) {
      marks.push({ date, name, end: returns !== undefined })
    }
  }
  return marks
}

const at = (date: string, today: string): CSSProperties => ({
  left: `${onTrack(date, today) * 100}%`,
})

/** The two weeks above the tracks. */
function Axis({ marks, today }: { marks: Array<Mark>; today: string }) {
  const end = marks.find((mark) => {
    const place = onTrack(mark.date, today)
    return mark.end && place > 0.3 && place < 0.72
  })
  return (
    <div className="@container pt-3 font-mono text-label text-ink-faint lg:hidden">
      <div className="relative flex justify-between">
        <span>danas</span>
        {end && (
          <span
            className="absolute -translate-x-1/2 @max-[20em]:hidden"
            style={at(end.date, today)}
          >
            {shortDay(end.date)}
          </span>
        )}
        <span>{dayNumeric(plusDays(today, WINDOW))}</span>
      </div>
    </div>
  )
}

function WideAxis({
  title,
  marks,
  today,
}: {
  title: string
  marks: Array<Mark>
  today: string
}) {
  return (
    <div
      className={cn(
        "hidden border-b border-ink pb-2 font-mono text-label",
        COLUMNS
      )}
    >
      <h2 className="text-zg-blue">{title}</h2>
      <div className="relative col-start-3 h-8">
        {[{ date: today, name: "danas" }, ...marks].map(({ date, name }) => (
          <span
            key={date}
            className="absolute flex flex-col whitespace-nowrap text-ink"
            style={at(date, today)}
          >
            {name}
            <span className="text-ink-faint">{dayNumeric(date)}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function Now({
  now: { current, earlier, next },
  today,
  fresh,
  children,
}: {
  now: Agenda
  today: string
  fresh: boolean
  children: (change: Change, guides: ReactNode) => ReactNode
}) {
  if (current.length + earlier.length === 0) {
    return null
  }
  const title = fresh
    ? current.length === 0
      ? "traje od ranije"
      : "vrijedi danas"
    : "na popisu"
  const marks = marksOf(next, today)
  const guides = marks.map(({ date }) => (
    <div
      key={date}
      className="absolute inset-y-0 hidden border-l border-hairline lg:block"
      style={at(date, today)}
    />
  ))
  return (
    <section aria-label={title} className="pt-10 lg:pt-12">
      <div className="lg:hidden">
        <SectionLine title={title}>
          <span className="font-mono text-label text-ink-faint">traje do</span>
        </SectionLine>
        <Axis marks={marks} today={today} />
      </div>
      <WideAxis title={title} marks={marks} today={today} />
      {current.map((change) => children(change, guides))}
      {current.length > 0 && earlier.length > 0 && (
        <h3 className="pt-7 font-mono text-label text-ink-faint lg:pt-6">
          od ranije
        </h3>
      )}
      {earlier.map((change) => children(change, guides))}
    </section>
  )
}

function NextItem({
  item: { change, date, returns },
  broj,
}: {
  item: Upcoming
  broj?: string
}) {
  const { title, text } = (broj === undefined ? null : change.one) ?? change
  const numbers = broj === undefined && !change.all ? numbersOf(change) : []
  return (
    <li className="flex border-b border-hairline py-3.5 last:border-b-0 lg:flex-col lg:gap-2 lg:border-b-0 lg:pt-3.5 lg:pb-8">
      <div className="lg:hidden">
        <StartDay change={change} date={date} />
      </div>
      <p className="hidden font-mono text-label text-ink lg:block">
        {startName(change, date)} {dayNumeric(date)}
      </p>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {numbers.length > 0 && <Chips numbers={numbers} max={7} />}
        <p className="font-heros text-body text-ink-2">
          {returns ?? [title, text].filter(Boolean).join(" ")}
        </p>
      </div>
    </li>
  )
}

function Next({
  next,
  today,
  fresh,
  broj,
}: {
  next: Array<Upcoming>
  today: string
  fresh: boolean
  broj?: string
}) {
  const horizon = plusDays(today, WINDOW)
  const within = next.every(({ date }) => date <= horizon)
  if (next.length === 0 && broj !== undefined) {
    return null
  }
  return (
    <section aria-label="slijedi" className="pt-14">
      <SectionLine title="slijedi">
        {next.length > 0 && within && (
          <span className="font-mono text-label text-ink-faint lg:hidden">
            do {dayNumeric(horizon)}
          </span>
        )}
      </SectionLine>
      {next.length > 0 ? (
        <ul className="lg:grid lg:grid-cols-3 lg:gap-x-12">
          {next.map((item) => (
            <NextItem key={item.key} item={item} broj={broj} />
          ))}
        </ul>
      ) : (
        <Body className="pt-3.5 text-ink-muted">
          {fresh
            ? "ZET zasad nije najavio novih izmjena."
            : "Na popisu nema najavljenih izmjena."}
        </Body>
      )}
    </section>
  )
}

function LineField({ q, setQ }: { q: string; setQ: (value: string) => void }) {
  return (
    <div className="flex h-12 items-center gap-2.5 border border-hairline px-3.5 focus-within:border-zg-blue focus-within:inset-ring focus-within:inset-ring-zg-blue has-[input:not(:placeholder-shown)]:border-zg-blue has-[input:not(:placeholder-shown)]:inset-ring has-[input:not(:placeholder-shown)]:inset-ring-zg-blue">
      <IconQuickSearch
        size={16}
        className={cn("shrink-0", q ? "text-zg-blue" : "text-ink-faint")}
      />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label="Broj linije"
        placeholder="moja linija, npr. 236"
        value={q}
        onChange={(event) => setQ(event.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent font-heros text-body text-ink outline-none placeholder:text-ink-muted"
      />
      {q !== "" && (
        <button
          type="button"
          onClick={() => setQ("")}
          className="h-full shrink-0 cursor-pointer font-mono text-label text-ink-muted transition-colors hover:text-ink"
        >
          poništi
        </button>
      )}
    </div>
  )
}

/** What the rider typed, as a line number: "tramvaj 6" is 6, "128a" is 128A. */
const asked = (q: string) => /\d+a?/iu.exec(q)?.[0].toUpperCase()

function unknown(q: string) {
  const number = asked(q)
  return q.trim() === ""
    ? null
    : number === undefined
      ? "Upiši broj linije."
      : `Na popisu ZET-ovih linija nema linije ${number}.`
}

function Answer({
  q,
  broj,
  parts: [before, count, after],
}: {
  q: string
  broj?: string
  parts: [string, string, string]
}) {
  return (
    <p
      role="status"
      className={cn("font-heros text-body text-ink-2", q.trim() && "pt-4")}
    >
      {broj === undefined ? (
        unknown(q)
      ) : (
        <>
          {before}
          <span className="font-bold text-ink">{count}</span>
          {after}
        </>
      )}
    </p>
  )
}

function Source({ checked, now }: { checked: string; now: Moment }) {
  return (
    <div className="flex flex-col gap-1 pt-12 lg:flex-row lg:justify-between lg:gap-6">
      <p className="font-mono text-label text-ink-faint">
        {checkedLabel(checked, now)}
      </p>
      <a href={NOTICES} className={LABEL_LINK}>
        izvor: zet.hr, izmjene u prometu
      </a>
    </div>
  )
}

export interface BoardData {
  changes: Array<Change>
  checked: string
  maps: Record<string, ChangeMapData>
  /** Lines that have a page. */
  pages: Array<string>
  /** The moment the HTML was made for. */
  served: Moment
}

/** Marks HTML made for another part of the day (data-part) before the first
 *  paint. What it says of today stays invisible until React has the clock. */
const HIDE_OLD = `(p=>{const [d,h]=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zagreb",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).format(new Date).split(" ");p.toggleAttribute("data-old",p.dataset.part!==d+(+h<5?" night":" day"))})(document.currentScript.parentElement)`

const OF_TODAY = "group-data-old/board:invisible"

function Dated({
  now,
  served,
  children,
}: {
  now: Moment
  served: Moment
  children: ReactNode
}) {
  const board = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (now !== served) {
      delete board.current?.dataset.old
    }
  }, [now, served])
  return (
    <div
      ref={board}
      data-part={partOf(served)}
      className="group/board mx-auto w-full max-w-[1112px] px-4"
      style={trackToday(now.date)}
    >
      <script
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: typeof window === "undefined" ? HIDE_OLD : "",
        }}
      />
      {children}
    </div>
  )
}

/** Top of /promjene: what applies today and what comes next, for all lines or
 *  the one the rider types. `children` are the permanent changes. */
export function ChangesBoard({
  data: { changes, checked, maps, pages, served },
  children,
}: {
  data: BoardData
  children: ReactNode
}) {
  const [q, setQ] = useState("")
  const now = useMoment(served)
  const today = now.date
  const fresh = freshUntil(checked) >= today
  const number = asked(q)
  const known = new Set([...pages, ...changes.flatMap((c) => numbersOf(c))])
  const broj = number !== undefined && known.has(number) ? number : undefined
  const all = agenda(changes, now)
  const shown = broj === undefined ? all : agenda(changes, now, broj)
  const page = broj !== undefined && pages.includes(broj) ? broj : undefined
  return (
    <Dated now={now} served={served}>
      <header className="pt-10 lg:flex lg:items-end lg:justify-between lg:gap-8 lg:pt-14">
        <div className="lg:max-w-[620px]">
          <Breadcrumb
            trail={[
              { label: "doseg", href: "/" },
              { label: "izmjene u prometu" },
            ]}
          />
          <TimetableCut className="mt-4" isList />
          <PageTitle className={cn("mt-4", OF_TODAY)}>
            {heading(checked, today)}
          </PageTitle>
          <Body className={cn("mt-1 text-ink-muted", OF_TODAY)}>
            {lead(all, checked, today)}
          </Body>
          {!fresh && (
            <a href={NOTICES} className={cn("inline-block pt-3", LABEL_LINK)}>
              provjeri na zet.hr
            </a>
          )}
        </div>
        <div className="pt-6 lg:w-[330px] lg:shrink-0 lg:pt-0">
          <LineField q={q} setQ={setQ} />
        </div>
      </header>
      <Answer
        q={q}
        broj={broj}
        parts={forLine(broj ?? "", shown, checked, today)}
      />
      <div className={OF_TODAY}>
        <Now now={shown} today={today} fresh={fresh}>
          {(change, guides) => (
            <ChangeItem
              key={change.id}
              change={change}
              broj={broj}
              map={maps[change.id]}
              today={dayFor(change, now)}
              pages={pages}
              guides={guides}
            />
          )}
        </Now>
        <Next next={shown.next} today={today} fresh={fresh} broj={broj} />
      </div>
      {page !== undefined && (
        <Link
          href={`/linije/${page}`}
          className={cn("inline-flex h-12 items-center", LABEL_LINK)}
        >
          vozni red linije {page}
        </Link>
      )}
      <div hidden={broj !== undefined}>{children}</div>
      <div className={OF_TODAY}>
        <Source checked={checked} now={now} />
      </div>
    </Dated>
  )
}
