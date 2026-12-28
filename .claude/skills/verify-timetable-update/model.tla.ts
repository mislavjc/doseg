/**
 * The automatic timetable update as steps that can interleave. Each action names
 * the code it stands for; SKILL.md has the coverage table and what is left out.
 * Timetables are numbered 1 (live at the start) to 3. check.ts replaces the value
 * of `without` to remove one safeguard and expects the matching rule to break.
 */
import { TLA } from "tla"

type Feed = 1 | 2 | 3
interface Commit {
  data: number
  code: number
}

const without: string = ""

let zet = 1
// The server: feed on disk, feed OTP serves, .bak while data/gtfs/applying exists.
let disk = 1
let otp = 1
let backup = 0
// Newest feed whose rebuild passed its health check.
let routed = 1
let lock: string = "free"
// Files the gate has not passed, in the folder the live app reads and deploys build.
let unchecked = false

let main: Commit = { data: 1, code: 1 }
let head: Commit = { data: 1, code: 1 }
let app = { data: 1, code: 1, unchecked: false }
let healthy: Commit = { data: 1, code: 1 }
let deploy: string = "none"

// One update-data run at a time (concurrency: gtfs-refresh), two in all.
let runs = 0
let phase: string = "idle"
let feed = 0
let base: Commit = { data: 0, code: 0 }
let madeFrom = 0
let runMayPublish = true
let off = false

let approved: Commit = { data: 0, code: 0 }
let mergedUnchecked = false
let publishedWhileOff = false
// Open refresh PRs for feeds 2 and 3: the feed main had when each was made.
let openPrs = { two: 0, three: 0 }
let silentFailure = false

const same = (a: Commit, b: Commit) => a.data === b.data && a.code === b.code

const endRun = () => {
  phase = "idle"
  feed = 0
  base = { data: 0, code: 0 }
  madeFrom = 0
}

/** The "Open or refresh failed roll issue" step. */
const fail = (cancelled: boolean) => {
  if (cancelled && without === "alert on cancel") {
    silentFailure = true
  }
  endRun()
}

export const zetPublishes = () => {
  if (zet < 3) {
    zet += 1
  }
}

/** Checkout, then fetch_zet.py. ZET or the relay may answer with an older file. */
export const runStarts = (got: Feed) => {
  if (phase !== "idle" || runs === 2 || got > zet) {
    return
  }
  runs += 1
  phase = "fetched"
  feed = got
  base = { ...main }
  runMayPublish = !off
}

/** Any refused check, failed download, or timeout. */
export const runFails = () => {
  if (
    phase === "idle" ||
    phase === "applying" ||
    phase === "generating" ||
    phase === "pushed"
  ) {
    return
  }
  fail(false)
}

/** refresh-gtfs.sh --sync up to and including the mv in apply(). */
export const syncStarts = () => {
  if (phase !== "fetched" || lock !== "free") {
    return
  }
  if (!same(head, base)) {
    fail(false)
    return
  }
  if (backup !== 0) {
    disk = backup
    otp = backup
    backup = 0
  }
  if (feed === disk) {
    phase = "synced"
    return
  }
  if (feed < disk && without !== "version check") {
    fail(false)
    return
  }
  if (without !== "interruption marker") {
    backup = disk
  }
  disk = feed
  lock = "run"
  phase = "applying"
}

/** The end of apply(): OTP serves the new feed and is healthy. */
export const syncSucceeds = () => {
  if (phase !== "applying") {
    return
  }
  otp = disk
  routed = disk
  backup = 0
  lock = "free"
  phase = "synced"
}

/** The new feed is unhealthy, or the session was cut: undo() restores the old one. */
export const syncUndone = () => {
  if (phase !== "applying" || backup === 0) {
    return
  }
  disk = backup
  otp = backup
  backup = 0
  lock = "free"
  fail(false)
}

/** The server script is killed outright, before or after OTP restarted. */
export const syncKilled = (restarted: boolean) => {
  if (phase !== "applying") {
    return
  }
  if (restarted) {
    otp = disk
  }
  lock = "free"
  fail(true)
}

/** gtfs_roll.py plan, then the start of regen-data.sh. */
export const generationStarts = () => {
  if (phase !== "synced" || lock !== "free") {
    return
  }
  if (feed === main.data) {
    endRun()
    return
  }
  if (!same(main, base) || !same(head, base) || disk !== feed || backup !== 0) {
    fail(false)
    return
  }
  lock = "run"
  phase = "generating"
  madeFrom = otp
  unchecked = unchecked || without === "separate checkout"
}

/** regen-data-gate.py passed: commit, push the branch, open the PR. */
export const generationPasses = () => {
  if (phase !== "generating") {
    return
  }
  // Pages are read from OTP throughout, so a swap in the middle shows here.
  madeFrom = madeFrom === otp ? otp : 0
  unchecked = false
  lock = "free"
  openPrs =
    feed === 2
      ? { ...openPrs, two: base.data }
      : { ...openPrs, three: base.data }
  phase = "proposed"
}

