import { expect, it } from "vitest"

import { missedNote } from "@/app/linije/stop-times"

import { loadLineData, loadLineIndex } from "./line-data"
import { missedStopOf } from "./missed-stop"

/** Line 120 as if ZET had changed its direction towards Prečko. */
function changed(edit: {
  shape?: Array<[number, number]>
  stop?: { lat: number; lon: number }
}) {
  const data = loadLineData("120")
  if (!data) {
    throw new Error("no line 120")
  }
  return {
    ...data,
    directions: data.directions.map((d) =>
      Object.assign({}, d, {
        shape: edit.shape ?? d.shape,
        stops: d.stops.map((s) =>
          s.name === "Svilkovići" ? Object.assign({}, s, edit.stop) : s
        ),
      })
    ),
  }
}

it("warns on lines 120 and 168 only", () => {
  const warned = loadLineIndex().lines.filter((l) => missedStopOf(l.broj))
  expect(warned.map((l) => l.broj)).toEqual(["120", "168"])
})

it("means the stop on the avenue, not the one across the road", () => {
  expect(missedStopOf("120")).toMatchObject({
    lat: expect.closeTo(45.79697, 3),
    lon: expect.closeTo(15.89362, 3),
  })
})

it("holds only towards Prečko", () => {
  const line = { missed: missedStopOf("120") }
  expect(missedNote(line, "Svilkovići", "Prečko-terminal")).toBeTruthy()
  expect(missedNote(line, "Svilkovići", "Črnomerec")).toBeUndefined()
  expect(missedNote(line, "Prečko-terminal", "Prečko-terminal")).toBeUndefined()
})

it("goes by itself once the line passes the stop", () => {
  expect(missedStopOf("120", changed({}))).toBeDefined()
  const avenue: Array<[number, number]> = [
    [15.89221, 45.79707],
    [15.89992, 45.79677],
  ]
  expect(missedStopOf("120", changed({ shape: avenue }))).toBeUndefined()
  const onSvilkovici = { lat: 45.79565, lon: 15.89194 }
  expect(missedStopOf("120", changed({ stop: onSvilkovici }))).toBeUndefined()
})
