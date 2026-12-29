import { check } from "./every-minute"

/**
 * A line page left open, second by second, for a bit over two minutes: timers
 * run while it is in view and stand still while the phone keeps it in the
 * background or the computer sleeps. A phone tells the page when it is back, a
 * computer that wakes does not. The decisions are check()'s.
 */

const SECOND = 1000
const END = 130

let now = 50
let shown = 0
let timer = check(0, now * SECOND).wait / SECOND
let paused = false
/** Seconds in view since a pause without a word, or null when none matters. */
let sinceWake: number | null = null

const look = (always: boolean) => {
  const { minute, stale, wait } = check(shown, now * SECOND)
  timer = wait / SECOND
  if (stale || always) {
    shown = minute
    sinceWake = null
  }
}

export const secondInView = () => {
  if (paused || now >= END) {
    return
  }
  now += 1
  timer -= 1
  if (sinceWake !== null) {
    sinceWake += 1
  }
  if (timer <= 0) {
    look(false)
  }
}

export const pause = () => {
  paused = true
}

export const secondPaused = () => {
  if (paused && now < END) {
    now += 1
  }
}

export const comeBack = () => {
  if (paused) {
    paused = false
    look(true)
  }
}

export const wakeUnnoticed = () => {
  if (paused) {
    paused = false
    sinceWake = 0
  }
}

const right = () => shown === Math.floor(now / 60)

/** In view, the page is a minute behind for at most 5 seconds after a wake it
 *  was not told about, and never otherwise. */
export const neverBehindInView = () =>
  paused || right() || (sinceWake !== null && sinceWake <= 5)
