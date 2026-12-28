import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { connection } from "next/server"

import { storedPagesOn } from "@/lib/stored-pages/switch"

/**
 * Which build is live. The service worker asks before it shows anything from
 * the timetable on a stored page (docs/stored-pages.md). Timetable data only
 * reaches pages through a build, so the build id is also the timetable's.
 */
export async function GET() {
  await connection()
  const build = await readFile(join(process.cwd(), ".next", "BUILD_ID"), "utf8")
  return Response.json(
    { build: build.trim(), storedPages: storedPagesOn() },
    { headers: { "Cache-Control": "no-store" } }
  )
}
