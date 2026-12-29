/** Breaks the real code one way at a time and says whether the check that
 *  guards it notices. Run from the repo root: bun .claude/skills/verify-departures/break.ts */
import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"

const DEPARTURES = "app/linije/departures.ts"
const SERVICE_DAY = "app/linije/service-day.ts"
const STOP_TIMES = "app/linije/stop-times.ts"
const EVERY_MINUTE = "app/linije/every-minute.ts"
const reference = "bunx vitest run app/linije/every-departure.test.ts"
const model = "bunx tla app/linije/every-minute.tla.ts"

const breaks = [
  [
    "a departure that left is still next",
    DEPARTURES,
    "to >= passed &&",
    "to >= passed - 1 &&",
    reference,
  ],
  [
    "the departure leaving now is skipped",
    DEPARTURES,
    "to >= passed &&",
    "to > passed &&",
    reference,
  ],
  [
    "trips after midnight are lost",
    DEPARTURES,
    "return [...from(addDays(date, -1), DAY), ...from(date, 0)]",
    "return [...from(date, 0)]",
    reference,
  ],
  [
    "a night when the clocks change is guessed",
    DEPARTURES,
    "- begins) / MINUTE_MS - DAY",
    "- begins) * 0",
    reference,
  ],
  [
    "holidays run the ordinary table",
    SERVICE_DAY,
    "schedule.specialDays.dates[date] ?? ordinaryKey(date)",
    "ordinaryKey(date)",
    reference,
  ],
  [
    "a day outside the feed is guessed",
    SERVICE_DAY,
    "return date < first || date > last",
    "return date < first",
    reference,
  ],
  [
    "a suspended line runs",
    SERVICE_DAY,
    "return suspension.partial ? UNKNOWN : SUSPENDED",
    "return ordinaryKey(date)",
    reference,
  ],
  [
    "an interval is read as times",
    SERVICE_DAY,
    "? tableKeyOn(schedule, date)\n    : INTERVAL",
    "? tableKeyOn(schedule, date)\n    : tableKeyOn(schedule, date)",
    "bunx vitest run app/linije/suspension.test.tsx",
  ],
  [
    "times are those of the stop after",
    STOP_TIMES,
    "gaps.slice(0, position)",
    "gaps.slice(0, position + 1)",
    reference,
  ],
  [
    "a page woken from sleep waits for its old timer",
    EVERY_MINUTE,
    "Math.min(CHECK_MS,",
    "Math.max(CHECK_MS,",
    model,
  ],
  [
    "a page left open does not move on",
    EVERY_MINUTE,
    "stale: minute !== shown",
    "stale: minute < shown",
    model,
  ],
] as const

let missed = 0
for (const [name, file, code, broken, command] of breaks) {
  const original = readFileSync(file, "utf8")
  if (original.split(code).length !== 2) {
    console.log(`STALE   ${name}: ${file} no longer has "${code}"`)
    missed++
    continue
  }
  try {
    writeFileSync(
      file,
      original.replace(code, () => broken)
    )
    const { status } = spawnSync(command, { shell: true, stdio: "ignore" })
    missed += status === 0 ? 1 : 0
    console.log(`${status === 0 ? "MISSED " : "caught "} ${name}`)
  } finally {
    writeFileSync(file, original)
  }
}
process.exit(missed === 0 ? 0 : 1)
