import { expect, it, vi } from "vitest"

import { dosegAt } from "./doseg-at"
import type { StopLine } from "./generated/StopLine"

const LAT = 45.813
const LON = 15.977

const HEADWAY = { "236": 5, "128": 8, "166": 9, "109": 20 }

/** Stops one after another, about 80 m apart, by the lines that call. */
const STOPS = {
  Obustavljena: ["236"],
  Zatvorena: ["128"],
  Skraćena: ["128"],
  Zamjena: ["128"],
  Obilazak: ["166"],
  Obična: ["109", "236", "128"],
} satisfies Record<string, Array<keyof typeof HEADWAY>>

vi.mock("./stop-data", () => ({
  loadStopIndex: () => ({
    stops: Object.entries(STOPS).map(([name, lines], i) => ({
      slug: name,
      name,
      kvart: null,
      lat: LAT,
      lon: LON + i * 0.001,
      lineCount: lines.length,
    })),
  }),
  loadStopData: (slug: keyof typeof STOPS) => ({
    name: slug,
    lines: STOPS[slug].map((broj): Partial<StopLine> => ({
      broj,
      mode: "bus",
      isNight: false,
      headsign: "Kraj",
      peakHeadwayMin: HEADWAY[broj],
    })),
    window: { first: slug, last: slug },
  }),
  serviceWindow: (data: { window: object }) => data.window,
}))

/** Lines that leave at a stop's first and last departure, where not all do. */
const LEAVES: Record<string, Array<string>> = {}

vi.mock("@/app/stanice/line-days", () => ({
  weekdayTimes: (broj: string, stop: string) =>
    new Set(LEAVES[stop]?.includes(broj) ? [stop] : []),
}))

vi.mock("./suspensions.json", () => ({
  default: {
    checked: "2026-12-29T12:00",
    changes: [
      {
        first: "2026-12-24",
        last: "2027-01-05",
        lines: [
          { broj: "236", suspended: true },
          {
            broj: "128",
            partial: {
              unserved: [{ stop: "Zatvorena" }, { stop: "Zamjena" }],
              timetables: [{ broj: "128A", stops: ["Zamjena"] }],
            },
          },
          { broj: "166", notice: { unserved: [{ stop: "Obilazak" }] } },
        ],
      },
    ],
  },
}))

const on = (date: string) => {
  const { nearby = [], lines = [], ...rest } = dosegAt(LON, LAT, date)
  return {
    window: [rest.firstDeparture, rest.windowStop],
    stops: nearby.map((s) => s.name),
    lines: Object.fromEntries(lines.map((l) => [l.broj, l.peakMin])),
  }
}

it.each(["2026-12-23", "2027-01-06"])("is ordinary on %s", (date) => {
  expect(on(date)).toEqual({
    window: ["Obustavljena", null],
    stops: ["Obustavljena", "Zatvorena", "Skraćena"],
    lines: { 109: 20, 128: 8, 166: 9, 236: 5 },
  })
})

it.each(["2026-12-24", "2027-01-05"])(
  "on %s leaves out what does not run and how often a shortened line did",
  (date) => {
    expect(on(date)).toEqual({
      window: [null, null],
      stops: ["Skraćena", "Zamjena", "Obična"],
      lines: { 109: 20, 128: null },
    })
  }
)

const count = (date: string) =>
  dosegAt(LON + 0.005, LAT, date).nearby?.find((s) => s.name === "Obična")
    ?.lineCount

it("counts only the lines that run at a stop", () => {
  expect(count("2026-12-23")).toBe(3)
  expect(count("2026-12-24")).toBe(2)
})

it.each([
  ["an unchanged line", ["109"], "Obična"],
  ["a shortened line", ["128"], null],
  ["a suspended line", ["236"], null],
  ["both kinds of line", ["109", "128"], null],
  ["no line we know of", [], null],
])("with first and last departure by %s", (_, lines, first) => {
  LEAVES["Obična"] = lines
  expect(on("2026-12-24").window[0]).toBe(first)
  expect(on("2026-12-23").window[0]).toBe("Obustavljena")
  delete LEAVES["Obična"]
})
