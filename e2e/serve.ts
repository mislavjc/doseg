// Playwright's webServer: start the fixture upstream, build the app against it
// twice (unless E2E_SKIP_BUILD=1), then serve both builds. visual.spec.ts gets
// the one on pinned data, so a timetable refresh never moves a screenshot; every
// other test gets the committed data/, so a refresh still has to build and render.
import { spawn } from "node:child_process"
import { cpSync, mkdirSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"

import {
  APP_PORT,
  E2E_NOW,
  UPSTREAM_PORT,
  UPSTREAM_URL,
  VISUAL_PORT,
  VISUAL_URL,
} from "./env"
import { startUpstream } from "./upstream/server"

const root = join(import.meta.dirname, "..")
const next = join(root, "node_modules", ".bin", "next")
const pinnedData = join(import.meta.dirname, "fixtures", "data")
const visualApp = join(root, ".cache", "e2e-visual")

const appEnv = {
  ...process.env,
  ISOCHRONE_URL: `${UPSTREAM_URL}/isochrone`,
  OTP_URL: `${UPSTREAM_URL}/otp`,
  E2E_UPSTREAM: UPSTREAM_URL,
  E2E_NOW,
  NEXT_TELEMETRY_DISABLED: "1",
  NODE_OPTIONS: `--import ${join(import.meta.dirname, "upstream", "preload.ts")}`,
}

const visualEnv = { ...appEnv, DATA_DIR: pinnedData }

function run(
  command: string,
  args: Array<string>,
  env: NodeJS.ProcessEnv = appEnv
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" })
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`))
    )
  })
}

// Next's fetch data cache outlives builds and servers. A cached answer would
// skip the fixture server (so a recording run would miss it), and a stale one
// would make a run depend on the last.
function clearFetchCache() {
  rmSync(join(root, ".next", "cache", "fetch-cache"), {
    recursive: true,
    force: true,
  })
}

async function build(env: NodeJS.ProcessEnv) {
  clearFetchCache()
  await run("bun", ["scripts/build-district-map-svg.ts"], env)
  await run(next, ["build"], env)
}

/** Moves the standalone build out of .next, which the next build overwrites,
 * and completes it the way the Dockerfile does, with the pinned images on top. */
function keepVisualApp() {
  rmSync(visualApp, { recursive: true, force: true })
  mkdirSync(join(root, ".cache"), { recursive: true })
  renameSync(join(root, ".next", "standalone"), visualApp)
  for (const dir of ["public", join(".next", "static")]) {
    cpSync(join(root, dir), join(visualApp, dir), { recursive: true })
  }
  cpSync(join(pinnedData, "public"), join(visualApp, "public"), {
    recursive: true,
  })
}

async function untilServing(url: string) {
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- poll until the server answers
      await fetch(url)
      return
    } catch {
      // oxlint-disable-next-line no-await-in-loop -- wait between polls
      await new Promise((resolve) => {
        setTimeout(resolve, 100)
      })
    }
  }
}

clearFetchCache()
startUpstream(UPSTREAM_PORT)
if (process.env.E2E_SKIP_BUILD !== "1") {
  await build(visualEnv)
  keepVisualApp()
  await build(appEnv)
}
const visualServer = run("node", [join(visualApp, "server.js")], {
  ...visualEnv,
  HOSTNAME: "127.0.0.1",
  PORT: String(VISUAL_PORT),
})
// Playwright waits for APP_PORT only, so that server starts last.
await Promise.race([visualServer, untilServing(`${VISUAL_URL}/robots.txt`)])
await Promise.all([
  visualServer,
  run(next, ["start", "-H", "127.0.0.1", "-p", String(APP_PORT)]),
])
