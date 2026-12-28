const MINUTE_MS = 60_000

/** Runs `update` as each minute starts, so a departure goes away once it has
 *  left, and when the page comes back into view (phones pause timers in the
 *  background). Returns the way to stop it. */
export function everyMinute(update: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    timer = setTimeout(
      () => {
        schedule()
        update()
      },
      MINUTE_MS - (Date.now() % MINUTE_MS)
    )
  }
  schedule()
  document.addEventListener("visibilitychange", update)
  window.addEventListener("pageshow", update)
  return () => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", update)
    window.removeEventListener("pageshow", update)
  }
}
