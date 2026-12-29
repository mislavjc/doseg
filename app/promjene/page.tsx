import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Metadata } from "next"
import { cacheLife } from "next/cache"
import { Footer } from "@/app/statistika/editorial/footer"
import { Body, EditorialShell } from "@/app/statistika/editorial/primitives"
import { cap } from "@/app/linije/copy"
import { currentNow } from "@/app/linije/departures"
import { LineNav } from "@/app/linije/line-hero"
import { minutesLeft } from "@/lib/changes"
import type { Change, ChangeList, Moment } from "@/lib/changes"
import { getDataDir } from "@/lib/data-dir"
import { formatHrDate } from "@/lib/hr-date"
import { parseJson } from "@/lib/json"
import { loadLineIndex } from "@/lib/line-data"
import { readJsonCached } from "@/lib/page-data"
import { CHANGES, CHECKED } from "@/lib/suspensions"
import { cn } from "@/lib/utils"
import { ChangeMap } from "./change-map"
import { loadChangeMap } from "./change-maps"
import { Chips, LABEL_LINK, SectionLine } from "./change-parts"
import { ChangesBoard } from "./changes-board"
import type { BoardData } from "./changes-board"
import { dayNumeric } from "./changes-copy"
import { Timeline } from "./timeline"
import {
  INK,
  FAINT,
  HAIR,
  num,
  hrWord,
  entryId,
  isTram,
  autoHeadline,
  normCategory,
} from "./lib"
import type {
  Stat,
  Geom,
  Data,
  Candidates,
  Cand,
  MapEntryData,
  FeaturedItem,
  LineRowItem,
  StopRowItem,
  LineItem,
  YearGroup,
  TimelineModel,
} from "./lib"

/**
 * /promjene: what ZET changes today and next (lib/suspensions.json, drawn by
 * changes-board.tsx), then the permanent changes since 2017.
 *
 * Those are an announcement-driven changelog of ZET network changes. ZET's
 * official notice is the source of truth (title, summary, source link, effective
 * date); GTFS only draws the before/after map. Entries are curated/verified in
 * data/promjene/entries.json; geometry comes from data/promjene/geom/. The page
 * is one reverse-chronological register: line changes (with a map when GTFS
 * supports one) read in full, stop relocations fold into a per-year ledger, and
 * a client Timeline adds search + line/stop filtering.
 */

const readData = (p: string) =>
  readFileSync(join(process.cwd(), "data", "promjene", p), "utf8")
// ~ marker: the date is an approximate Wayback timestamp, not a body-read effective date.
type DatedCand = Cand & { date: string }
const approx = (c: Cand) => !c.datePrecise && c.source === "wayback"

export const metadata: Metadata = {
  title: "ZET izmjene u prometu danas: linije i datumi | Doseg",
  description:
    "Koje ZET linije danas voze drukčije, do kada traje svaka izmjena i što slijedi u iduća dva tjedna. Uz sve trajne promjene linija od 2017., s kartama i ZET-ovim obavijestima.",
  alternates: { canonical: "/promjene" },
}

type GeomIndex = Record<string, Record<string, Stat>>
type MapsFor = (id: string) => Array<MapEntryData>

function loadMapsFor() {
  // id → { line: stat }
  const index = parseJson<GeomIndex>(readData("geom/index.json"))
  const mapsFor: MapsFor = (id) =>
    Object.entries(index[id] ?? {}).flatMap(([line, stat]) => {
      const map = loadChangeMap(`${id}-${line}`)
      const { stopConnected = false } = parseJson<Geom>(
        readData(`geom/${id}-${line}.json`)
      )
      return map ? [{ line, map, stat, approximate: stopConnected }] : []
    })
  return { index, mapsFor }
}

