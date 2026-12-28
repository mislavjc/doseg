const MINUTE_MS = 60_000
/** A computer that sleeps stops timers and tells the page nothing when it
 *  wakes, so a timer never runs longer than this. */
const CHECK_MS = 5000

/** What to do at `now` when the page shows minute `shown`. */
export function check(shown: number, now: number) {
  const minute = Math.floor(now / MINUTE_MS)
  return {
    minute,
    stale: minute !== shown,
    wait: Math.min(CHECK_MS, MINUTE_MS - (now % MINUTE_MS)),
  }
}

/** Runs `update` as each minute starts, so a departure goes away once it has
 *  left, and when the page comes back into view (phones pause timers in the
 *  background). Returns the way to stop it. */
export function everyMinute(update: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  let shown = check(0, Date.now()).minute
  const run = (always: boolean) => {
    const { minute, stale, wait } = check(shown, Date.now())
    shown = minute
    clearTimeout(timer)
    timer = setTimeout(run, wait, false)
    if (stale || always) {
      update()
    }
  }
  const back = () => run(true)
  timer = setTimeout(run, check(0, Date.now()).wait, false)
  document.addEventListener("visibilitychange", back)
  window.addEventListener("pageshow", back)
  return () => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", back)
    window.removeEventListener("pageshow", back)
  }
}
