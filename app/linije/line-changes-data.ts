import { loadChangeMap } from "@/app/promjene/change-maps"
import { lineViews } from "@/lib/changes"
import { CHANGES, CHECKED } from "@/lib/suspensions"

import type { LineChangesData } from "./line-changes"

/** What the list says about one line, from the day it was last checked. Days
 *  that change every line stay on /promjene. */
export function lineChangesOf(broj: string): LineChangesData {
  const [date, time] = CHECKED.split("T")
  const [hour, minute] = time.split(":").map(Number)
  const own = CHANGES.flatMap((change) => {
    const lines = change.lines.filter((line) => line.broj === broj)
    return lines.length > 0 ? [{ ...change, lines }] : []
  })
  return {
    broj,
    served: { date, minute: hour * 60 + minute },
    views: own.flatMap((change) => lineViews(change, date)),
    map: own.map(({ id }) => loadChangeMap(id)).find(Boolean),
  }
}
