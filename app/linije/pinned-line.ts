import { nextDepartures } from "./departures"
import type { Now } from "./departures"
import type { LineSchedule } from "./service-day"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { LinePageData } from "@/lib/generated/LinePageData"
import { parseJson } from "@/lib/json"

/** A real line page frozen in e2e/fixtures/data, for tests that assert exact
 * times or names: a timetable refresh rewrites data/, never this copy. */
export function pinnedLine(broj: string): LinePageData {
  return parseJson<LinePageData>(
    readFileSync(
      join(process.cwd(), "e2e", "fixtures", "data", "linije", `${broj}.json`),
      "utf8"
    )
  )
}

/** The next departures as columns, which tests can read at a glance. */
export function upcoming(
  schedule: LineSchedule,
  dir: number,
  now: Now,
  count = 3
) {
  const answer = nextDepartures(schedule, dir, now, count)
  if (answer.kind !== "next") {
    return null
  }
  const { departures } = answer
  const [{ ahead, dayOffset, table, serviceMinute }] = departures
  return {
    times: departures.map(({ time }) => time),
    depotTimes: departures.flatMap(({ time, depot }) => (depot ? time : [])),
    ahead,
    dayOffset,
    serviceDay: table,
    serviceMinute,
  }
}
