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
