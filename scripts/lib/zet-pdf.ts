/** Reads ZET's printed timetables: departures by the position of each number on
 *  the page, because plain text loses columns and splits long hours in two. */
import { execFileSync } from "node:child_process"

export type DayType = "radniDan" | "subota" | "nedjelja"

/** One printed table: departures from one end on one kind of day. */
export interface PrintedTable {
  /** Position of the end on the page: 0 left, 1 right. */
  side: number
  end: string
  day: DayType
  /** Minutes from midnight of the service day; night hours are 24 and up. */
  departures: Array<number>
  /** Letters printed beside a time ("S"), by departure. */
  marks: Record<number, string>
}

export interface PrintedTimetable {
  /** "2026-12-28", or null when the sheet carries no date we can read. */
  validFrom: string | null
  route: string
  tables: Array<PrintedTable>
  footnotes: Array<string>
  /** Numbers in a table's area that could not be read as a time. */
  unread: Array<string>
}

interface Word {
  text: string
  x0: number
  x1: number
  y: number
  height: number
}

const DAY_WORDS = new Map<string, DayType>([
  ["RADNI", "radniDan"],
  ["SUBOTA", "subota"],
  ["NEDJELJA", "nedjelja"],
])
const dayOf = (w: Word) => DAY_WORDS.get(w.text.toUpperCase())

function unescape(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
}

