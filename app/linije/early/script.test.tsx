// @vitest-environment happy-dom
import { runInThisContext } from "node:vm"

import { act } from "react"
import type { ReactNode } from "react"
import { hydrateRoot } from "react-dom/client"
import type { Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { kvartSlug } from "@/lib/kvart-slug"
import { loadLineData, loadLineIndex } from "@/lib/line-data"
import { suspensionsOf } from "@/lib/suspensions"
import { bundleEarlyScript } from "@/scripts/lib/early-script"

import { departureTerminals, everRuns } from "../copy"
import { LineService } from "../line-service"
import { MyStopProvider } from "../my-stop"
import { SljedeciPolasci } from "../sljedeci-polasci"
import { EARLY_SCRIPT } from "./script.generated"

/**
 * The inline script and React must show the same departures. Every line page is
 * rendered on the server, filled in by the real script, hydrated, and compared
 * as the clock moves. Runs on the committed timetable and asserts equality,
 * never exact times: departures.test.ts and stop-times.test.ts cover those.
 */

const DATES = [
  "2026-12-28",
  "2026-12-31",
  "2027-01-01",
  "2027-01-02",
  "2027-01-03",
  "2027-01-07",
]
const TIMES = ["00:10", "04:40", "08:00", "14:37", "20:05", "23:55"]
const INSTANTS = DATES.flatMap((date) =>
  TIMES.map((time) => new Date(`${date}T${time}:00+01:00`))
)

const index = loadLineIndex()

function page(broj: string) {
  const data = loadLineData(broj)!
  return (
    <MyStopProvider
      broj={broj}
      line={{
        stopTimes: data.stopTimes,
        directions: data.directions.map(({ headsign, stops }) => ({
          headsign,
          end: stops[stops.length - 1].name,
        })),
        feedDates: index.feedDates,
        serviceDates: index.serviceDates,
        suspensions: suspensionsOf(broj),
      }}
    >
      <SljedeciPolasci
        broj={broj}
        schedule={{
          timetable: data.timetable,
          specialDays: data.specialDays,
          feedDates: index.feedDates,
          suspensions: suspensionsOf(broj),
        }}
        terminals={departureTerminals(data)}
        places={[]}
      />
    </MyStopProvider>
  )
}

function serverHtml(broj: string, content = page(broj)): string {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- typeof window must be "undefined", as on the server
  vi.stubGlobal("window", undefined)
  try {
    return renderToString(content)
  } finally {
    vi.stubGlobal("window", globalThis)
  }
}

/** The page after the browser has parsed the server's HTML and run the inline
 *  script in it. */
function open(html: string) {
  const container = document.createElement("div")
  document.body.append(container)
  container.innerHTML = html
  const script = container.querySelector("script")!
  Object.defineProperty(document, "currentScript", {
    configurable: true,
    value: script,
  })
  runInThisContext(script.textContent)
  return { container, early: script.previousElementSibling! }
}

/** React separates text nodes with comments when it writes HTML. */
const markup = (element: Element) =>
  element.innerHTML.replaceAll("<!-- -->", "")

function hydrate(container: Element, content: ReactNode) {
  const problems: Array<unknown> = []
  let root: Root | undefined
  act(() => {
    root = hydrateRoot(container, content, {
      onRecoverableError: (error) => {
        problems.push(error)
      },
    })
  })
  return { unmount: () => act(() => root?.unmount()), problems }
}

const nextFrame = () =>
  act(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve)
      })
  )

/** Opens one line page and follows it through every instant, next to a copy
 *  that React never reaches. */
async function visit(broj: string) {
  const html = serverHtml(broj)
  vi.setSystemTime(INSTANTS[0])
  const { container, early } = open(html)
  const first = markup(early)
  const copy = open(html)
  const { unmount, problems } = hydrate(container, page(broj))
  // Hydrated but without a clock: what the script wrote is still there.
  expect(early.isConnected).toBe(true)
  expect(markup(early)).toBe(first)

  await nextFrame()
  expect(early.isConnected).toBe(false)
  expect(container.querySelector("script")).toBeNull()
  const live = container.querySelector(String.raw`.peer-not-empty\:hidden`)!
  expect(problems).toEqual([])
  for (const instant of INSTANTS) {
    vi.setSystemTime(instant)
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    const shown = markup(live)
    expect(shown).not.toContain("--:--")
    expect({ instant, shown: markup(copy.early) }).toEqual({ instant, shown })
  }
  unmount()
  expect(console.error).not.toHaveBeenCalled()
  container.remove()
  copy.container.remove()
  return first
}

