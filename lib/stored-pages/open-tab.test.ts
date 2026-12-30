import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { watchTab, zagrebTime } from "./open-tab"
import type { Answer, Timetable } from "./open-tab"

// The rules for open tabs in docs/stored-pages.md, one by one.
const OPENED = "2026-12-29T09:00:00+01:00"
const MINUTE = 60_000

let answers: Array<(answer: Answer) => void>
let seen: Array<string>
let left: number

/** A tab opened at `at`. Without `answer` the test answers itself. */
function open(answer?: Answer, at = OPENED) {
  vi.setSystemTime(new Date(at))
  return watchTab({
    opened: Date.now(),
    ask: () => {
      const asked = Promise.withResolvers<Answer>()
      answers.push(asked.resolve)
      if (answer) {
        asked.resolve(answer)
      }
      return asked.promise
    },
    leave: () => {
      left += 1
    },
    show: (next: Timetable) => {
      seen.push(
        next.kind === "old"
          ? `old ${zagrebTime(next.checked).slice(11)}`
          : next.kind
      )
    },
  })
}

/** Time passes in the background, where no timer of the page runs. */
const away = (minutes: number) =>
  vi.setSystemTime(Date.now() + minutes * MINUTE)
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  answers = []
  seen = []
  left = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe("confirmed within the last 10 minutes", () => {
  it.each(["tapped", "returned"] as const)(
    "%s: the times stay while it asks",
    async (event) => {
      const tab = open()
      away(9)
      tab[event]()
      await wait(20_000)
      expect(answers).toHaveLength(1)
      expect(seen).toEqual([])
    }
  )

  it("moves to another build as soon as it hears of it", async () => {
    const tab = open("other")
    tab.tapped()
    await wait(0)
    expect(left).toBe(1)
  })
})

describe("not confirmed for longer", () => {
  it.each(["tapped", "returned"] as const)(
    "%s: the times wait for the answer",
    async (event) => {
      const tab = open()
      away(11)
      tab[event]()
      await wait(1000)
      expect(seen).toEqual(["waiting"])
      answers[0]("same")
      await wait(0)
      expect(seen).toEqual(["waiting", "times"])
    }
  )

  it("never shows the times of another build again", async () => {
    const tab = open("other")
    away(11)
    tab.returned()
    await wait(0)
    expect(seen).toEqual(["waiting"])
    expect(left).toBe(1)
  })

  it("no signal: a page that was on the screen stays, with the time of its check", async () => {
    const tab = open("none")
    away(30)
    tab.returned()
    await wait(0)
    expect(seen).toEqual(["waiting", "old 09:00"])
  })

  it("no signal: a page opened by a tap shows a note, also after coming back to it", async () => {
    const tab = open("none")
    away(30)
    tab.tapped()
    await wait(0)
    tab.returned()
    await wait(0)
    expect(seen).toEqual(["waiting", "unconfirmed", "waiting", "unconfirmed"])
  })

  it("a silent server counts as no signal after 5 seconds, until it answers", async () => {
    const tab = open()
    away(30)
    tab.tapped()
    await wait(4900)
    expect(seen).toEqual(["waiting"])
    await wait(200)
    expect(seen).toEqual(["waiting", "unconfirmed"])
    await wait(10_000)
    answers[0]("same")
    await wait(0)
    expect(seen).toEqual(["waiting", "unconfirmed", "times"])
  })

  it("an answer that slept with the phone confirms nothing", async () => {
    const tab = open()
    away(30)
    tab.returned()
    away(60)
    answers[0]("same")
    await wait(0)
    expect(seen).toEqual(["waiting"])
  })
})

describe("the service day changes at 3:00", () => {
  it.each([
    ["2026-12-30T02:55:00+01:00", 6, "unconfirmed"],
    ["2026-12-29T23:50:00+01:00", 30, "old 23:50"],
    ["2026-12-29T23:50:00+01:00", 200, "unconfirmed"],
    ["2026-07-15T02:55:00+02:00", 6, "unconfirmed"],
  ])("opened %s, back %i minutes later: %s", async (at, minutes, kind) => {
    const tab = open("none", at)
    away(minutes)
    tab.returned()
    await wait(0)
    expect(seen).toEqual(["waiting", kind])
  })

  it("takes away times that stayed without a check", async () => {
    const tab = open("none", "2026-12-30T02:30:00+01:00")
    away(20)
    tab.returned()
    await wait(0)
    away(11)
    tab.tick()
    expect(seen).toEqual(["waiting", "old 02:30", "unconfirmed"])
  })
})

/** An hour with the page's own timer. */
async function anHour(tab: ReturnType<typeof open>) {
  for (let s = 0; s < 3600; s += 5) {
    tab.tick()
    // oxlint-disable-next-line no-await-in-loop -- time passes in steps
    await wait(5000)
  }
}

describe("a tab in front", () => {
  it("asks every 9 minutes, so that a tap never waits", async () => {
    const tab = open("same")
    await anHour(tab)
    expect(answers).toHaveLength(6)
    tab.tapped()
    expect(seen).toEqual([])
  })

  it("without a signal says so after 10 minutes, and asks every minute", async () => {
    const tab = open("none")
    await anHour(tab)
    expect(new Set(seen)).toEqual(new Set(["old 09:00"]))
    expect(answers.length).toBeGreaterThan(45)
    expect(answers.length).toBeLessThan(55)
  })

  it("holds its times back when the computer has slept", () => {
    const tab = open()
    away(120)
    tab.tick()
    expect(seen).toEqual(["waiting"])
  })
})
