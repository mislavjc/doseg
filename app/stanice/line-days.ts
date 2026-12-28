import {
  addDays,
  ordinaryKey,
  runs,
  tableKeyOn,
  tableRows,
} from "@/app/linije/service-day"
import { stopBoard } from "@/app/linije/stop-times"
import { loadLineData, loadLineIndex } from "@/lib/line-data"

/** What a line does at a stop on each day of the feed, one letter per day:
 *  u(sual), c(hanged) or n(one). */
export interface LineDays {
  first: string
  days: string
}

/** Null when the line page does not know the stop. A weekend is usual whenever
 *  the line runs: the stop page's figures are about weekdays anyway. */
export function lineDays(broj: string, stop: string): LineDays | null {
  const data = loadLineData(broj)
  const { feedDates, serviceDates } = loadLineIndex()
  const board =
    data &&
    stopBoard(
      {
        stopTimes: data.stopTimes,
        directions: data.directions.map(({ headsign, stops }) => ({
          headsign,
          end: stops[stops.length - 1].name,
        })),
        feedDates,
        serviceDates,
      },
      stop
    )
  if (!board) {
    return null
  }
  let days = ""
  for (
    let date = feedDates.first;
    date <= feedDates.last;
    date = addDays(date, 1)
  ) {
    const key = tableKeyOn(board.schedule, date)
    days += runs(tableRows(board.schedule, key))
      ? ordinaryKey(date) === "radniDan" && key !== "radniDan"
        ? "c"
        : "u"
      : "n"
  }
  return { first: feedDates.first, days }
}