const LINES = index.lines
  .map(({ broj }) => broj)
  .filter((broj) => everRuns(loadLineData(broj)!))

const stopOf = (broj: string, share: number) => {
  const { stops } = loadLineData(broj)!.stopTimes
  return stops[Math.floor(stops.length * share)]
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  // The rider's phone is not on Zagreb time.
  vi.stubEnv("TZ", "America/New_York")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.spyOn(console, "error")
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("the inline script and React show the same departures", () => {
  it.each(LINES)("linija %s", async (broj) => {
    expect(await visit(broj)).toContain("s terminala")
  })

  it.each(LINES)("linija %s from a remembered stop", async (broj) => {
    const stop = stopOf(broj, 0.4)
    localStorage.setItem(`doseg:stanica:${broj}`, kvartSlug(stop))
    expect(await visit(broj)).toContain(">ukloni<")
  })

  it.each(LINES)("linija %s from a shared stop", async (broj) => {
    localStorage.setItem(`doseg:stanica:${broj}`, kvartSlug(stopOf(broj, 0.4)))
    const shared = stopOf(broj, 0.7)
    window.history.replaceState(null, "", `/?stanica=${kvartSlug(shared)}`)
    expect(await visit(broj)).toContain(`>${shared}</p>`)
  })
})

describe("ordinary copy while ZET has a line suspended or shortened", () => {
  it.each([
    ["236", "suspended", "2027-01-05T23:59", "2027-01-06T00:00", "ordinary"],
    ["128", "shortened", "2026-12-28T08:00", "2027-02-01T08:00", "shortened"],
  ])("linija %s is %s", async (broj, service, during, later, then) => {
    const wrapped = () => (
      <LineService suspensions={suspensionsOf(broj)}>{page(broj)}</LineService>
    )
    vi.setSystemTime(new Date(`${during}:00+01:00`))
    const html = serverHtml(broj, wrapped())
    expect(html).toContain('data-service=""')
    const { container } = open(html)
    const root = container.querySelector<HTMLElement>("[data-service]")!
    expect(root.dataset.service).toBe(service)
    const { unmount, problems } = hydrate(container, wrapped())
    expect(root.dataset.service).toBe(service)
    await nextFrame()
    expect(root.dataset.service).toBe(service)
    vi.setSystemTime(new Date(`${later}:00+01:00`))
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(root.dataset.service).toBe(then)
    expect(problems).toEqual([])
    unmount()
    container.remove()
  })

  it("needs no wrapper on other lines", () => {
    expect(
      serverHtml("109", <LineService suspensions={[]}>x</LineService>)
    ).toBe("x")
  })
})

describe("the inline script", () => {
  it("is what bun scripts/build-early-departures.ts writes", async () => {
    expect(EARLY_SCRIPT).toBe(await bundleEarlyScript())
  })

  it("moves on as each minute starts, until React removes it", () => {
    const html = serverHtml(LINES[0])
    vi.useFakeTimers({ now: new Date("2026-12-28T08:00:59.500+01:00") })
    const { container, early } = open(html)
    expect(markup(early)).toContain("08:00")
    vi.advanceTimersByTime(500)
    expect(markup(early)).toContain("08:01")
    container.remove()
    vi.advanceTimersByTime(60_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("notices within 5 seconds that the computer slept through a minute", () => {
    vi.useFakeTimers({ now: new Date("2026-12-28T08:00:10+01:00") })
    const { container, early } = open(serverHtml(LINES[0]))
    vi.setSystemTime(new Date("2026-12-28T09:30:10+01:00"))
    vi.advanceTimersByTime(5000)
    expect(markup(early)).toContain("09:30")
    container.remove()
    vi.advanceTimersByTime(60_000)
    expect(vi.getTimerCount()).toBe(0)
  })
})
