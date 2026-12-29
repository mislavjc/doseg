// @vitest-environment happy-dom
import { runInThisContext } from "node:vm"

import { act } from "react"
import { hydrateRoot } from "react-dom/client"
import type { Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { lineViews } from "@/lib/changes"
import type { Change } from "@/lib/changes"

import { LineChanges } from "./line-changes"

/** The inline script and React must agree on what a line page says today. */
const change = (id: string, rest: Partial<Change>): Change => ({
  id,
  first: "2026-12-28",
  last: "2027-01-05",
  source: "https://www.zet.hr/",
  published: "2026-12-23",
  checked: "2026-12-29",
  title: id,
  lines: [{ broj: "6" }],
  ...rest,
})
const CHANGES = [
  change("praznici", {}),
  change("noć", { last: "2026-12-30", night: true }),
  change("vikend", {
    last: "2027-01-09",
    on: { weekdays: [0, 5, 6], dates: [] },
  }),
]
const content = (
  <LineChanges
    broj="6"
    served={{ date: "2026-12-29", minute: 600 }}
    views={CHANGES.flatMap((c) => lineViews(c, "2026-12-29"))}
  />
)

/** What is in view: each change by name, and whether it is yet to come. */
const visible = (container: Element) =>
  [...container.querySelectorAll<HTMLElement>("[data-from]")].flatMap((view) =>
    view.closest("[hidden]") === null
      ? [
          /praznici|noć|vikend/u.exec(view.textContent)![0] +
            (view.dataset.now === undefined ? " slijedi" : ""),
        ]
      : []
  )

const today = (container: Element) =>
  container.querySelector("section")!.style.getPropertyValue("--today")

function served() {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- typeof window must be "undefined", as on the server
  vi.stubGlobal("window", undefined)
  const html = renderToString(content)
  vi.stubGlobal("window", globalThis)
  const container = document.createElement("div")
  document.body.append(container)
  container.innerHTML = html
  const script = container.querySelector("script")!
  Object.defineProperty(document, "currentScript", {
    configurable: true,
    value: script,
  })
  runInThisContext(script.textContent)
  return container
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubEnv("TZ", "America/New_York")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.spyOn(console, "error")
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each([
  ["2026-12-29T10:00", ["praznici", "noć", "vikend slijedi"]],
  ["2026-12-31T04:59", ["praznici", "noć", "vikend slijedi"]],
  ["2026-12-31T05:00", ["praznici", "vikend slijedi"]],
  ["2027-01-01T00:00", ["praznici", "vikend"]],
  ["2027-01-06T12:00", ["vikend slijedi"]],
  ["2027-01-09T23:59", ["vikend"]],
  ["2027-01-10T00:00", []],
])("at %s says %j, before React and after it", (time, says) => {
  vi.setSystemTime(new Date(`${time}:00+01:00`))
  const container = served()
  expect(visible(container)).toEqual(says)
  const day = today(container)

  const problems: Array<unknown> = []
  let root: Root | undefined
  act(() => {
    root = hydrateRoot(container, content, {
      onRecoverableError: (error) => {
        problems.push(error)
      },
    })
  })
  expect(visible(container)).toEqual(says)
  expect(today(container)).toBe(day)
  expect(problems).toEqual([])
  expect(console.error).not.toHaveBeenCalled()
  act(() => {
    root?.unmount()
  })
  container.remove()
})