function wordsOf(path: string): Array<Array<Word>> {
  const xml = execFileSync("pdftotext", ["-bbox", path, "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
  return xml
    .split("<page ")
    .slice(1)
    .map((page) =>
      [
        ...page.matchAll(
          /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)<\/word>/gu
        ),
      ].map(([, x0, y0, x1, y1, text]) => ({
        text: unescape(text),
        x0: Number(x0),
        x1: Number(x1),
        y: (Number(y0) + Number(y1)) / 2,
        height: Number(y1) - Number(y0),
      }))
    )
}

const middle = (w: Word) => (w.x0 + w.x1) / 2
const byX = (a: Word, b: Word) => a.x0 - b.x0
const textOf = (words: Array<Word>) =>
  words
    .toSorted(byX)
    .map((w) => w.text)
    .join(" ")

/** One hour column, and the part of the page its minutes are in. */
interface Block {
  side: number
  end: string
  /** Kinds of day in this block, from left to right. */
  days: Array<{ day: DayType; from: number }>
  hours: Array<Word>
  right: number
  bottom: number
}

/** Numbers in the block's hour column, top to bottom, up to the first gap. */
function hoursUnder(words: Array<Word>, head: Word, bottom: number) {
  const pad = (head.x1 - head.x0) * 0.35
  return words
    .filter(
      (w) =>
        /^\d{1,2}$/u.test(w.text) &&
        w.y > head.y + head.height * 0.4 &&
        w.y < bottom &&
        middle(w) > head.x0 - pad &&
        middle(w) < head.x1 + pad
    )
    .toSorted((a, b) => a.y - b.y)
}

function blocksOf(words: Array<Word>): Array<Block> {
  const heads = words.filter((w) => /^sati$/iu.test(w.text))
  const pageRight = Math.max(...words.map((w) => w.x1))
  return heads.flatMap((head): Array<Block> => {
    const row = heads
      .filter((h) => Math.abs(h.y - head.y) < head.height)
      .toSorted(byX)
    const at = row.indexOf(head)
    const dayWords = words.filter((w) => dayOf(w) !== undefined)
    const beside = dayWords
      .filter((w) => Math.abs(w.y - head.y) < head.height)
      .toSorted(byX)
    const tram = beside.length > 0
    if (tram && at % 2 === 1) {
      return []
    }
    const right = (row[at + 1]?.x0 ?? pageRight + 1) - head.height * 0.5
    const title = dayWords
      .filter((w) => w.y < head.y - head.height * 0.5)
      .toSorted((a, b) => b.y - a.y)
      .slice(0, 1)
    const next = dayWords.flatMap((w) =>
      !tram && w.y > head.y + head.height ? [w.y - w.height * 0.6] : []
    )
    const bottom = Math.min(...next, Infinity)
    const above = title.flatMap((t) =>
      words.filter(
        (w) => w.y > t.y - t.height * 0.6 && w.y < head.y - head.height * 0.5
      )
    )
    const days = (tram ? beside : title).flatMap((w) => {
      const day = dayOf(w)
      return day === undefined || (tram && (w.x0 <= head.x0 || w.x0 >= right))
        ? []
        : [{ day, from: tram ? w.x0 - head.height : head.x1 }]
    })
    const end = tram
      ? ""
      : textOf(
          above.filter(
            (w) =>
              middle(w) > head.x0 - head.height &&
              middle(w) < right &&
              dayOf(w) === undefined &&
              w.text !== "DAN"
          )
        )
    return [
      {
        side: tram ? at / 2 : at,
        end,
        days,
        hours: hoursUnder(words, head, bottom),
        right,
        bottom,
      },
    ]
  })
}

/** Times of one block. A long hour takes two lines with the hour between them,
 *  so each number belongs to the hour nearest to it. */
function tablesOf(
  words: Array<Word>,
  block: Block,
  unread: Array<string>
): Array<PrintedTable> {
  const { hours, days, right, bottom } = block
  if (hours.length === 0) {
    return []
  }
  const step =
    hours.length > 1
      ? (hours[hours.length - 1].y - hours[0].y) / (hours.length - 1)
      : hours[0].height
  const hourEdge = Math.max(...hours.map((h) => h.x1))
  const inside = words.filter(
    (w) =>
      w.x0 > hourEdge &&
      w.x0 < right &&
      w.y > hours[0].y - step &&
      w.y < Math.min(bottom, hours[hours.length - 1].y + step * 0.7)
  )
  const values = hours.map((h) => Number(h.text))
  const midnight = values.findIndex((v, i) => i > 0 && v < values[i - 1])
  const tables = days.map(({ day }): PrintedTable => ({
    side: block.side,
    end: block.end,
    day,
    departures: [],
    marks: {},
  }))
  const numbers = new Map<Word, [number, number]>()
  for (const w of inside) {
    const time = /^(\d{2})([^\d\s]*)$/u.exec(w.text)
    if (!time || Number(time[1]) > 59) {
      if (/\d/u.test(w.text)) {
        unread.push(w.text)
      }
      continue
    }
    const nearest = hours.reduce(
      (best, h, i) =>
        Math.abs(h.y - w.y) < Math.abs(hours[best].y - w.y) ? i : best,
      0
    )
    const column = days.findLastIndex((d) => d.from <= w.x0)
    if (column === -1) {
      unread.push(w.text)
      continue
    }
    const t =
      (values[nearest] + (midnight !== -1 && nearest >= midnight ? 24 : 0)) *
        60 +
      Number(time[1])
    tables[column].departures.push(t)
    numbers.set(w, [column, t])
    if (time[2]) {
      tables[column].marks[t] = time[2]
    }
  }
  for (const w of inside.filter((i) => /^[^\d\s-]{1,2}$/u.test(i.text))) {
    // Bus sheets print the letter before the time, tram sheets after it.
    const near = [...numbers]
      .filter(([n]) => Math.abs(n.y - w.y) < step * 0.6)
      .toSorted(
        ([a], [b]) =>
          Math.min(Math.abs(a.x1 - w.x0), Math.abs(a.x0 - w.x1)) -
          Math.min(Math.abs(b.x1 - w.x0), Math.abs(b.x0 - w.x1))
      )
      .at(0)
    if (near) {
      const [column, t] = near[1]
      tables[column].marks[t] = (tables[column].marks[t] ?? "") + w.text
    }
  }
  for (const table of tables) {
    table.departures.sort((a, b) => a - b)
  }
  return tables
}

/** Lines of text, by height on the page. */
function linesOf(words: Array<Word>): Array<string> {
  const lines: Array<Array<Word>> = []
  for (const w of words.toSorted((a, b) => a.y - b.y)) {
    const line = lines.at(-1)
    if (line && Math.abs(line[0].y - w.y) < w.height * 0.4) {
      line.push(w)
    } else {
      lines.push([w])
    }
  }
  return lines.map((line) => textOf(line))
}

/** Every timetable in a sheet: some files hold an ordinary and a holiday one. */
export function readTimetables(path: string): Array<PrintedTimetable> {
  return wordsOf(path).map((words) => {
    const unread: Array<string> = []
    const blocks = blocksOf(words)
    const lines = linesOf(words)
    const date = /(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d\d)/u.exec(lines.join("\n"))
    const last = Math.max(...blocks.flatMap((b) => b.hours.map((h) => h.y)), 0)
    return {
      validFrom:
        date &&
        `${date[3]}-${date[2].padStart(2, "0")}-${date[1].padStart(2, "0")}`,
      route:
        /NAZIV LINIJE:\s*(.*)/u.exec(lines.join("\n"))?.[1] ??
        lines.find((l) => /\S - \S/u.test(l)) ??
        "",
      tables: blocks.flatMap((b) => tablesOf(words, b, unread)),
      footnotes: linesOf(words.filter((w) => w.y > last + w.height)),
      unread,
    }
  })
}