function curatedItems(data: Data, mapsFor: MapsFor): Array<FeaturedItem> {
  return data.entries.map((e) => {
    // geom is keyed by the ZET notice id; take it explicitly when given (some
    // source URLs point at an archived listing that doesn't carry the id).
    const id = entryId(e)
    const category = normCategory(e.kind)
    return {
      kind: "featured",
      id,
      date: e.date,
      approxDate: false,
      category,
      mode: e.mode,
      lines: e.lines,
      title: e.title,
      summary: e.summary,
      source: e.source,
      removed: category === "ukinuta",
      successor: e.successor,
      maps: mapsFor(id),
    }
  })
}

function autoFeaturedItems(
  cand: Candidates,
  index: GeomIndex,
  entryById: Map<string, Data["entries"][number]>,
  mapsFor: MapsFor
): Array<FeaturedItem> {
  return cand.candidates
    .filter(
      (c): c is DatedCand =>
        c.listWorthy &&
        !!c.date &&
        Object.hasOwn(index, c.id) &&
        !entryById.has(c.id)
    )
    .map((c) => {
      // Eyebrow shows the line(s) we actually mapped (not every line in a multi-line
      // announcement). Title uses the body-grounded displayTitle (honest about partial /
      // re-established changes), falling back to the terse autoHeadline.
      const maps = mapsFor(c.id)
      const lines = maps.length > 0 ? maps.map((m) => m.line) : c.lines
      return {
        kind: "featured",
        id: c.id,
        date: c.date,
        approxDate: approx(c),
        category: c.category,
        mode:
          lines.length === 1
            ? isTram(lines[0])
              ? "Tramvaj"
              : "Autobus"
            : "Linije",
        lines,
        title: c.displayTitle ?? autoHeadline(lines, c.category),
        source: {
          publisher: "ZET",
          label: "Službena obavijest ZET-a",
          title: c.title,
          url: c.url,
        },
        removed: c.category === "ukinuta",
        maps,
      }
    })
}

function groupByYear(
  lineItems: Array<LineItem>,
  stopRows: Array<StopRowItem>
): Array<YearGroup> {
  const byYear = new Map<
    string,
    { line: Array<LineItem>; stop: Array<StopRowItem> }
  >()
  const ensure = (y: string) => {
    let group = byYear.get(y)
    if (!group) {
      group = { line: [], stop: [] }
      byYear.set(y, group)
    }
    return group
  }
  for (const it of lineItems) {
    ensure(it.date.slice(0, 4)).line.push(it)
  }
  for (const it of stopRows) {
    ensure(it.date.slice(0, 4)).stop.push(it)
  }

  return [...byYear.entries()]
    .toSorted((a, b) => b[0].localeCompare(a[0]))
    .map(([year, g]) => {
      g.line.sort((a, b) => b.date.localeCompare(a.date))
      g.stop.sort((a, b) => b.date.localeCompare(a.date))
      return { year, lineItems: g.line, stopItems: g.stop }
    })
}

/** Reads geometry + candidates + curated entries into one serializable model the
 * client Timeline can search and filter. Counts are derived from the rendered
 * set so the funnel sentence and year tallies always match the list. */
function buildModel(data: Data, cand: Candidates): TimelineModel {
  const { index, mapsFor } = loadMapsFor()
  const entryById = new Map(data.entries.map((e) => [entryId(e), e]))
  const curated = curatedItems(data, mapsFor)
  const autoFeatured = autoFeaturedItems(cand, index, entryById, mapsFor)
  const featured = [...curated, ...autoFeatured]
  const featuredIds = new Set(featured.map((f) => f.id))

  const rows = cand.candidates.filter(
    (c): c is DatedCand => c.listWorthy && !!c.date && !featuredIds.has(c.id)
  )
  const lineRows: Array<LineRowItem> = rows
    .filter((c) => c.category !== "stajalište")
    .map((c) => ({
      kind: "linerow",
      id: c.id,
      date: c.date,
      approxDate: approx(c),
      category: c.category,
      lines: c.lines,
      title: c.displayTitle ?? c.title,
      url: c.url,
      removed: c.category === "ukinuta",
    }))
  const stopRows: Array<StopRowItem> = rows
    .filter((c) => c.category === "stajalište")
    .map((c) => ({
      kind: "stoprow",
      id: c.id,
      date: c.date,
      approxDate: approx(c),
      lines: c.lines,
      title: c.displayTitle ?? c.title,
      url: c.url,
    }))

  const years = groupByYear([...featured, ...lineRows], stopRows)

  const total = featured.length + lineRows.length + stopRows.length
  const stop = stopRows.length
  // count CHANGES that have a map, not map files: 145/147 is one change with two maps.
  const maps = featured.filter((f) => f.maps.length).length
  return { years, counts: { total, line: total - stop, stop, maps } }
}

