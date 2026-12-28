/**
 * Compute a cross-district travel time matrix (17x17) using OTP plan queries.
 *
 * For each pair of districts, asks OTP for every itinerary from district A's
 * bestPoint to district B's bestPoint that leaves in the hour from --time, and
 * records the travel time, transfers and walking distance of the fastest one.
 * A single itinerary (numItineraries: 1) is whichever leaves first and can take
 * an hour longer, which is what the pages showed until December 2026.
 *
 * Requires OTP to be running (docker compose up otp).
 *
 * Usage: bun scripts/build-travel-matrix.ts [--time HH:MM] [--date YYYY-MM-DD] [--concurrency N]
 */

import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { responseJson } from "../lib/json"
import { mapConcurrent } from "./lib/concurrency"
import { readJson } from "./lib/json"

const OTP_URL = process.env.OTP_URL || "http://localhost:8080"
const DEFAULT_CONCURRENCY = 5
const WINDOW_MIN = 60

/** Epoch ms of a Zagreb wall-clock time. */
function zagrebTime(date: string, time: string): number {
  const utc = Date.parse(`${date}T${time}:00Z`)
  const shown = new Date(utc).toLocaleString("sv-SE", {
    timeZone: "Europe/Zagreb",
  })
  return utc - (Date.parse(`${shown.replace(" ", "T")}Z`) - utc)
}

/** "8:00 i 9:00" */
function windowLabel(time: string): string {
  const [h, m] = time.split(":").map(Number)
  return [h * 60 + m, h * 60 + m + WINDOW_MIN]
    .map(
      (min) =>
        `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, "0")}`
    )
    .join(" i ")
}

function parseArgs() {
  const args = process.argv.slice(2)
  let time = "08:00"
  let date = ""
  let concurrency = DEFAULT_CONCURRENCY

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--time" && args[i + 1]) {
      time = args[++i]
    } else if (args[i] === "--date" && args[i + 1]) {
      date = args[++i]
    } else if (args[i] === "--concurrency" && args[i + 1]) {
      concurrency = Math.trunc(Number(args[++i]))
    }
  }

  if (!date) {
    date = readJson<LinePagesIndex>(
      join(process.cwd(), "data/linije/index.json")
    ).serviceDates.radniDan
  }

  return { time, date, concurrency }
}

import type { District, DistrictScoresOutput } from "../lib/generated"
import type { LinePagesIndex } from "../lib/generated/LinePagesIndex"

function loadDistricts(): Array<District> {
  const data = readJson<DistrictScoresOutput>(
    join(process.cwd(), "data/district-scores-wednesday.json")
  )
  return data.districts
}

interface PlanResponse {
  data?: {
    plan?: {
      itineraries?: Array<{
        startTime: number
        duration: number
        numberOfTransfers: number
        walkDistance: number
      }>
    } | null
  } | null
}

interface PlanResult {
  durationMin: number
  transfers: number
  walkDistanceM: number
}

function buildPlanQuery(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  date: string,
  time: string
): string {
  return `
    {
      plan(
        from: { lat: ${fromLat}, lon: ${fromLon} }
        to: { lat: ${toLat}, lon: ${toLon} }
        date: "${date}"
        time: "${time}"
        searchWindow: ${WINDOW_MIN * 60}
        numItineraries: 50
        transportModes: [
          { mode: TRANSIT }
          { mode: WALK }
        ]
      ) {
        itineraries {
          startTime
          duration
          numberOfTransfers
          walkDistance
        }
      }
    }
  `
}

async function queryPlan(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  date: string,
  time: string
): Promise<PlanResult | null> {
  const query = buildPlanQuery(fromLat, fromLon, toLat, toLon, date, time)

  const res = await fetch(`${OTP_URL}/otp/gtfs/v1`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  })

  if (!res.ok) {
    console.error(`  OTP returned ${res.status}`)
    return null
  }

  const json = await responseJson<PlanResponse>(res)
  const itineraries = json.data?.plan?.itineraries ?? []
  // OTP also returns trips from outside the window when it finds few.
  const start = zagrebTime(date, time)
  const inWindow = itineraries.filter(
    (i) => i.startTime >= start && i.startTime < start + WINDOW_MIN * 60_000
  )
  if (inWindow.length === 0) {
    return null
  }

  const it = inWindow.reduce((a, b) => (b.duration < a.duration ? b : a))
  return {
    durationMin: Math.round(it.duration / 60),
    transfers: it.numberOfTransfers,
    walkDistanceM: Math.round(it.walkDistance),
  }
}