/** The gate refuses, or the script is killed. */
export const generationFails = () => {
  if (phase !== "generating") {
    return
  }
  lock = "free"
  fail(true)
}

/** publish_data.py: wait_for_ci, inspect and losses. */
export const checksPass = () => {
  if (phase !== "proposed") {
    return
  }
  approved = { data: feed, code: base.code }
  phase = "checked"
}

/** publish_data.py: the last look at main and at the stop issue. */
export const lastLook = () => {
  if (phase !== "checked") {
    return
  }
  const stopped = without === "live off switch" ? !runMayPublish : off
  if (!same(main, base) || stopped) {
    fail(false)
    return
  }
  publishedWhileOff = publishedWhileOff || off
  phase = "cleared"
}

/** git push <tested commit>:main, which GitHub accepts only as a fast-forward. */
export const pushToMain = () => {
  if (phase !== "cleared") {
    return
  }
  if (!same(main, base) && without !== "fast-forward") {
    fail(false)
    return
  }
  main = { data: feed, code: main.code }
  mergedUnchecked = mergedUnchecked || !same(main, approved)
  phase = "pushed"
}

export const deployRequested = () => {
  if (phase !== "pushed") {
    return
  }
  deploy = deploy === "none" ? "queued" : deploy
  endRun()
}

export const runCancelled = () => {
  if (phase === "idle" || phase === "applying" || phase === "generating") {
    return
  }
  fail(true)
}

/** Mislav merges a code PR; its push starts Deploy. */
export const codeMerged = () => {
  if (main.code === 2) {
    return
  }
  main = { ...main, code: 2 }
  deploy = deploy === "none" ? "queued" : deploy
}

/** Mislav merges a refresh PR an earlier run left open. Two refreshes conflict in checksums.sha256. */
export const leftoverMerged = (got: 2 | 3) => {
  const madeOn = got === 2 ? openPrs.two : openPrs.three
  if (madeOn === 0 || got === main.data) {
    return
  }
  if (main.data !== madeOn && without !== "conflict between refreshes") {
    return
  }
  main = { ...main, data: got }
  deploy = deploy === "none" ? "queued" : deploy
}

export const switchedOff = () => {
  off = true
}

/** deploy.yml: git reset and clean. */
export const deployStarts = () => {
  if (deploy !== "queued" || lock !== "free") {
    return
  }
  lock = "deploy"
  head = { ...main }
  unchecked = false
  deploy = "reset"
}

export const deployBuilds = () => {
  if (deploy !== "reset") {
    return
  }
  app = { ...head, unchecked }
  deploy = "built"
}

export const deployHealthy = () => {
  if (deploy !== "built") {
    return
  }
  healthy = { ...head }
  lock = "free"
  deploy = "none"
}

let rollbackTarget: Commit = { data: 1, code: 1 }
let rolledBackWrong = false

export const deployUnhealthy = () => {
  if (deploy !== "built") {
    return
  }
  const target = without === "healthy commit record" ? rollbackTarget : healthy
  rolledBackWrong = rolledBackWrong || !same(target, healthy)
  head = { ...target }
  app = { ...target, unchecked: false }
  lock = "free"
  deploy = "none"
}

/** cancel-in-progress: a newer deploy replaces this one at any point. */
export const deployCancelled = () => {
  if (deploy !== "reset" && deploy !== "built") {
    return
  }
  rollbackTarget = { ...head }
  lock = "free"
  deploy = "queued"
}

/** refresh-gtfs.sh --download, run by hand. */
export const manualRefresh = (got: Feed) => {
  if (got > zet || got <= disk || backup !== 0) {
    return
  }
  if (lock !== "free" && without !== "lock on manual refresh") {
    return
  }
  if (phase === "applying") {
    return
  }
  disk = got
  otp = got
  routed = got
}

/** Pages the gate or CI refused are never in the folder riders are served from. */
export const refusedPagesNeverLive = () => !unchecked && !app.unchecked

/** The bot puts on main exactly the commit that passed every check. */
export const mergedIsWhatWasChecked = () => !mergedUnchecked

/** Pages come from one feed, the one they are recorded as. */
export const pagesComeFromTheirFeed = () =>
  phase !== "proposed" || madeFrom === feed

/** Outside a refresh, OTP serves the feed on disk, or the marker says it may not. */
export const routingMatchesDisk = () =>
  phase === "applying" || backup !== 0 || otp === disk

/** A failed deploy goes back to a commit that passed its health check. */
export const rollbackIsHealthy = () => !rolledBackWrong

export const offSwitchHolds = () => !publishedWhileOff

export const failuresAlert = () => !silentFailure

/** Feeds that went live are only ever replaced by newer ones. */
export const neverOlder = TLA.always(
  (before: { routed: number; main: Commit }) =>
    routed >= before.routed && main.data >= before.main.data
)

/** Known finding, not fixed: checked only when check.ts asks for it. */
export const pagesMatchRouting = () =>
  without !== "nothing, but compare pages with routing" ||
  runs === 0 ||
  phase !== "idle" ||
  deploy !== "none" ||
  app.data === otp
