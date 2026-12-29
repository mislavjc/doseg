import {
  addDays,
  ordinaryKey,
  runs,
  tableKeyOn,
  tableRows,
} from "@/app/linije/service-day"
import { clockTime } from "@/app/linije/copy"
import { stopBoard } from "@/app/linije/stop-times"
import type { LineCalls } from "@/app/linije/stop-times"
import { loadLineData, loadLineIndex } from "@/lib/line-data"

/** What a line does at a stop on each day of the feed, one letter per day:
 *  u(sual), c(hanged) or n(one). */
export interface LineDays {
  first: string
  days: string
}

/** The line as if the feed held one day: unpacks one table instead of all. */
function onDay(line: LineCalls, date: string): LineCalls {
  const { days, tables } = line.stopTimes
  const day = (Date.parse(date) - Date.parse(line.feedDates.first)) / 86_400_000
  return {
    ...line,
    stopTimes: {
      ...line.stopTimes,
      days: "0",
      tables: [tables[Number.parseInt(days.charAt(day), 36)] ?? ""],
    },
    feedDates: { first: date, last: date },
    serviceDates: { radniDan: date, subota: date, nedjelja: date },
  }
}

function board(broj: string, stop: string, only?: string) {
  const data = loadLineData(broj)
  const { feedDates, serviceDates } = loadLineIndex()
  if (!data) {
    return null
  }
  const line = {
    stopTimes: data.stopTimes,
    directions: data.directions.map(({ headsign, stops }) => ({
      headsign,
      end: stops[stops.length - 1].name,
    })),
    feedDates,
    serviceDates,
  }
  return stopBoard(only === undefined ? line : onDay(line, only), stop)
}

/** Null when the line page does not know the stop. A weekend is usual whenever
 *  the line runs: the stop page's figures are about weekdays anyway. */
export function lineDays(broj: string, stop: string): LineDays | null {
  const { feedDates } = loadLineIndex()
  const schedule = board(broj, stop)?.schedule
  if (!schedule) {
    return null
  }
  let days = ""
  for (
    let date = feedDates.first;
    date <= feedDates.last;
    date = addDays(date, 1)
  ) {
    const key = tableKeyOn(schedule, date)
    days += runs(tableRows(schedule, key))
      ? ordinaryKey(date) === "radniDan" && key !== "radniDan"
        ? "c"
        : "u"
      : "n"
  }
  return { first: feedDates.first, days }
}

/** Clock times ("5:08") at which a line leaves a stop on an ordinary weekday,
 *  from every platform of that name. */
export function weekdayTimes(broj: string, stop: string): Set<string> {
  const rows =
    board(broj, stop, loadLineIndex().serviceDates.radniDan)?.schedule.timetable
      .radniDan ?? []
  return new Set(
    rows.flatMap((hours) =>
      hours.flatMap(({ hour, minutes }) =>
        minutes.map((minute) => clockTime(`${hour}:${minute}`))
      )
    )
  )
}
