import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { parseJson } from "@/lib/json"

import type { ChangeMapData } from "./map-types"

/** The map of a change in the list, if somebody drew one:
 *  data/promjene/maps/<id>.json. */
export function loadChangeMap(id: string): ChangeMapData | undefined {
  const path = join(process.cwd(), "data", "promjene", "maps", `${id}.json`)
  return existsSync(path)
    ? parseJson<ChangeMapData>(readFileSync(path, "utf8"))
    : undefined
}
