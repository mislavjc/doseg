import { runInNewContext } from "node:vm"

import { expect, it } from "vitest"

import { HOLD_RESTORED } from "./restored"

const NOW = 1_800_000_000_000

/** Whether a page holds its times back when the tab last opened one so long ago. */
function holds(
  type: number,
  state: { tree?: string } | null,
  minutesAgo: number | null
) {
  let held = false
  const session = new Map<string, string>()
  if (minutesAgo !== null) {
    session.set("doseg-opened", String(NOW - minutesAgo * 60_000))
  }
  runInNewContext(HOLD_RESTORED, {
    Date: { now: () => NOW },
    document: {
      documentElement: {
        setAttribute: () => {
          held = true
        },
      },
    },
    history: { state },
    performance: { navigation: { type } },
    sessionStorage: {
      getItem: (name: string) => session.get(name) ?? null,
      setItem: (name: string, value: number) =>
        session.set(name, String(value)),
    },
  })
  expect(session.get("doseg-opened")).toBe(String(NOW))
  return held
}

it.each([
  ["a first open", 0, null, null, false],
  ["a link to a new address an hour later", 0, null, 60, false],
  ["the same address opened again", 0, {}, 2, false],
  ["a reload after an hour", 1, {}, 60, false],
  ["back, or a restored tab", 2, {}, 2, true],
  ["a restored tab that lost its state", 2, null, null, true],
  ["a restored tab the browser calls an ordinary open", 0, {}, 60, true],
])("%s", (_, type, state, minutesAgo, held) => {
  expect(holds(type, state, minutesAgo)).toBe(held)
})
