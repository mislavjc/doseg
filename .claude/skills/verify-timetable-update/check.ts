/**
 * Check model.tla.ts as it is, then once per safeguard with that safeguard
 * removed, where exactly the named rule has to break.
 *
 *   bun .claude/skills/verify-timetable-update/check.ts
 */
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const SAFEGUARDS: Record<string, string> = {
  "version check": "neverOlder",
  "conflict between refreshes": "neverOlder",
  "interruption marker": "routingMatchesDisk",
  "separate checkout": "refusedPagesNeverLive",
  "lock on manual refresh": "pagesComeFromTheirFeed",
  "fast-forward": "mergedIsWhatWasChecked",
  "live off switch": "offSwitchHolds",
  "healthy commit record": "rollbackIsHealthy",
  "alert on cancel": "failuresAlert",
}
const KNOWN = "nothing, but compare pages with routing"

const model = readFileSync(join(import.meta.dirname, "model.tla.ts"), "utf8")
// Beside the model, so the import of "tla" resolves.
const scratch = mkdtempSync(join(import.meta.dirname, ".check-"))

function run(without: string) {
  const file = join(scratch, "model.tla.ts")
  const line = 'const without: string = ""'
  if (!model.includes(line)) {
    throw new Error(`model.tla.ts no longer has the line ${line}`)
  }
  writeFileSync(
    file,
    model.replace(line, `const without: string = "${without}"`)
  )
  const tla = join(import.meta.dirname, "../../../node_modules/.bin/tla")
  const { status, stdout, stderr } = spawnSync(tla, [file], {
    encoding: "utf8",
  })
  return {
    status,
    output: stdout + stderr,
    broken: /(?:Invariant|property) (\w+) is violated/u.exec(stdout)?.[1],
    skipped: /tla-ts calls no .*/u.exec(stdout + stderr)?.[0],
    steps: [...stdout.matchAll(/^State \d+: <(\w+(?:\([^)]*\))?)/gmu)].map(
      (m) => m[1]
    ),
    size: /[\d,]+ distinct states found, 0 states left/u.exec(stdout)?.[0],
  }
}

let failed = false
try {
  const whole = run("")
  if (whole.status === 0 && whole.size && !whole.skipped) {
    console.log(`PASS  every rule holds (${whole.size})`)
  } else {
    failed = true
    console.log(
      `FAIL  ${whole.skipped ?? whole.broken ?? whole.output}\n      ${whole.steps.join(" > ")}`
    )
  }
  for (const [safeguard, rule] of Object.entries(SAFEGUARDS)) {
    const { broken, steps, output } = run(safeguard)
    const caught = broken === rule
    failed ||= !caught
    console.log(
      `${caught ? "PASS " : "FAIL "} without "${safeguard}", ${broken ?? `nothing breaks: ${output.slice(-400)}`}\n      ${steps.join(" > ")}`
    )
  }
  const known = run(KNOWN)
  failed ||= known.broken !== "pagesMatchRouting"
  console.log(
    `${known.broken === "pagesMatchRouting" ? "KNOWN FINDING" : "CHANGED"}  pagesMatchRouting\n      ${known.steps.join(" > ")}`
  )
} finally {
  rmSync(scratch, { recursive: true })
}
process.exitCode = failed ? 1 : 0
