/**
 * Whether an open tab may show its timetable. Timetable data reaches a page only
 * through a build, so the tab asks which build is live; this decides what is on
 * the screen before the answer, and without one. The rules, in words:
 * docs/stored-pages.md, "Open tabs".
 */

const MINUTE = 60_000
/** A tab that confirmed its build this recently shows its times at once. */
const TRUSTED = 10 * MINUTE
/** A tab in front asks again before that runs out, so that taps stay fast. */
const ASK_AGAIN = 9 * MINUTE
/** And this often while nobody answers. */
const RETRY = MINUTE
/** How long a silent server gets before the rider is told. */
const PATIENCE = 5000

export type Timetable =
  | { kind: "times" }
  /** Held back until the answer. */
  | { kind: "waiting" }
  /** Held back, with a note that nobody could be asked. */
  | { kind: "unconfirmed" }
  /** Was on the screen already and stays, with the time of the last check. */
  | { kind: "old"; checked: number }

export type Answer = "same" | "other" | "none"

interface Watch {
  /** The rider comes back to the tab, or the signal does. */
  returned: () => void
  /** Another page opens in the tab. */
  tapped: () => void
  /** Every few seconds while the tab is in front. */
  tick: () => void
}

interface Tab {
  /** When the page came from the server, or was confirmed by it. */
  opened: number
  ask: () => Promise<Answer>
  /** Loads the page again from the live build. */
  leave: () => void
  show: (timetable: Timetable) => void
}

let zagreb: Intl.DateTimeFormat | undefined

/** Zagreb's "2026-12-29 17:46". */
export function zagrebTime(instant: number): string {
  zagreb ??= new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Zagreb",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
  return zagreb.format(instant)
}

/** The day ZET's timetable is on, as a number: it changes at 3:00. */
function serviceDay(instant: number): number {
  const [date, time] = zagrebTime(instant).split(" ")
  return Date.parse(date) / (24 * 60 * MINUTE) - (time < "03" ? 1 : 0)
}

export function watchTab({ opened, ask, leave, show }: Tab): Watch {
  let confirmed = opened
  let asked = opened
  let question = 0
  let unanswered = false
  /** The page the rider is on has shown its times. */
  let seen = true
  let state: Timetable = { kind: "times" }

  const set = (next: Timetable) => {
    state = next
    seen ||= next.kind === "times"
    show(next)
  }
  const isSameDay = () => serviceDay(confirmed) === serviceDay(Date.now())
  const isTrusted = () => Date.now() - confirmed <= TRUSTED && isSameDay()

  const noAnswer = () => {
    unanswered = true
    if (!isTrusted()) {
      set(
        seen && isSameDay()
          ? { kind: "old", checked: confirmed }
          : { kind: "unconfirmed" }
      )
    }
  }

  const check = async () => {
    const at = Date.now()
    question += 1
    const mine = question
    asked = at
    const patience = setTimeout(() => {
      if (mine === question) {
        noAnswer()
      }
    }, PATIENCE)
    const answer = await ask()
    clearTimeout(patience)
    if (answer === "other") {
      leave()
    } else if (answer === "same") {
      confirmed = Math.max(confirmed, at)
      unanswered = false
      // An answer can sit in a sleeping phone for hours.
      if (state.kind !== "times" && isTrusted()) {
        set({ kind: "times" })
      }
    } else if (mine === question) {
      noAnswer()
    }
  }

  const returned = () => {
    if (!isTrusted()) {
      set({ kind: "waiting" })
    }
    void check()
  }

  return {
    returned,
    tapped() {
      seen = isTrusted()
      returned()
    },
    tick() {
      const isExpired = state.kind === "times" && !isTrusted()
      if (isExpired && !unanswered) {
        // The computer slept, or the service day changed.
        returned()
        return
      }
      if (isExpired || (state.kind === "old" && !isSameDay())) {
        noAnswer()
      }
      const wait = state.kind === "times" && !unanswered ? ASK_AGAIN : RETRY
      if (Date.now() - asked >= wait) {
        void check()
      }
    },
  }
}
