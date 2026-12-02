import { describe, expect, it } from "vitest"

import { clearOf, schematise } from "./schematic"

const octilinear = (v: Array<{ x: number; y: number }>) =>
  v.slice(1).every((q, i) => {
    const [dx, dy] = [q.x - v[i].x, q.y - v[i].y]
    return dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)
  })

const wave = Array.from({ length: 200 }, (_, i) => ({
  x: i * 10,
  y: 300 * Math.sin(i / 40) + 7 * Math.sin(i),
}))

describe("schematise", () => {
  const v = schematise(wave, { grid: 20, tol: 60, inner: 2, minRun: 60 })

  it("draws only 0, 45 and 90 degree runs on the grid", () => {
    expect(octilinear(v)).toBe(true)
    expect(v.flatMap((p) => [p.x % 20, p.y % 20]).filter(Boolean)).toEqual([])
  })

  it("keeps the ends and few bends", () => {
    expect(v[0]).toEqual({ x: 0, y: 0 })
    expect(v.at(-1)?.x).toBe(2000)
    expect(v.length - 1).toBeLessThanOrEqual(6)
  })
})

describe("clearOf", () => {
  it("moves a run lying along a tram off it, keeping its corners octilinear", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 500, y: 100 },
      { x: 600, y: 0 },
    ]
    const tram: [{ x: number; y: number }, { x: number; y: number }] = [
      { x: 150, y: 110 },
      { x: 450, y: 110 },
    ]
    const v = clearOf(line, [tram], 40, 20)
    expect(octilinear(v)).toBe(true)
    expect(Math.abs(v[1].y - 110)).toBeGreaterThanOrEqual(40)
    expect(v[0]).toEqual(line[0])
    expect(v[3]).toEqual(line[3])
  })
})
