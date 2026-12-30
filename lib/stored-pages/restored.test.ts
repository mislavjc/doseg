import { runInNewContext } from "node:vm"

import { expect, it } from "vitest"

import { HOLD_RESTORED } from "./restored"

it.each([
  ["an ordinary open", { type: 0 }, []],
  ["a reload", { type: 1 }, []],
  ["back, or a restored tab", { type: 2 }, ["data-timetable-held"]],
  ["a browser that does not say", undefined, []],
])("%s", (_, navigation, held) => {
  const attributes: Array<string> = []
  runInNewContext(HOLD_RESTORED, {
    document: {
      documentElement: {
        setAttribute: (name: string) => attributes.push(name),
      },
    },
    performance: { navigation },
  })
  expect(attributes).toEqual(held)
})
