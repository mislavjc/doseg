/**
 * Statistika editorial score ramp — navy → pale by score (0–100).
 *
 * High score (good connectivity) = navy `#0E3FB0`; low score = pale `#F4F8FE`.
 * Shared by the ranking board, the povezanost choropleth, and any score fill so
 * the colour language stays identical across the page. See DESIGN.md.
 */

import { color } from "@/lib/design-tokens"

const channels = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
]
// Score 100: navy (--rank-100).
const HI = channels(color.rank100)
// Score 0: pale (--rank-0).
const LO = channels(color.rank0)

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0")

/** Fill colour for a 0–100 score on the navy→pale ramp. */
export function scoreColor(score: number): string {
  // Slight ease keeps mid scores visually distinct from the pale low end.
  const t = Math.pow(clamp01(score / 100), 0.85)
  const mix = (hi: number, lo: number) => lo + (hi - lo) * t
  return `#${hex2(mix(HI[0], LO[0]))}${hex2(mix(HI[1], LO[1]))}${hex2(mix(HI[2], LO[2]))}`
}

/**
 * Whether `scoreColor(score)` is dark enough to need light text on top. 67 is
 * where white text first clears WCAG AA (4.5:1) on the ramp; below it ink does.
 */
export function isDarkScore(score: number): boolean {
  return score >= 67
}

/** Readable text colour to sit on top of `scoreColor(score)`. */
export function scoreTextColor(score: number): string {
  return isDarkScore(score) ? color.ground : color.ink
}
