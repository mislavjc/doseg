import type { Frame, XY } from "./geometry"
import type { Layers } from "./osm-layers"

const meet = (a: XY | undefined, b: XY | undefined) =>
  a !== undefined &&
  b !== undefined &&
  Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3

/** The two as one, if they share an end. */
function join(run: Array<XY>, next: Array<XY>): Array<XY> | null {
  if (meet(run.at(-1), next[0])) {
    return [...run, ...next.slice(1)]
  }
  if (meet(run[0], next.at(-1))) {
    return [...next, ...run.slice(1)]
  }
  if (meet(run.at(-1), next.at(-1))) {
    return [...run, ...next.toReversed().slice(1)]
  }
  return meet(run[0], next[0]) ? [...next.toReversed(), ...run.slice(1)] : null
}

/** Ways of one name joined end to end, in pixels, so the name can sit across
 *  them. */
export function joinRuns(
  layers: Layers,
  name: string,
  kind: "river" | "road",
  f: Frame
): Array<Array<XY>> {
  const open = layers.ways
    .filter((w) => w.kind === kind && w.name === name && w.tunnel !== true)
    .map((w) => w.pts.map((p) => f.xy(p)))
    .filter((p) => p.some(([x, y]) => x > 0 && y > 0 && x < f.w && y < f.h))
  const runs: Array<Array<XY>> = []
  let run = open.pop()
  while (run) {
    let at = 0
    while (at < open.length) {
      const longer = join(run, open[at])
      if (longer) {
        run = longer
        open.splice(at, 1)
        at = 0
      } else {
        at += 1
      }
    }
    runs.push(run)
    run = open.pop()
  }
  return runs
}