const Strong = ({ children }: { children: React.ReactNode }) => (
  <span style={{ color: INK, fontWeight: 500 }}>{children}</span>
)

export const ensureStatic = "navigation"

const PAGE_CSS = `
        html,body{overflow-x:clip;max-width:100%}
        .pr-search:focus-within{border-color:var(--zg-blue);box-shadow:inset 0 0 0 1px var(--zg-blue)}
        @media (max-width:640px){.pr-intro{padding-top:30px !important}}
        @media (max-width:520px){
          .pr-row{flex-direction:column !important;gap:5px !important}
          .pr-meta{gap:12px !important}
          .pr-finder-row{flex-direction:column !important;align-items:flex-start !important;gap:9px !important}
          .pr-seg{padding-top:11px !important;padding-bottom:9px !important}
        }
      `

/** Next prerenders nothing that lives shorter, in seconds. */
const SHORTEST = 300

/** The page is made anew every hour, and never served past midnight or the end
 *  of the night, when what it says of today stops being true. HTML made in the
 *  last minutes before that, or kept by a browser, is up to HIDE_OLD in
 *  changes-board.tsx. */
// oxlint-disable-next-line require-await, typescript/require-await -- "use cache" needs an async function
async function servedMoment(): Promise<Moment> {
  "use cache"
  const { date, minute, instant } = currentNow()
  const left =
    minutesLeft({ date, minute }) * 60 - (Math.floor(instant / 1000) % 60)
  cacheLife({
    revalidate: Math.min(left, 3600),
    expire: Math.max(left, SHORTEST),
  })
  return { date, minute }
}

/** A change without what only line pages use: ZET's times and the closed stops
 *  of each line. */
function forBoard(change: Change): Change {
  const lines = change.lines.map(({ broj, partial }) => ({
    broj,
    partial: partial && {
      unserved: [],
      timetables: partial.timetables.map(({ broj: number, url }) => ({
        broj: number,
        url,
        ends: [],
        tables: { radniDan: [], subota: [], nedjelja: [] },
      })),
    },
  }))
  return { ...change, lines }
}

/** e2e pins its own, so that an edit of the list moves no screenshot. */
function boardData(served: Moment): BoardData {
  const { checked, changes } = readJsonCached<ChangeList>(
    join(getDataDir(), "changes.json")
  ) ?? { checked: CHECKED, changes: CHANGES }
  const maps = Object.fromEntries(
    changes.flatMap(({ id }) => {
      const map = loadChangeMap(id)
      return map ? [[id, map]] : []
    })
  )
  return {
    checked,
    maps,
    served,
    pages: loadLineIndex().lines.map((l) => l.broj),
    changes: changes.filter((c) => c.listed !== false).map((c) => forBoard(c)),
  }
}

/** The newest permanent change with a map, and the ones since. */
function newest({ years }: TimelineModel) {
  const lines = years.flatMap((y) => y.lineItems)
  const top = lines.find((it) => it.kind === "featured" && it.maps.length > 0)
  if (top?.kind !== "featured") {
    return null
  }
  const rows = [...lines, ...years.flatMap((y) => y.stopItems)]
    .filter((it) => it.kind !== "featured" && it.date >= top.date)
    .toSorted((a, b) => b.date.localeCompare(a.date))
  return { top, rows: rows.slice(0, 4) }
}

