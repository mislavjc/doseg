import { expect, test } from "vitest"

import { buildTramMap } from "../geometry"
import type { TramMap } from "../geometry"
import { loadSkeleton } from "../skeleton"
import { streets, threads } from "./skeletons"

const stopsAlong = ({ marks, ribbons }: TramMap) =>
  Object.fromEntries(
    Object.keys(ribbons).map((broj) => [
      broj,
      marks
        .flatMap(({ stop, dots }) =>
          dots.filter((d) => d.broj === broj).map(({ s }) => ({ stop, s }))
        )
        .toSorted((a, b) => a.s - b.s)
        .map(({ stop }) => stop),
    ])
  )

test.each([
  ["streets", streets],
  ["threads", threads],
])("%s keeps every line's stops in order", (_, lay) => {
  const skeleton = loadSkeleton()
  expect(stopsAlong(buildTramMap(lay(skeleton)))).toEqual(
    stopsAlong(buildTramMap(skeleton))
  )
})