interface PairResult {
  i: number
  j: number
  result: PlanResult | null
}

function buildPairTasks(
  districts: Array<District>,
  date: string,
  time: string
): Array<() => Promise<PairResult>> {
  const n = districts.length
  const tasks: Array<() => Promise<PairResult>> = []
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const fromD = districts[i]
      const toD = districts[j]
      if (i === j) {
        tasks.push(() =>
          Promise.resolve({
            i,
            j,
            result: { durationMin: 0, transfers: 0, walkDistanceM: 0 },
          })
        )
      } else {
        tasks.push(async () => {
          const result = await queryPlan(
            fromD.bestPoint.lat,
            fromD.bestPoint.lon,
            toD.bestPoint.lat,
            toD.bestPoint.lon,
            date,
            time
          )
          return { i, j, result }
        })
      }
    }
  }
  return tasks
}

function fillMatrices(results: Array<PairResult>, n: number) {
  const matrix: Array<Array<number>> = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => -1)
  )
  const transferMatrix: Array<Array<number>> = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => -1)
  )
  const walkMatrix: Array<Array<number>> = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => -1)
  )
  let noRouteCount = 0

  for (const { i, j, result } of results) {
    if (result) {
      matrix[i][j] = result.durationMin
      transferMatrix[i][j] = result.transfers
      walkMatrix[i][j] = result.walkDistanceM
    } else {
      noRouteCount++
    }
  }

  return { matrix, transferMatrix, walkMatrix, noRouteCount }
}

function printSummaryTable(names: Array<string>, matrix: Array<Array<number>>) {
  console.error(
    `\n${String.raw`From \ To`.padEnd(22)}${names.map((n) => n.slice(0, 5).padStart(6)).join("")}`
  )
  console.error("\u2500".repeat(22 + names.length * 6))
  for (let i = 0; i < names.length; i++) {
    const row = matrix[i]
      .map((v) => (v === -1 ? "  --" : v.toString().padStart(6)))
      .join("")
    console.error(`${names[i].padEnd(22)}${row}`)
  }
}

async function main() {
  const { time, date, concurrency } = parseArgs()

  console.error("Loading district data...")
  const districts = loadDistricts()
  console.error(`  ${districts.length} districts loaded`)
  console.error(`  Date: ${date}, Time: ${time}, Concurrency: ${concurrency}`)

  const n = districts.length
  const names = districts.map((d) => d.name)
  const tasks = buildPairTasks(districts, date, time)

  console.error(`\nComputing ${n * n} district pairs...`)
  const t0 = performance.now()

  let done = 0
  const results = await mapConcurrent(tasks, concurrency, async (task) => {
    const result = await task()
    done++
    process.stderr.write(`\r  Computing ${done}/${tasks.length}...`)
    return result
  })
  console.error()

  const { matrix, transferMatrix, walkMatrix, noRouteCount } = fillMatrices(
    results,
    n
  )

  const elapsed = ((performance.now() - t0) / 1000).toFixed(1)
  console.error(`\nDone in ${elapsed}s`)
  if (noRouteCount > 0) {
    console.error(`  ${noRouteCount} pairs had no route found`)
  }

  const output = {
    generatedAt: new Date().toISOString(),
    departureTime: windowLabel(time),
    date,
    districts: names,
    matrix,
    transferMatrix,
    walkDistanceMatrix: walkMatrix,
  }

  const outPath = join(process.cwd(), "data/travel-matrix.json")
  writeFileSync(outPath, JSON.stringify(output, null, 2))
  console.error(`\nWritten to ${outPath}`)

  printSummaryTable(names, matrix)
}

await main()
