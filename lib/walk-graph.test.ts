import { expect, it } from "vitest"

import { mainPiece } from "./walk-graph"

it("leaves out streets that are cut off from the rest of the city", () => {
  // 0-1 is a courtyard, 2-3-4 the city, 5 a lone node.
  const offsets = Uint32Array.of(0, 1, 2, 3, 5, 6, 6)
  const targets = Uint32Array.of(1, 0, 3, 2, 4, 3)
  expect([...mainPiece(offsets, targets)]).toEqual([0, 0, 1, 1, 1, 0])
})
