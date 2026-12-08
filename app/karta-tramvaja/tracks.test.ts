import { describe, expect, it } from "vitest"

import { flatten } from "./tracks"

const length = (pts: Array<[number, number]>) =>
  pts
    .slice(1)
    .reduce(
      (sum, [x, y], i) => sum + Math.hypot(x - pts[i][0], y - pts[i][1]),
      0
    )

const mid = (p: Array<[number, number]>) => p[Math.floor(p.length / 2)]

describe("flatten", () => {
  it("samples lines at most two px apart", () => {
    const pts = flatten("M0 0L10 0L10 7")
    expect(pts.at(-1)).toEqual([10, 7])
    expect(length(pts)).toBeCloseTo(17, 6)
    for (let i = 1; i < pts.length; i++) {
      expect(
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      ).toBeLessThanOrEqual(2 + 1e-9)
    }
  })

  it("follows a quarter circle the way its sweep flag turns", () => {
    const cw = flatten("M0 0A10 10 0 0 1 10 10")
    const ccw = flatten("M0 0A10 10 0 0 0 10 10")
    expect(length(cw)).toBeCloseTo((Math.PI * 10) / 2, 1)
    expect(length(ccw)).toBeCloseTo((Math.PI * 10) / 2, 1)
    expect(mid(cw)[0]).toBeGreaterThan(mid(cw)[1])
    expect(mid(ccw)[1]).toBeGreaterThan(mid(ccw)[0])
    expect(cw.at(-1)).toEqual([10, 10])
  })
})
