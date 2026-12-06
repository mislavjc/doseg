import { describe, expect, it } from "vitest"

import { isDarkScore, scoreColor, scoreTextColor } from "./score-color"

const HEX_PATTERN = /^#[0-9a-f]{6}$/iu

// ---------------------------------------------------------------------------
// scoreColor()
// ---------------------------------------------------------------------------

describe("scoreColor()", () => {
  it("score 0 → pale blue #f4f8fe", () => {
    expect(scoreColor(0).toLowerCase()).toBe("#f4f8fe")
  })

  it("score 100 → navy #0e3fb0", () => {
    expect(scoreColor(100).toLowerCase()).toBe("#0e3fb0")
  })

  it("score -5 clamps to same as score 0", () => {
    expect(scoreColor(-5).toLowerCase()).toBe(scoreColor(0).toLowerCase())
  })

  it("score 150 clamps to same as score 100", () => {
    expect(scoreColor(150).toLowerCase()).toBe(scoreColor(100).toLowerCase())
  })

  it("always returns a 7-char hex string", () => {
    for (const score of [0, 25, 50, 75, 100, -10, 200]) {
      expect(scoreColor(score)).toMatch(HEX_PATTERN)
    }
  })

  it("score 50 is intermediate (not endpoints)", () => {
    const mid = scoreColor(50).toLowerCase()
    expect(mid).not.toBe("#f4f8fe")
    expect(mid).not.toBe("#0e3fb0")
  })
})

// ---------------------------------------------------------------------------
// isDarkScore()
// ---------------------------------------------------------------------------

describe("isDarkScore()", () => {
  it("score 67 → true (at boundary)", () => {
    expect(isDarkScore(67)).toBe(true)
  })

  it("score 66 → false (just below boundary)", () => {
    expect(isDarkScore(66)).toBe(false)
  })

  it("score 100 → true", () => {
    expect(isDarkScore(100)).toBe(true)
  })

  it("score 0 → false", () => {
    expect(isDarkScore(0)).toBe(false)
  })

  it("score 50 → false", () => {
    expect(isDarkScore(50)).toBe(false)
  })
})

const luminance = (hex: string) =>
  [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("scoreTextColor()", () => {
  it("clears WCAG AA 4.5:1 on every score from 0 to 100", () => {
    const failing = Array.from({ length: 101 }, (_, score) => score).filter(
      (score) => contrast(scoreTextColor(score), scoreColor(score)) < 4.5
    )
    expect(failing).toEqual([])
  })
})
