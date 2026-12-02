import { describe, expect, it } from "vitest"

import { kvartHairlines } from "./kvart-hairlines"

const attrs = (svg: string) =>
  Object.fromEntries(
    [...svg.matchAll(/([a-z-]+)="([^"]*)"/gu)].map((m) => [m[1], m[2]])
  )

describe("kvart hairlines", () => {
  const svg = kvartHairlines(
    [
      [
        [0, 0],
        [100, 0],
        [100, 100],
      ],
    ],
    [[100, -50, 100, 150]],
    5,
    "#eceef0"
  )
  const a = attrs(svg)

  it("draws one path", () => {
    expect(svg.match(/<path /gu)).toHaveLength(1)
  })

  it("is a 1 px stroke in the given colour at every zoom", () => {
    expect(a["stroke-width"]).toBe("1")
    expect(a.stroke).toBe("#eceef0")
    expect(a.fill).toBe("none")
    expect(a["vector-effect"]).toBe("non-scaling-stroke")
  })

  it("keeps straight runs as single segments", () => {
    expect(a.d).toBe("M0 0L92 0")
  })

  it("gives way where it would run along a strand", () => {
    expect(a.d).not.toContain("100 100")
  })
})
