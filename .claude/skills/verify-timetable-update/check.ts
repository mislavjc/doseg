/**
 * Check model.tla.ts as it is, then once per safeguard with that safeguard
 * removed, where exactly the named rule has to break.
 *
 *   bun .claude/skills/verify-timetable-update/check.ts
 */
import { execFile } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"

const SAFEGUARDS: Record<string, string> = {
  "version check": "neverOlder",
  "conflict between refreshes": "neverOlder",
  "interruption marker": "routingMatchesDisk",
  "separate checkout": "refusedPagesNeverLive",
  "second OTP": "pagesComeFromTheirFeed",
  "routing waits for pages": "pagesMatchRouting",
  "routing follows the deploy": "pagesMatchRouting",
  "rollback moves routing back": "pagesMatchRouting",
  "running-out rule": "routingIsNeverLeftToRunOut",
  "no switch to an ending feed": "routingIsNeverLeftToRunOut",
  "fast-forward": "mergedIsWhatWasChecked",
  "live off switch": "offSwitchHolds",
  "healthy commit record": "rollbackIsHealthy",
  "alert on cancel": "failuresAlert",
}

const model = readFileSync(join(import.meta.dirname, "model.tla.ts"), "utf8")
// Beside the model, so the import of "tla" resolves.
const scratch = mkdtempSync(join(import.meta.dirname, ".check-"))

async function run(without: string) {
  const file = join(scratch, `${without.replaceAll(/\W/gu, "-")}.tla.ts`)
  const line = 'const without: string = ""'
  if (!model.includes(line)) {
    throw new Error(`model.tla.ts no longer has the line ${line}`)
  }
  writeFileSync(
    file,
    model.replace(line, `const without: string = "${without}"`)
  )
  const tla = join(import.meta.dirname, "../../../node_modules/.bin/tla")
  // oxlint-disable-next-line promise/avoid-new -- execFile rejects on the exit codes read here
  const { status, stdout, stderr } = await new Promise<{
    status: number
    stdout: string
    stderr: string
  }>((resolve) => {
    execFile(
      tla,
      [file, "-workers", "1"],
      { maxBuffer: 64 * 1024 * 1024 },
      (error, out, err) => {
        resolve({ status: error ? 1 : 0, stdout: out, stderr: err })
      }
    )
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
const queue = ["", ...Object.keys(SAFEGUARDS)]

async function work() {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { status, output, broken, skipped, steps, size } = await run(next)
    const path = `\n      ${steps.join(" > ")}`
    if (next === "") {
      const holds = status === 0 && size && !skipped
      failed ||= !holds
      console.log(
        holds
          ? `PASS  every rule holds (${size})`
          : `FAIL  ${skipped ?? broken ?? output}${path}`
      )
    } else {
      const caught = broken === SAFEGUARDS[next]
      failed ||= !caught
      console.log(
        `${caught ? "PASS " : "FAIL "} without "${next}", ${broken ?? `nothing breaks: ${output.slice(-400)}`}${path}`
      )
    }
  }
}

try {
  await Promise.all(
    Array.from({ length: Math.min(4, availableParallelism()) }, work)
  )
} finally {
  rmSync(scratch, { recursive: true })
}
process.exitCode = failed ? 1 : 0