function Newest({ model }: { model: TimelineModel }) {
  const found = newest(model)
  if (!found) {
    return null
  }
  const { top, rows } = found
  return (
    <>
      <div className="pt-5 lg:grid lg:grid-cols-[420px_620px] lg:justify-between lg:gap-x-8">
        <div>
          <p className="font-mono text-label text-zg-blue">
            {formatHrDate(top.date)} · {top.mode.toLowerCase()}{" "}
            {top.lines.join(" i ")}
          </p>
          <h3 className="pt-1 font-heros text-head font-bold text-ink">
            {top.title}
          </h3>
          <Body className="pt-1.5">{top.summary}</Body>
          <a
            href={top.source.url}
            className={cn("inline-block pt-2", LABEL_LINK)}
          >
            izvor: zet.hr
          </a>
        </div>
        <div className="pt-3 lg:pt-0">
          <ChangeMap map={top.maps[0].map} />
        </div>
      </div>
      <ul className="pt-3 lg:max-w-[620px]">
        {rows.map((it) => (
          <li
            key={it.id}
            className="flex border-b border-hairline py-3.5 last:border-b-0"
          >
            <span className="w-18 shrink-0 pt-1 font-mono text-label text-ink-faint">
              {dayNumeric(it.date)}
            </span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
              <Chips numbers={it.lines} />
              {it.kind !== "featured" && (
                <a
                  href={it.url}
                  className="font-heros text-body text-ink-2 transition-colors hover:text-zg-blue"
                >
                  {it.title}
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Every permanent change since 2017, folded: it is all in the HTML. */
function Archive({ model }: { model: TimelineModel }) {
  const { total, line, stop, maps } = model.counts
  return (
    <details>
      <summary
        className={cn(
          "inline-flex h-12 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden",
          LABEL_LINK
        )}
      >
        sve trajne promjene od 2017.
      </summary>
      <div className="flex flex-col items-center pt-6">
        <p className="w-full max-w-[556px] font-heros text-body text-ink-muted">
          Od 2017. bilježimo trajne promjene u ZET-ovoj mreži, njih{" "}
          <Strong>{num(total)}</Strong>: <Strong>{num(line)}</Strong> na
          linijama, <Strong>{num(stop)}</Strong> na stajalištima.{" "}
          <Strong>{cap(hrWord(maps))}</Strong> ih ima kartu prije i poslije, a
          svaki opis vodi na službenu obavijest ZET-a.
        </p>
        <Timeline model={model} />
        <Footnote />
      </div>
    </details>
  )
}

function Footnote() {
  return (
    <div style={{ width: "100%", maxWidth: 556, paddingTop: 72 }}>
      <div style={{ height: 1, background: HAIR }} />
      <span
        className="font-mono"
        style={{
          display: "block",
          paddingTop: 16,
          fontSize: 12,
          lineHeight: "18px",
          color: FAINT,
        }}
      >
        Popis čine trajne izmjene mreže iz ZET-ovih službenih obavijesti
        (privremene obilaznice zbog radova i događanja izostavljene). Datumi
        označeni s ~ približni su, prema prvom arhiviranom zapisu obavijesti, i
        ne moraju biti točan dan stupanja na snagu. Istaknute promjene imaju
        kartu prije i poslije iscrtanu iz arhiviranih ZET-ovih GTFS voznih
        redova oko datuma svake promjene.
      </span>
    </div>
  )
}

export default async function Page() {
  const data = parseJson<Data>(readData("entries.json"))
  const cand = parseJson<Candidates>(readData("candidates.json"))
  const model = buildModel(data, cand)
  const board = boardData(await servedMoment())
  return (
    <EditorialShell>
      <style dangerouslySetInnerHTML={{ __html: PAGE_CSS }} />
      <LineNav active="promjene" />
      <ChangesBoard data={board}>
        <section aria-label="trajne promjene" className="pt-14">
          <SectionLine title="trajne promjene">
            <span className="font-mono text-label text-ink-faint">
              od 2017.
            </span>
          </SectionLine>
          <Newest model={model} />
          <Archive model={model} />
        </section>
      </ChangesBoard>
      <div className="pt-14">
        <Footer updated={board.checked.slice(0, 10)} />
      </div>
    </EditorialShell>
  )
}
